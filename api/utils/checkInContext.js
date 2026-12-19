/**
 * Check-In Context Assembly Pipeline
 *
 * Gathers all data needed for the AI coaching check-in system prompt.
 * Works with or without a specific activity — when no activity is provided,
 * fetches the most recent activity for context (if any exist).
 */

import {
  derivePhase,
  derivePhaseFromBlocks,
  deriveCurrentWeek,
  weekBoundsInTz,
  formatDateInTz,
  formatWeekSchedule,
  weekScheduleToText,
  formatHealth,
  fetchProprietaryMetrics,
} from './contextHelpers.js';
import { fetchPlannedSessions, fetchEntryById, fetchEntryByActivityId } from './calendarRead.js';
import { sportTypeOfActivity, describeActivityKind } from './sportTypes.js';
import { isPlanCurrent } from './planLifecycle.js';
import { fetchRaceAnchorRaces, pickNextGoalRace } from './raceAnchor.js';

/**
 * Build a map of workout_id → annotation string from recent accepted decisions.
 * Used to mark workouts in the week schedule that were recently coach-adjusted.
 */
function buildCoachAnnotations(decisions) {
  const annotations = new Map();
  if (!decisions || decisions.length === 0) return annotations;

  for (const d of decisions) {
    if (d.decision !== 'accept' || !d.outcome_notes) continue;

    try {
      const o = typeof d.outcome_notes === 'string' ? JSON.parse(d.outcome_notes) : d.outcome_notes;
      if (!o.applied || !o.workout_id) continue;

      const date = d.decided_at?.split('T')[0] || 'recently';

      switch (o.action) {
        case 'modify':
          annotations.set(o.workout_id, `(coach-adjusted from ${o.original_tss} RSS on ${date})`);
          break;
        case 'insert_rest':
          annotations.set(o.workout_id, `(coach-converted to rest on ${date})`);
          break;
        case 'replace':
          annotations.set(o.workout_id, `(coach-replaced from '${o.original_name}' on ${date})`);
          break;
        case 'drop':
          // Workout no longer exists, but note it in case of re-query edge cases
          annotations.set(o.workout_id, `(coach-dropped on ${date})`);
          break;
        case 'swap':
          if (o.swapped) {
            for (const s of o.swapped) {
              annotations.set(s.id, `(coach-swapped to ${s.moved_to} on ${date})`);
            }
          }
          break;
      }
    } catch {
      // Skip unparseable outcome notes
    }
  }

  return annotations;
}

/**
 * Parse raw outcome_notes JSON into human-readable text.
 * Falls back to the raw string if parsing fails.
 */
function humanizeOutcome(outcomeNotes) {
  if (!outcomeNotes) return '';

  try {
    const o = typeof outcomeNotes === 'string' ? JSON.parse(outcomeNotes) : outcomeNotes;

    if (!o.applied) {
      return `Not applied: ${o.reason || 'unknown reason'}`;
    }

    switch (o.action) {
      case 'modify':
        return `Modified '${o.workout_name || 'workout'}' from ${o.original_tss} to ${o.new_tss} RSS (${Math.round((o.scale_factor || 0.7) * 100)}% scale) on ${o.date || 'unknown date'}`;
      case 'swap':
        if (o.swapped && o.swapped.length === 2) {
          return `Swapped '${o.swapped[0].name}' to ${o.swapped[0].moved_to} and '${o.swapped[1].name}' to ${o.swapped[1].moved_to}`;
        }
        return 'Swapped two workouts';
      case 'insert_rest':
        return `Converted '${o.original_name || 'workout'}' on ${o.date || 'unknown date'} to rest day`;
      case 'drop':
        return `Dropped '${o.workout_name || 'workout'}' on ${o.date || 'unknown date'}`;
      case 'replace':
        return `Replaced '${o.original_name || 'workout'}' with '${o.new_name || 'replacement'}' on ${o.date || 'unknown date'}`;
      default:
        return `Applied: ${o.action || 'unknown action'}`;
    }
  } catch {
    // If it's not valid JSON, return the raw string
    return String(outcomeNotes);
  }
}

/**
 * Assemble the full context package for a coaching check-in.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase - Service role client
 * @param {string} userId
 * @param {string|null} activityId - The activity that triggered this check-in (null for general check-ins)
 * @returns {Promise<object>} Context object ready for system prompt injection
 */
/**
 * Local YYYY-MM-DD for an activity: provider-local wall time first (Strava's
 * start_date_local is a fake-UTC local string — string-split it, never
 * new Date() it), then the user's timezone, then UTC. Wahoo doesn't write
 * start_date_local, hence the fallbacks.
 */
function getActivityLocalDate(activity, userTimezone) {
  if (activity?.start_date_local) return String(activity.start_date_local).split('T')[0];
  if (!activity?.start_date) return null;
  try {
    // en-CA gives YYYY-MM-DD
    return new Date(activity.start_date).toLocaleDateString('en-CA', { timeZone: userTimezone });
  } catch {
    return new Date(activity.start_date).toISOString().split('T')[0];
  }
}

/**
 * Resolve the planned workout an activity fulfilled. Fallback chain:
 *   1. Reverse pointer (activities.matched_planned_workout_id — webhook
 *      auto-match / useTrainingPlan writes it).
 *   2. Forward link (planned_workouts.activity_id — the calendar's
 *      useActivityAutoLink writes ONLY this direction).
 *   3. Same-LOCAL-day planned row, excluding rest days — mirrors the
 *      calendar's own date-equality rule, so the check-in can never call a
 *      ride "unplanned" that the calendar shows as matched.
 *
 * Read-only — persisting the link stays with the webhook/calendar matchers.
 * Exported for unit tests.
 */
export async function resolvePlannedWorkoutForActivity(supabase, userId, activity, userTimezone) {
  if (!activity) return null;

  if (activity.matched_planned_workout_id) {
    const entry = await fetchEntryById(userId, activity.matched_planned_workout_id);
    if (entry) return entry;
  }

  if (activity.id) {
    const entry = await fetchEntryByActivityId(userId, activity.id);
    if (entry) return entry;
  }

  const localDate = getActivityLocalDate(activity, userTimezone);
  if (localDate) {
    // Rest days and races are both excluded: neither is a session a ride
    // fulfils, and a race day is handled by the race path.
    const sameDay = await fetchPlannedSessions(userId, {
      from: localDate,
      to: localDate,
      types: ['workout'],
    });
    if (sameDay.length > 0) {
      // On a two-session day, prefer the session of this activity's sport so
      // a run's check-in is about the run, not the day's ride.
      const sport = activity.type || activity.sport_type ? sportTypeOfActivity(activity) : null;
      const ofSport = sport ? sameDay.filter((w) => w.sport === sport || w.sport === 'multi') : [];
      const pool = ofSport.length > 0 ? ofSport : sameDay;
      return (
        sameDay.find((w) => w.activity_id === activity.id) ||
        pool.find((w) => w.completed || w.activity_id) ||
        pool[0]
      );
    }
  }

  return null;
}

export async function assembleCheckInContext(supabase, userId, activityId) {
  // Build the activity query — specific activity or most recent one
  const activityQuery = activityId
    ? supabase.from('activities').select('*').eq('id', activityId).maybeSingle()
    : supabase.from('activities').select('*').eq('user_id', userId)
        .is('duplicate_of', null)
        .order('start_date', { ascending: false }).limit(1).maybeSingle();

  // Run independent queries in parallel
  const [
    activityResult,
    planResult,
    fitnessResult,
    coachSettingsResult,
    decisionsResult,
    healthResult,
    memoryResult,
    recentConversationsResult,
    userProfileResult,
    dailyLoadResult,
  ] = await Promise.all([
    activityQuery,

    supabase
      .from('training_plans')
      // All active rows: an ended plan (target race passed) still says
      // 'active' until arc-refill closes it, so the pick happens below once
      // the athlete's today is known.
      .select('id, name, current_week, duration_weeks, methodology, goal, status, start_date, started_at, end_date, target_event_date, blocks')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false }),

    supabase
      .from('fitness_snapshots')
      .select('ctl:tfi, atl:afi, tsb:form_score, weekly_tss:weekly_rss, load_trend, overtraining_risk')
      .eq('user_id', userId)
      .order('snapshot_week', { ascending: false })
      .limit(1)
      .maybeSingle(),


    supabase
      .from('user_coach_settings')
      .select('user_preferred_name, coach_name, coaching_persona, coaching_experience_level')
      .eq('user_id', userId)
      .maybeSingle(),

    supabase
      .from('coach_check_in_decisions')
      .select('decision, recommendation_summary, outcome_notes, decided_at')
      .eq('user_id', userId)
      .order('decided_at', { ascending: false })
      .limit(5),

    supabase
      .from('health_metrics')
      .select('resting_hr, hrv_ms, sleep_hours, sleep_quality, energy_level, metric_date')
      .eq('user_id', userId)
      .order('metric_date', { ascending: false })
      .limit(1)
      .maybeSingle(),

    supabase
      .from('coach_memory')
      .select('category, content')
      .eq('user_id', userId)
      .eq('is_active', true)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`) // expired memories are history
      .order('created_at', { ascending: false })
      .limit(10),

    // Recent command bar conversations (cross-context awareness)
    supabase
      .from('coach_conversations')
      .select('role, message, timestamp')
      .eq('user_id', userId)
      .in('role', ['user', 'coach'])
      .order('timestamp', { ascending: false })
      .limit(10),

    // User profile (timezone, FTP, weight, experience, primary sport)
    supabase
      .from('user_profiles')
      .select('timezone, ftp, weight_kg, experience_level, primary_sport')
      .eq('id', userId)
      .maybeSingle(),

    // Most-recent daily training load — primarily for terrain_class,
    // which was added in migration 068. We already pull CTL/ATL/TSB
    // from the weekly fitness_snapshots above, so this is a tiny
    // point lookup, not a replacement.
    supabase
      .from('training_load_daily')
      .select('terrain_class, date')
      .eq('user_id', userId)
      .order('date', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const activity = activityResult.data;
  const activePlanRows = planResult.data || [];
  const fitness = fitnessResult.data;
  const coachSettings = coachSettingsResult.data;
  const decisions = decisionsResult.data || [];
  const health = healthResult.data;
  const memories = memoryResult.data || [];
  const recentConversations = recentConversationsResult.data || [];
  const userProfile = userProfileResult?.data || {};
  const userTimezone = userProfile.timezone || 'America/New_York';
  const lifecycleToday = formatDateInTz(new Date(), userTimezone);
  const plan = activePlanRows.find((p) => isPlanCurrent(p, lifecycleToday)) || null;
  const { upcoming: upcomingRaces } = await fetchRaceAnchorRaces(userId, lifecycleToday);
  // The goal race, from the calendar. This used to read race_goals with no
  // date filter, priority first — so a finished A race beat every real one.
  const raceGoal = pickNextGoalRace(upcomingRaces);

  // Get matched planned workout (if any) — reverse pointer, then the
  // calendar's forward link, then same-local-day fallback.
  const plannedWorkout = await resolvePlannedWorkoutForActivity(supabase, userId, activity, userTimezone);

  // The plan's REAL current week, derived from its start date (the stored
  // current_week column was historically never advanced past 1).
  const todayLocalStr = formatDateInTz(new Date(), userTimezone);
  const computedWeek = plan ? deriveCurrentWeek(plan, todayLocalStr) : 0;

  // Get week schedule (planned workouts for the current calendar week).
  // Filter by scheduled_date, NOT week_number — week_number stamps are
  // unreliable (coach-inserted rows are stamped 1 regardless of date).
  //
  // ATHLETE-scoped and no longer conditional on a plan. It used to require one
  // and filter on `plan_id = plan.id`, so a coach- or calendar-created session
  // — which carries no plan_id — was missing from the week the coach describes
  // back to the athlete, and an athlete with no plan got an empty week.
  //
  // weekEndStr stays EXCLUSIVE, matching the old .lt().
  const { weekStartStr, weekEndStr } = weekBoundsInTz(new Date(), userTimezone);
  const weekScheduleRaw = (
    await fetchPlannedSessions(userId, { from: weekStartStr, to: weekEndStr })
  ).filter((w) => w.scheduled_date < weekEndStr);

  // Derive phase — blocks-first for arc plans, week-ratio heuristic as fallback.
  const phase = plan
    ? (derivePhaseFromBlocks(plan.blocks, todayLocalStr)
        || derivePhase(computedWeek, plan.duration_weeks, plan.methodology))
    : { blockName: 'General Training', blockPurpose: 'Build overall fitness and consistency.' };

  // Calculate deviation — canonical target_rss first, legacy fallback
  const plannedTss = plannedWorkout?.target_rss ?? plannedWorkout?.target_tss ?? null;
  const actualTss = activity?.rss || null;
  let deviationPercent = null;
  if (plannedTss && actualTss) {
    deviationPercent = Math.round(((actualTss - plannedTss) / plannedTss) * 100);
  }

  // Fetch structured deviation records (unresolved)
  let structuredDeviations = [];
  try {
    const { data: deviationRows } = await supabase
      .from('plan_deviations')
      .select('id, deviation_date, planned_tss, actual_tss, tss_delta, deviation_type, severity_score, options_json')
      .eq('user_id', userId)
      .is('resolved_at', null)
      .order('deviation_date', { ascending: false })
      .limit(5);
    structuredDeviations = deviationRows || [];
  } catch (devError) {
    // Non-critical — proceed without deviation data
    console.warn('Failed to fetch structured deviations:', devError.message);
  }

  // Flag whether this is an activity-based or general check-in. Declared here,
  // before its first use: it used to sit below lastActivityKind, so every call
  // threw a ReferenceError (temporal dead zone) before any context was built.
  const hasActivity = !!activity;
  const lastActivityKind = hasActivity ? describeActivityKind(activity) : null;

  // Build power summary (cycling or activities with actual wattage)
  const powerMetrics = activity
    ? [
        activity.average_watts ? `avg=${activity.average_watts}W` : null,
        activity.effective_power ? `EP=${activity.effective_power}W` : null,
        activity.max_watts ? `max=${activity.max_watts}W` : null,
      ].filter(Boolean)
    : [];
  const powerSummary = !activity
    ? 'No activity data'
    : powerMetrics.length > 0
      ? powerMetrics.join(', ')
      : lastActivityKind?.category === 'cycling'
        ? 'No power data'
        : null;

  // Format decision history with humanized outcome notes
  const decisionHistory = decisions.length > 0
    ? decisions.map((d) => {
        const outcome = d.outcome_notes ? ` -> ${humanizeOutcome(d.outcome_notes)}` : '';
        return `[${d.decided_at?.split('T')[0]}] ${d.decision.toUpperCase()}: ${d.recommendation_summary}${outcome}`;
      }).join('\n')
    : 'No previous decisions.';

  // Format memories
  const memoryText = memories.length > 0
    ? memories.map((m) => `[${m.category}] ${m.content}`).join('\n')
    : '';

  // Format health
  const healthText = formatHealth(health);

  // Build structured week schedule (for UI) and text version (for prompt)
  const weekSchedule = formatWeekSchedule(weekScheduleRaw);

  // Build coach-adjustment annotations from recent decisions
  const coachAnnotations = buildCoachAnnotations(decisions);
  const weekScheduleText = weekScheduleToText(weekSchedule, coachAnnotations);

  // Fetch proprietary metrics (EFI/TWL/TCAS) — non-blocking
  const proprietaryMetrics = await fetchProprietaryMetrics(supabase, userId);

  // Build athlete profile
  const ftp = userProfile.ftp || null;
  const weightKg = userProfile.weight_kg || null;
  const athleteProfile = {
    ftp,
    weight_kg: weightKg,
    wkg: ftp && weightKg ? parseFloat((ftp / weightKg).toFixed(1)) : null,
    experience_level: userProfile.experience_level || null,
    primary_sport: userProfile.primary_sport || 'cycling',
  };

  // Compute user-local date using their timezone
  let userLocalDateStr = '';
  let userLocalDayOfWeek = '';
  try {
    const now = new Date();
    userLocalDateStr = now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: userTimezone,
    });
    userLocalDayOfWeek = now.toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: userTimezone,
    });
  } catch (tzError) {
    // Fallback to UTC if timezone is invalid
    const now = new Date();
    userLocalDateStr = now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    userLocalDayOfWeek = now.toLocaleDateString('en-US', { weekday: 'long' });
  }

  return {
    rider_name: coachSettings?.user_preferred_name || 'Rider',
    persona_id: coachSettings?.coaching_persona || 'pragmatist',
    experience_level: coachSettings?.coaching_experience_level || null,
    has_activity: hasActivity,
    user_timezone: userTimezone,
    user_local_date: userLocalDateStr,
    user_local_day: userLocalDayOfWeek,
    athlete: athleteProfile,
    proprietary_metrics: proprietaryMetrics,

    goal_event: raceGoal
      ? `${raceGoal.name} (${raceGoal.race_type}, ${raceGoal.race_date}, Priority ${raceGoal.priority})`
      : null,

    block_name: phase.blockName,
    block_purpose: phase.blockPurpose,
    current_week: computedWeek || 0,
    total_weeks: plan?.duration_weeks || 0,

    ctl: fitness?.ctl || null,
    atl: fitness?.atl || null,
    form: fitness?.tsb || null,
    load_trend: fitness?.load_trend || null,
    overtraining_risk: fitness?.overtraining_risk || null,
    today_terrain_class: dailyLoadResult?.data?.terrain_class || null,

    week_schedule: weekSchedule,
    week_schedule_text: weekScheduleText,

    last_activity: hasActivity
      ? {
          date: activity.start_date_local || activity.start_date || 'Unknown',
          type: activity.type || activity.sport_type || 'Activity',
          sport_type: activity.sport_type || null,
          sport: lastActivityKind.category,
          sport_label: lastActivityKind.label,
          activity_noun: lastActivityKind.noun,
          name: activity.name || 'Untitled Activity',
          planned_tss: plannedTss,
          actual_tss: actualTss,
          deviation_percent: deviationPercent,
          over_or_under: deviationPercent != null
            ? (deviationPercent >= 0 ? 'over' : 'under')
            : null,
          duration_minutes: activity.moving_time ? Math.round(activity.moving_time / 60) : 0,
          distance_km: activity.distance ? Math.round((activity.distance / 1000) * 10) / 10 : 0,
          power_summary: powerSummary,
          average_heartrate: activity.average_heartrate || null,
          execution_score: activity.execution_score || null,
          execution_rating: activity.execution_rating || null,
        }
      : null,

    decision_history: decisionHistory,
    health: healthText,
    memories: memoryText,
    recent_conversations: recentConversations.length > 0
      ? recentConversations
          .reverse()
          .map((m) => `${m.role === 'coach' ? 'Coach' : 'Athlete'}: ${m.message.length > 200 ? m.message.substring(0, 200) + '...' : m.message}`)
          .join('\n')
      : '',

    structured_deviations: structuredDeviations,
  };
}
