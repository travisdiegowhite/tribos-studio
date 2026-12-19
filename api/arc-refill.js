/**
 * Adaptive arc refill (Increment B2, tight slice).
 *
 * Recomputes the next 7 days of the athlete's active living arc and eases the
 * upcoming quality sessions when they are carrying fatigue (readiness gating).
 * Stateless + reversible: easing auto-reverts when Form Score recovers. No LLM.
 *
 * POST /api/arc-refill
 * Body: { userLocalDate?: 'YYYY-MM-DD', force?: boolean, mode?: 'full' }
 *   mode: 'full' widens the window from 7 days to the arc's entire remaining
 *   horizon (today → last block end), inserts rows for dates that have none,
 *   and bypasses the 15-min guard. Readiness gating still only applies to the
 *   next 7 days. Used to rebuild a plan after generator fixes.
 * Auth: Bearer <JWT>
 * Returns: { changes: [...], count, skipped? }
 */

import { selectWithSportFallback } from './utils/calendarSportColumn.js';
import { plannedLoadFor } from './utils/plannedLoad.js';
import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { setupCors } from './utils/cors.js';
import { computeArcRefill, computeDailyStatsFromActivities } from './utils/arcRefill.js';
import { coefficientsForMode } from './utils/sequencerBlockOps.js';
import { deriveCurrentWeek, derivePhaseFromBlocks } from './utils/contextHelpers.js';
import { planLifecycle, isPlanCurrent } from './utils/planLifecycle.js';
import { buildRaceDemand } from './utils/raceDemand.js';
import { normalizeIntervals, buildPrescription, withPrescription } from './utils/prescription.js';

/** The generator's interval set for a refilled day as a stored prescription, or null. */
function arcPrescription(prescribedIntervals) {
  const { intervals } = normalizeIntervals(prescribedIntervals);
  return intervals ? buildPrescription(intervals, 'arc') : null;
}

const supabase = getSupabaseAdmin();

const WINDOW_DAYS = 7;
const REFILL_GUARD_MS = 15 * 60 * 1000; // skip recompute if refreshed in the last 15 min

function addDaysIso(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Build the resolved availability shape the arc helpers expect, from the DB.
// Mirrors coach.js's server-side resolution — EXCEPT date overrides, which are
// deliberately left out.
//
// A one-off blocked date is handled on the calendar itself: the rebalancer in
// src/lib/calendar/availabilityRebalance.ts moves that day's sessions when the
// athlete blocks it, and a moved entry is pinned. Feeding overrides to the arc
// as well made the refill swap session CONTENT between two dates in
// planned_workouts, and the calendar mirror below copies content but not
// titles, so the blocked day kept "Threshold intervals" with a rest load and
// the other day said "Rest" with an interval load. It also undid itself: once
// the blocked date fell out of the override window, the next refill rebuilt
// the arc without the swap and turned the moved session back into rest on the
// day it was due. The weekly pattern is stable from activation onwards, so it
// still applies here.
async function fetchAvailability(userId) {
  const [dayRes, prefRes] = await Promise.all([
    supabase
      .from('user_day_availability')
      .select('day_of_week, is_blocked, is_preferred, max_duration_minutes, notes')
      .eq('user_id', userId),
    supabase
      .from('user_training_preferences')
      .select('prefer_weekend_long_rides, prefer_weekend_long_runs, max_workouts_per_week')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);
  const dayRows = dayRes?.data || [];
  const prefs = prefRes?.data || null;
  if (dayRows.length === 0 && !prefs) return null;
  const weeklyAvailability = [];
  for (let d = 0; d < 7; d++) {
    const row = dayRows.find((r) => r.day_of_week === d);
    weeklyAvailability.push({
      dayOfWeek: d,
      status: row ? (row.is_blocked ? 'blocked' : row.is_preferred ? 'preferred' : 'available') : 'available',
      maxDurationMinutes: row?.max_duration_minutes ?? null,
      notes: row?.notes ?? null,
    });
  }
  return {
    weeklyAvailability,
    preferences: prefs
      ? {
          preferWeekendLongRides: prefs.prefer_weekend_long_rides,
          preferWeekendLongRuns: prefs.prefer_weekend_long_runs,
          maxWorkoutsPerWeek: prefs.max_workouts_per_week,
        }
      : {},
  };
}

export default async function handler(req, res) {
  if (setupCors(req, res)) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const token = authHeader.substring(7);
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const userId = user.id;
  const fullMode = req.body?.mode === 'full';
  const force = req.body?.force === true || fullMode;
  const windowStart = (req.body?.userLocalDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  try {
    // 0. Week/phase sync — keep training_plans.current_week / current_phase
    //    honest for every active plan. current_week is written as 1 at creation
    //    and was historically never advanced (the coach said "week 1" forever);
    //    this is the single server-side writer that corrects it. Runs before
    //    the arc-only early-returns so non-arc plans sync too, and before the
    //    15-min guard so a stale week never survives a guarded run.
    //
    //    It is also where a plan ENDS. A plan whose anchor date (target race,
    //    last block, end date — see planLifecycle.js) has passed is closed:
    //    status 'completed', ended_at = the anchor. Nothing else ever did this,
    //    so "Plan: The Rad" stayed active (and in the coach's prompt, stuck in
    //    taper) for weeks after the race. Its calendar entries are untouched —
    //    a plan is provenance, not ownership.
    const closedPlans = [];
    try {
      const { data: allActive } = await supabase
        .from('training_plans')
        .select('id, name, start_date, started_at, end_date, duration_weeks, target_event_date, current_week, current_phase, blocks')
        .eq('user_id', userId)
        .eq('status', 'active');
      const closeWrites = [];
      for (const p of allActive || []) {
        const life = planLifecycle(p, windowStart);
        if (life.state !== 'ended') continue;
        closedPlans.push({ id: p.id, name: p.name, ended_on: life.anchorDate });
        closeWrites.push(
          supabase
            .from('training_plans')
            .update({ status: 'completed', ended_at: `${life.anchorDate}T23:59:59Z` })
            .eq('id', p.id)
            .eq('user_id', userId)
            .eq('status', 'active'),
        );
      }
      if (closeWrites.length > 0) {
        const results = await Promise.all(closeWrites);
        results.forEach((r, i) => {
          if (r?.error) console.error(`arc-refill: closing ended plan ${closedPlans[i].id} failed:`, r.error.message);
        });
      }

      const syncWrites = (allActive || [])
        .filter((p) => isPlanCurrent(p, windowStart))
        .map((p) => {
          const week = deriveCurrentWeek(p, windowStart);
          const phase = derivePhaseFromBlocks(p.blocks, windowStart);
          const patch = {};
          if (week !== p.current_week) patch.current_week = week;
          if (phase && phase.blockType !== p.current_phase) patch.current_phase = phase.blockType;
          return Object.keys(patch).length > 0
            ? supabase.from('training_plans').update(patch).eq('id', p.id)
            : null;
        })
        .filter(Boolean);
      if (syncWrites.length > 0) await Promise.all(syncWrites);
    } catch (syncErr) {
      console.error('arc-refill week/phase sync failed (non-fatal):', syncErr);
    }

    // 1. Resolve the active living arc (primary, ai_arc, has blocks).
    const { data: plan } = await supabase
      .from('training_plans')
      .select('id, start_date, started_at, end_date, duration_weeks, target_event_date, tier, blocks, last_refill_at')
      .eq('user_id', userId)
      .eq('status', 'active')
      .eq('priority', 'primary')
      .eq('template_id', 'ai_arc')
      .not('blocks', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // An ended arc is never refilled, even if closing its row failed above.
    if (!plan?.blocks || !isPlanCurrent(plan, windowStart)) {
      return res.status(200).json({ changes: [], count: 0, skipped: 'no_active_arc', closed_plans: closedPlans });
    }

    // Cheap perf backstop (not a correctness guard — core is only-write-on-diff).
    if (!force && plan.last_refill_at && Date.now() - new Date(plan.last_refill_at).getTime() < REFILL_GUARD_MS) {
      return res.status(200).json({ changes: [], count: 0, skipped: 'recently_refilled', closed_plans: closedPlans });
    }

    // Window: 7 days normally; the arc's whole remaining horizon in full mode.
    let windowDays = WINDOW_DAYS;
    if (fullMode) {
      const lastBlockEnd = (plan.blocks || []).reduce(
        (max, b) => (b?.end_date && b.end_date > max ? b.end_date : max),
        windowStart,
      );
      windowDays = Math.max(
        WINDOW_DAYS,
        Math.round((new Date(lastBlockEnd + 'T00:00:00Z') - new Date(windowStart + 'T00:00:00Z')) / 86400000) + 1,
      );
    }
    const windowEnd = addDaysIso(windowStart, windowDays - 1);

    // 2. Build the gating ctx. Fitness (FS/AFI) is computed from activities — the
    //    same activity-derived EWMA the client TodayGlance shows — because
    //    training_load_daily has no server writer and is empty (overlaid here only
    //    if/when it is ever populated). See computeDailyStatsFromActivities.
    const ninetyAgo = addDaysIso(windowStart, -90);
    const [{ data: activities }, { data: profile }, { data: serverHistory }, { data: raceGoals }] = await Promise.all([
      supabase
        .from('activities')
        .select('start_date, rss, tss, moving_time, distance, total_elevation_gain, average_watts, effective_power, normalized_power, kilojoules, type, sport_type, average_heartrate')
        .eq('user_id', userId)
        .is('duplicate_of', null)
        .or('is_hidden.eq.false,is_hidden.is.null')
        .gte('start_date', ninetyAgo)
        .order('start_date', { ascending: true })
        .limit(500),
      supabase.from('user_profiles').select('recovery_mode, ftp').eq('id', userId).maybeSingle(),
      supabase
        .from('training_load_daily')
        .select('date, tfi, afi, form_score')
        .eq('user_id', userId)
        .gte('date', ninetyAgo)
        .lte('date', windowStart),
      supabase
        .from('race_goals')
        .select('name, race_date, priority, race_type, distance_km, elevation_gain_m, goal_time_minutes')
        .eq('user_id', userId)
        .eq('status', 'upcoming')
        .gte('race_date', windowStart)
        .order('race_date', { ascending: true }),
    ]);

    const gatingCtx = {
      daily_stats: computeDailyStatsFromActivities(activities || [], profile?.ftp, windowStart, serverHistory || []),
      subjective: [], // HRV/wellness rules deferred — kept inert
      coefficients: coefficientsForMode(profile?.recovery_mode || 'standard'),
    };

    // 3. Generation ctx — byte-parity with how the arc was activated (coach.js
    //    arc path): same event fields, same race_demand. Resolve the arc's
    //    target race by target_event_date, falling back to the soonest
    //    upcoming race (fetchUpcomingRaces order in coach.js).
    const targetRace =
      (raceGoals || []).find((r) => r.race_date === plan.target_event_date) ||
      (raceGoals || [])[0] ||
      null;
    const tier = plan.tier || 'A';
    const genCtx = {
      coefficients: undefined,
      upcoming_events: [{
        tier,
        date: plan.target_event_date,
        name: targetRace?.name || null,
        race_type: targetRace?.race_type || null,
      }],
      race_demand: targetRace ? buildRaceDemand({ ...targetRace, tier }) : null,
    };

    const availability = await fetchAvailability(userId);

    // 4. Existing arc rows in the window.
    const { data: existingRows } = await supabase
      .from('planned_workouts')
      .select('id, scheduled_date, source, completed, workout_type, name, target_rss, target_duration, duration_minutes, notes, adjustment_reason, phase')
      .eq('plan_id', plan.id)
      .gte('scheduled_date', windowStart)
      .lte('scheduled_date', windowEnd);

    // 5. Compute (pure). Readiness gating stays confined to the next 7 days
    //    even in full mode — today's Form Score must not ease September.
    const { upserts, changes, prescriptions } = computeArcRefill({
      blocks: plan.blocks,
      planStartDate: plan.start_date,
      windowStart,
      windowDays,
      gatingCtx,
      genCtx,
      availability,
      existingRows: existingRows || [],
      gatingWindowDays: WINDOW_DAYS,
      allowInserts: fullMode,
    });

    // 6. Apply as targeted updates (never an onConflict upsert over an existing
    //    row — that would wipe activity_id / actual_* / completed_at).
    await Promise.all(
      upserts
        .filter((u) => u.id)
        .map((u) =>
          supabase
            .from('planned_workouts')
            .update({
              workout_type: u.workout_type,
              name: u.name,
              target_rss: u.target_rss, // dual-write
              target_tss: u.target_tss,
              target_duration: u.target_duration,
              duration_minutes: u.duration_minutes,
              notes: u.notes,
              adjustment_reason: u.adjustment_reason,
            })
            .eq('id', u.id)
            .eq('user_id', userId),
        ),
    );

    // 6a. MIRROR the easing onto calendar_entries — the table /train reads.
    //
    // Until now arc-refill wrote only planned_workouts. Since /train was
    // repointed at calendar_entries for every athlete, an easing that fired was
    // INVISIBLE: the athlete got the "Plan adapted to your readiness" toast and
    // an unchanged calendar. Migration 070's backfill preserved ids, so the id
    // is the join, and every future planned_workouts row has a twin.
    //
    // Only the readiness numbers cross over. Titles and notes are regenerated
    // by the arc generator on every run, so copying them would quietly undo an
    // athlete's rename. And a PINNED entry is one the athlete decided about, so
    // it is skipped outright — the same contract the coach obeys.
    const mirrored = upserts.filter((u) => u.id);
    if (mirrored.length > 0) {
      // Each entry's own details, so the prescription is merged in rather than
      // replacing the JSON wholesale (that wiped a two-a-day's timing cue).
      const { data: existingRows } = await selectWithSportFallback('id, details, sport', (columns) =>
        supabase
          .from('calendar_entries')
          .select(columns)
          .eq('user_id', userId)
          .in('id', mirrored.map((u) => u.id)),
      );
      const existing = new Map((existingRows ?? []).map((r) => [r.id, r]));
      const mirrorResults = await Promise.all(
        mirrored.map((u) => {
          // The structure the generator designed for this day. Until now it
          // was computed and thrown away, so the athlete saw a name and two
          // numbers. Null clears a stale set when the day eases to endurance.
          const details = withPrescription(existing.get(u.id)?.details ?? null, arcPrescription(prescriptions.get(u.scheduled_date)));
          // Planned load from the session's structure, the same rule every
          // other calendar writer follows (plannedLoad.js).
          const load = plannedLoadFor({
            type: 'workout',
            workout_type: u.workout_type,
            target_duration_min: u.target_duration,
            target_load: u.target_rss,
            details,
            sport: existing.get(u.id)?.sport ?? 'cycling',
          });
          return supabase
            .from('calendar_entries')
            .update({
              target_load: load ?? u.target_rss,
              target_duration_min: u.target_duration,
              workout_type: u.workout_type,
              details,
            })
            .eq('id', u.id)
            .eq('user_id', userId)
            .eq('pinned', false);
        }),
      );
      const mirrorErr = mirrorResults.find((r) => r?.error);
      if (mirrorErr) {
        // Non-fatal: planned_workouts already carries the change, and the next
        // run recomputes from scratch. But it must not be silent — an invisible
        // easing is the bug this block exists to close.
        console.error('arc-refill: calendar_entries mirror failed:', mirrorErr.error.message);
      }
    }

    // 6b. Full mode only: insert rows for dates that had none. The unique
    //     (plan_id, scheduled_date) constraint + ignoreDuplicates makes a race
    //     with a concurrent insert harmless (we never overwrite).
    const inserts = upserts
      .filter((u) => !u.id)
      .map((u) => ({ ...u, plan_id: plan.id, user_id: userId }));
    if (inserts.length > 0) {
      const { error: insertErr } = await supabase
        .from('planned_workouts')
        .upsert(inserts, { onConflict: 'plan_id,scheduled_date', ignoreDuplicates: true });
      if (insertErr) {
        console.error('arc-refill: insert of missing arc days failed:', insertErr.message);
      } else {
        // These rows get no calendar_entries twin, so they land in a table
        // /train does not read. Nothing invokes full mode today — the dashboard
        // posts only { userLocalDate } — and mirroring inserts means reading
        // back generated ids, so this is a warning rather than a half-built
        // path. If full mode is ever wired up, mirror them before shipping it.
        console.warn(
          `arc-refill: full mode inserted ${inserts.length} planned_workouts row(s) with no ` +
          'calendar_entries twin — they will NOT appear on /train.'
        );
      }
    }

    // 7. Stamp the refill time (perf backstop).
    await supabase.from('training_plans').update({ last_refill_at: new Date().toISOString() }).eq('id', plan.id);

    if (changes.length > 0) {
      console.log(`🔄 arc-refill: eased/restored ${changes.length} session(s) for plan ${plan.id}.`);
    }
    return res.status(200).json({ changes, count: changes.length, closed_plans: closedPlans });
  } catch (err) {
    console.error('arc-refill failed:', err);
    return res.status(500).json({ error: 'arc_refill_failed' });
  }
}
