/**
 * Deterministic calendar rebalancing when an athlete blocks, time-caps, or
 * frees up days on their calendar.
 *
 * Operates directly on `calendar_entries` (no legacy `activePlan` required),
 * honors races, completed/skipped sessions, pinned edits, multi-sport
 * occupancy, time caps, and hard-day spacing, and pairs with the AI Coach
 * (`recommendCoach` + `coachPrompt`) whenever a change involves illness,
 * fatigue, multi-day travel, or a packed week with no clean slot.
 */

import {
  dayOfWeekFromDateKey,
  resolveDateAvailability,
  shiftDateKey,
} from '../../../api/utils/availability.js';
import { entrySport } from '../../../api/utils/entrySport.js';
import { isSkippedSession } from '../../../api/utils/sessionSkipped.js';
import {
  moveEntry,
  setEntryStatus,
  swapEntries,
  updateEntry,
} from './calendarMutations';
import type { DayAvailability, DateOverride } from '../../types/training';

export type AvailabilityChangeKind = 'block' | 'cap' | 'free' | 'reset';

export interface RebalanceInputEntry {
  id: string;
  date?: string;
  scheduled_date?: string;
  title?: string;
  name?: string;
  type?: string;
  entry_type?: string;
  workout_id?: string | null;
  workout_type?: string | null;
  sport?: string | null;
  status?: string;
  completed?: boolean;
  skipped_reason?: string | null;
  target_duration_min?: number | null;
  target_duration?: number | null;
  target_load?: number | null;
  target_rss?: number | null;
  target_tss?: number | null;
  pinned?: boolean;
  notes?: string | null;
}

interface NormalizedEntry {
  id: string;
  date: string;
  title: string;
  type: 'workout' | 'race' | 'rest' | 'note';
  workoutId: string | null;
  workoutType: string | null;
  sport: string | null;
  status: 'planned' | 'done' | 'skipped' | 'missed';
  durationMin: number | null;
  load: number | null;
  pinned: boolean;
  notes: string | null;
  skippedReason: string | null;
  tier: 'race' | 'hard' | 'long' | 'easy' | 'support' | 'rest';
  priority: number;
}

export type RebalanceAction =
  | {
      kind: 'move';
      entryId: string;
      entryTitle: string;
      sport: string | null;
      fromDate: string;
      toDate: string;
      /**
       * The rest entry on `toDate`, if any. It trades places with the moved
       * session (it lands on `fromDate`), so nothing is deleted and undo can
       * swap the two back. It used to be deleted outright and never restored.
       */
      restEntryId?: string | null;
      reason: string;
    }
  | {
      kind: 'swap';
      entryAId: string;
      entryATitle: string;
      dateA: string;
      entryBId: string;
      entryBTitle: string;
      dateB: string;
      reason: string;
    }
  | {
      kind: 'shorten';
      entryId: string;
      entryTitle: string;
      date: string;
      fromDurationMin: number;
      toDurationMin: number;
      fromLoad: number | null;
      toLoad: number | null;
      reason: string;
    }
  | {
      kind: 'skip';
      entryId: string;
      entryTitle: string;
      date: string;
      skippedReason: string;
      reason: string;
    };

export interface RebalancePlan {
  actions: RebalanceAction[];
  summary: string;
  recommendCoach: boolean;
  coachReason: string | null;
  coachPrompt: string;
  affectedCount: number;
}

export interface RebalancePreferences {
  maxWorkoutsPerWeek?: number | null;
  maxHardDaysPerWeek?: number | null;
  preferWeekendLongRides?: boolean;
  preferWeekendLongRuns?: boolean;
}

export interface ComputeRebalanceOptions {
  entries: RebalanceInputEntry[];
  changedDates: string[];
  changeKind: AvailabilityChangeKind;
  reason?: string | null;
  maxDurationMinutes?: number | null;
  weeklyAvailability: DayAvailability[];
  dateOverrides: Map<string, DateOverride> | Record<string, DateOverride> | DateOverride[];
  preferences?: RebalancePreferences | null;
  todayKey: string;
  /**
   * The inclusive date range `entries` covers. A candidate day outside it is
   * never chosen: its sessions weren't loaded, so it would look open even if
   * it held a race or a session of the same sport.
   */
  knownRange?: { from: string; to: string } | null;
}

const HARD_TYPES = new Set([
  'vo2max',
  'threshold',
  'anaerobic',
  'sprint',
  'sweet_spot',
  'tempo',
  'intervals',
  'race_pace',
  'hill_repeats',
  'lactate_threshold',
  'climbing_repeats',
  'over_unders',
]);

const LONG_TYPES = new Set(['long_ride', 'long_run', 'century', 'gran_fondo']);

const SUPPORT_TYPES = new Set(['strength', 'core', 'mobility', 'flexibility', 'yoga', 'cross_training']);

// Stems take their endings (`injur\w*` matches injury, injured, injuries):
// with a bare `\binjur\b` the word boundary needed the word to END there, so
// "Injury", "Illness", "Exhausted" and "Overtrained" were never recognised and
// those sessions were moved onto other days instead of skipped.
const FATIGUE_REASON_RE =
  /\b(ill|illness\w*|sick\w*|fever\w*|flu|fatigue\w*|tired\w*|exhaust\w*|legs need rest|sore\w*|injur\w*|pain|painful|burn[\s-]?out|over[\s-]?train\w*)\b/i;

// "Cold" is an illness only when it isn't about the weather: the Weather chip
// with a note of "too cold" used to skip every session instead of moving them.
const COLD_RE = /\bcold\b/i;
const ILLNESS_COLD_RE = /\b(a|head|chest|caught|got|have|having)\s+(a\s+)?cold\b/i;
const WEATHER_RE = /\b(weather|snow\w*|rain\w*|ice|icy|wind\w*|storm\w*|freez\w*|temperature|degrees)\b/i;

export function isFatigueOrIllnessReason(reason?: string | null): boolean {
  if (!reason) return false;
  if (FATIGUE_REASON_RE.test(reason)) return true;
  if (!COLD_RE.test(reason)) return false;
  return ILLNESS_COLD_RE.test(reason) || !WEATHER_RE.test(reason);
}

function classifyTier(raw: {
  type: string;
  workoutType: string | null;
  title: string;
  sport: string | null;
  durationMin: number | null;
}): NormalizedEntry['tier'] {
  if (raw.type === 'race') return 'race';
  if (raw.type === 'rest' || raw.workoutType === 'rest') return 'rest';
  const wt = (raw.workoutType || '').toLowerCase();
  if (raw.sport === 'other' || SUPPORT_TYPES.has(wt)) return 'support';
  if (HARD_TYPES.has(wt)) return 'hard';
  if (LONG_TYPES.has(wt)) return 'long';

  const titleLower = raw.title.toLowerCase();
  if (/\b(vo2|threshold|sweet\s*spot|interval|over[\s-]?under|anaerobic|sprint|tempo|track|fartlek)\b/.test(titleLower)) {
    return 'hard';
  }
  if (raw.durationMin != null) {
    if (raw.sport === 'running' && raw.durationMin >= 75) return 'long';
    if (raw.sport !== 'running' && raw.sport !== 'other' && raw.durationMin >= 120) return 'long';
  }
  return 'easy';
}

function tierPriority(tier: NormalizedEntry['tier']): number {
  switch (tier) {
    case 'race':
      return 100;
    case 'hard':
      return 80;
    case 'long':
      return 75;
    case 'easy':
      return 40;
    case 'support':
      return 25;
    case 'rest':
    default:
      return 0;
  }
}

function normalizeEntry(e: RebalanceInputEntry): NormalizedEntry | null {
  const date = e.date ?? e.scheduled_date;
  if (!e.id || !date) return null;
  const rawType = (e.type ?? e.entry_type ?? 'workout') as NormalizedEntry['type'];
  const type: NormalizedEntry['type'] =
    rawType === 'race' || rawType === 'rest' || rawType === 'note' ? rawType : 'workout';

  const skipped = isSkippedSession(e as unknown as Record<string, unknown>);
  let status: NormalizedEntry['status'] = 'planned';
  if (e.status === 'done' || e.completed) status = 'done';
  else if (e.status === 'skipped' || skipped) status = 'skipped';
  else if (e.status === 'missed') status = 'missed';

  const title = (e.title ?? e.name ?? 'Workout').trim() || 'Workout';
  const durationMin = e.target_duration_min ?? e.target_duration ?? null;
  const load = e.target_load ?? e.target_rss ?? e.target_tss ?? null;
  const sport = e.sport ?? entrySport({
    type,
    workout_type: e.workout_type,
    workout_id: e.workout_id,
    title,
  });

  const tier = classifyTier({
    type,
    workoutType: e.workout_type ?? null,
    title,
    sport,
    durationMin,
  });

  return {
    id: e.id,
    date,
    title,
    type,
    workoutId: e.workout_id ?? null,
    workoutType: e.workout_type ?? null,
    sport,
    status,
    durationMin,
    load,
    pinned: Boolean(e.pinned),
    notes: e.notes ?? null,
    skippedReason: e.skipped_reason ?? null,
    tier,
    priority: tierPriority(tier),
  };
}

/** Return Monday (YYYY-MM-DD) of the Mon–Sun week containing `dateKey`. */
function mondayOfWeek(dateKey: string): string {
  const dow = dayOfWeekFromDateKey(dateKey) ?? 1;
  const back = dow === 0 ? 6 : dow - 1;
  return shiftDateKey(dateKey, -back);
}

function daysDiff(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  return Math.round((tb - ta) / 86_400_000);
}

export function formatShortDate(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function entriesOn(list: NormalizedEntry[], dateKey: string): NormalizedEntry[] {
  return list.filter((e) => e.date === dateKey && e.status !== 'skipped');
}

function hasHardOrRace(list: NormalizedEntry[], dateKey: string): boolean {
  return entriesOn(list, dateKey).some((e) => e.tier === 'hard' || e.tier === 'race');
}

function hasLong(list: NormalizedEntry[], dateKey: string): boolean {
  return entriesOn(list, dateKey).some((e) => e.tier === 'long');
}

function isWeekend(dateKey: string): boolean {
  const dow = dayOfWeekFromDateKey(dateKey);
  return dow === 0 || dow === 6;
}

interface CandidateChoice {
  date: string;
  score: number;
  reasons: string[];
  restEntryId: string | null;
  displacedEasy: NormalizedEntry | null;
}

type KnownRange = ComputeRebalanceOptions['knownRange'];

function isInKnownRange(dateKey: string, knownRange: KnownRange): boolean {
  if (!knownRange) return true;
  return dateKey >= knownRange.from && dateKey <= knownRange.to;
}

/** Simulate a move: the session goes to `toDate`, a rest entry there comes back to `fromDate`. */
function simulateMove(
  sim: NormalizedEntry[],
  entryId: string,
  fromDate: string,
  toDate: string,
  restEntryId: string | null | undefined,
): NormalizedEntry[] {
  return sim.map((e) => {
    if (e.id === entryId) return { ...e, date: toDate };
    if (restEntryId && e.id === restEntryId) return { ...e, date: fromDate };
    return e;
  });
}

function findBestTargetDay(
  workout: NormalizedEntry,
  simEntries: NormalizedEntry[],
  weeklyAvailability: DayAvailability[],
  dateOverrides: ComputeRebalanceOptions['dateOverrides'],
  preferences: RebalancePreferences,
  todayKey: string,
  options: {
    allowDisplacement?: boolean;
    allowNextWeekCarryover?: boolean;
    excludeDates?: Set<string>;
    knownRange?: KnownRange;
  } = {},
): CandidateChoice | null {
  const {
    allowDisplacement = true,
    allowNextWeekCarryover = true,
    excludeDates = new Set(),
    knownRange = null,
  } = options;
  const weekMon = mondayOfWeek(workout.date);
  const weekSun = shiftDateKey(weekMon, 6);
  const workoutDow = dayOfWeekFromDateKey(workout.date) ?? 1;

  // Build candidate dates: same Mon-Sun week, plus Mon/Tue next week if the
  // blocked day is late in the week (Fri/Sat/Sun).
  const candidateDates: Array<{ date: string; nextWeek: boolean }> = [];
  for (let i = 0; i < 7; i++) {
    candidateDates.push({ date: shiftDateKey(weekMon, i), nextWeek: false });
  }
  if (allowNextWeekCarryover && (workoutDow === 5 || workoutDow === 6 || workoutDow === 0)) {
    candidateDates.push({ date: shiftDateKey(weekSun, 1), nextWeek: true });
    candidateDates.push({ date: shiftDateKey(weekSun, 2), nextWeek: true });
  }

  const preferWeekendLong = workout.sport === 'running'
    ? (preferences.preferWeekendLongRuns ?? preferences.preferWeekendLongRides ?? true)
    : (preferences.preferWeekendLongRides ?? true);

  let best: CandidateChoice | null = null;

  for (const { date: candDate, nextWeek } of candidateDates) {
    if (candDate === workout.date) continue;
    if (candDate < todayKey) continue;
    if (excludeDates.has(candDate)) continue;
    if (!isInKnownRange(candDate, knownRange)) continue;
    // A hard session also needs its neighbours known, for the back-to-back check.
    if (
      workout.tier === 'hard' &&
      (!isInKnownRange(shiftDateKey(candDate, -1), knownRange) ||
        !isInKnownRange(shiftDateKey(candDate, 1), knownRange))
    ) {
      continue;
    }

    const avail = resolveDateAvailability(candDate, weeklyAvailability, dateOverrides);
    if (avail.status === 'blocked') continue;

    // Duration cap check on candidate day.
    if (avail.maxDurationMinutes != null && workout.durationMin != null) {
      if (workout.durationMin > avail.maxDurationMinutes) {
        // Hard or long workouts shouldn't be pushed onto a day that can't fit them.
        if (workout.tier === 'hard' || workout.tier === 'long') continue;
      }
    }

    const dayEntries = entriesOn(simEntries, candDate).filter((e) => e.id !== workout.id);
    // Never move onto a race day.
    if (dayEntries.some((e) => e.type === 'race')) continue;

    const realWorkouts = dayEntries.filter((e) => e.type === 'workout' && e.tier !== 'rest');
    const restRow = dayEntries.find((e) => e.type === 'rest' || e.tier === 'rest') || null;
    // A pinned rest day is one the athlete chose. Don't put a session on it.
    if (restRow?.pinned) continue;
    const sameSport = realWorkouts.filter((e) => (e.sport ?? 'cycling') === (workout.sport ?? 'cycling'));

    let displacedEasy: NormalizedEntry | null = null;
    let score = 50;
    const reasons: string[] = [];

    if (sameSport.length > 0) {
      // Only allow displacing a single unpinned, lower-priority easy session
      // when moving a key (hard or long) session.
      const sole = sameSport.length === 1 ? sameSport[0] : null;
      if (
        allowDisplacement &&
        sole &&
        sole.status === 'planned' &&
        !sole.pinned &&
        (workout.tier === 'hard' || workout.tier === 'long') &&
        sole.tier === 'easy'
      ) {
        displacedEasy = sole;
        score -= 22;
        reasons.push(`swaps with ${sole.title}`);
      } else {
        continue;
      }
    } else if (realWorkouts.length === 0) {
      score += 24;
      reasons.push(avail.isOverride && avail.weeklyStatus === 'blocked' ? 'freed-up day' : 'open day');
    } else {
      // Different sport already on this day (e.g., ride + strength or ride + run).
      // Prefer open days first, allow multi-sport sharing when needed.
      score += 6;
      reasons.push('shares day with other sport');
    }

    if (avail.status === 'preferred') {
      score += 14;
      reasons.push('preferred day');
    }

    // Hard-day adjacency protection.
    const prevDate = shiftDateKey(candDate, -1);
    const nextDate = shiftDateKey(candDate, 1);
    const simWithoutWorkout = simEntries.filter((e) => e.id !== workout.id);

    if (workout.tier === 'hard') {
      const adjHard = hasHardOrRace(simWithoutWorkout, prevDate) || hasHardOrRace(simWithoutWorkout, nextDate);
      if (adjHard) {
        score -= 48;
        reasons.push('adjacent to hard day');
      } else {
        score += 10;
        reasons.push('avoids back-to-back hard days');
      }
      if (hasLong(simWithoutWorkout, prevDate) || hasLong(simWithoutWorkout, nextDate)) {
        score -= 10;
      }
    }

    if (workout.tier === 'long') {
      if (preferWeekendLong && isWeekend(candDate)) {
        score += 18;
        reasons.push('weekend long slot');
      }
      if (hasHardOrRace(simWithoutWorkout, prevDate) || hasHardOrRace(simWithoutWorkout, nextDate)) {
        score -= 12;
      }
    }

    if (nextWeek) {
      score -= 14;
      reasons.push('early next week');
    }

    const dist = Math.abs(daysDiff(workout.date, candDate));
    score -= dist * 3;

    if (!best || score > best.score) {
      best = {
        date: candDate,
        score,
        reasons,
        restEntryId: restRow?.id ?? null,
        displacedEasy,
      };
    }
  }

  return best && best.score >= 18 ? best : null;
}

function buildCoachPrompt(
  changedDates: string[],
  changeKind: AvailabilityChangeKind,
  reason: string | null | undefined,
  maxDurationMinutes: number | null | undefined,
  affectedWorkouts: NormalizedEntry[],
): string {
  const dateSummary = changedDates.length === 1
    ? formatShortDate(changedDates[0])
    : `${formatShortDate(changedDates[0])} – ${formatShortDate(changedDates[changedDates.length - 1])}`;

  const workoutList = affectedWorkouts.length > 0
    ? ` (currently scheduled: ${affectedWorkouts.map((w) => `${w.title} on ${formatShortDate(w.date)}`).join(', ')})`
    : '';

  if (changeKind === 'block') {
    const why = reason ? ` because of ${reason}` : '';
    return `I blocked ${dateSummary}${why}${workoutList}. Can you rebalance my training around this?`;
  }
  if (changeKind === 'cap') {
    const why = reason ? ` (${reason})` : '';
    return `I only have ${maxDurationMinutes} minutes on ${dateSummary}${why}${workoutList}. Can you adjust my week to fit?`;
  }
  if (changeKind === 'free') {
    return `I freed up ${dateSummary} (which is usually blocked). Can we use it to give my week better spacing or adjust the schedule?`;
  }
  return `I updated my availability for ${dateSummary}. Can you check if my week needs any adjustments?`;
}

/**
 * Compute a deterministic rebalance plan for a calendar availability change.
 * Pure — never mutates inputs or the database.
 */
export function computeAvailabilityRebalance(options: ComputeRebalanceOptions): RebalancePlan {
  const {
    entries: rawEntries,
    changedDates,
    changeKind,
    reason = null,
    maxDurationMinutes = null,
    weeklyAvailability,
    dateOverrides,
    preferences = {},
    todayKey,
    knownRange = null,
  } = options;

  const prefs: RebalancePreferences = preferences || {};
  const uniqueDates = Array.from(new Set(changedDates.filter((d) => d >= todayKey))).sort();
  const normalized = rawEntries
    .map(normalizeEntry)
    .filter((e): e is NormalizedEntry => e !== null);

  if (uniqueDates.length === 0) {
    return {
      actions: [],
      summary: 'No upcoming dates affected.',
      recommendCoach: false,
      coachReason: null,
      coachPrompt: buildCoachPrompt(changedDates, changeKind, reason, maxDurationMinutes, []),
      affectedCount: 0,
    };
  }

  const changedSet = new Set(uniqueDates);
  const actions: RebalanceAction[] = [];
  let recommendCoach = false;
  let coachReason: string | null = null;

  // Mutable working copy of calendar entries for multi-step scoring.
  let simEntries = normalized.map((e) => ({ ...e }));

  // ── CASE 1: BLOCKING ONE OR MORE DAYS ─────────────────────────────────────
  if (changeKind === 'block') {
    const affected = simEntries
      .filter(
        (e) =>
          changedSet.has(e.date) &&
          e.type === 'workout' &&
          e.tier !== 'rest' &&
          e.status === 'planned',
      )
      .sort((a, b) => b.priority - a.priority || a.date.localeCompare(b.date));

    if (affected.length === 0) {
      return {
        actions: [],
        summary: uniqueDates.length === 1
          ? `No workouts on ${formatShortDate(uniqueDates[0])} — future plans and your coach will keep it clear.`
          : `No workouts on those ${uniqueDates.length} days — future plans and your coach will keep them clear.`,
        recommendCoach: false,
        coachReason: null,
        coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, []),
        affectedCount: 0,
      };
    }

    // Illness / fatigue: do NOT cram missed intensity onto another day.
    if (isFatigueOrIllnessReason(reason)) {
      for (const w of affected) {
        actions.push({
          kind: 'skip',
          entryId: w.id,
          entryTitle: w.title,
          date: w.date,
          skippedReason: reason || 'Rest / recovery',
          reason: 'Skipped instead of cramming load while recovering',
        });
      }
      return {
        actions,
        summary: `Skip ${affected.length} session${affected.length === 1 ? '' : 's'} to protect recovery.`,
        recommendCoach: true,
        coachReason: 'Since this is for recovery or illness, your coach can also ease the next few days.',
        coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, affected),
        affectedCount: affected.length,
      };
    }

    let keyMovedOrSkipped = 0;
    let skippedCount = 0;

    for (const workout of affected) {
      if (workout.tier === 'hard' || workout.tier === 'long') keyMovedOrSkipped++;

      const target = findBestTargetDay(
        workout,
        simEntries,
        weeklyAvailability,
        dateOverrides,
        prefs,
        todayKey,
        { knownRange },
      );

      if (target && !target.displacedEasy) {
        actions.push({
          kind: 'move',
          entryId: workout.id,
          entryTitle: workout.title,
          sport: workout.sport,
          fromDate: workout.date,
          toDate: target.date,
          restEntryId: target.restEntryId,
          reason: target.reasons.slice(0, 2).join(', '),
        });
        simEntries = simulateMove(simEntries, workout.id, workout.date, target.date, target.restEntryId);
      } else if (target && target.displacedEasy) {
        const easy = target.displacedEasy;
        // First move key workout onto target.date, then try to shift easy to another open day.
        const nextSim = simEntries.map((e) =>
          e.id === workout.id ? { ...e, date: target.date } : e,
        );
        const easyTarget = findBestTargetDay(
          easy,
          nextSim,
          weeklyAvailability,
          dateOverrides,
          prefs,
          todayKey,
          { allowDisplacement: false, excludeDates: new Set([target.date]), knownRange },
        );

        actions.push({
          kind: 'move',
          entryId: workout.id,
          entryTitle: workout.title,
          sport: workout.sport,
          fromDate: workout.date,
          toDate: target.date,
          restEntryId: null,
          reason: `preserves key session (${target.reasons.filter((r) => !r.startsWith('swaps')).slice(0, 1).join(', ') || 'best fit'})`,
        });

        if (easyTarget) {
          actions.push({
            kind: 'move',
            entryId: easy.id,
            entryTitle: easy.title,
            sport: easy.sport,
            fromDate: easy.date,
            toDate: easyTarget.date,
            restEntryId: easyTarget.restEntryId,
            reason: `shifted to make room for ${workout.title}`,
          });
          simEntries = simulateMove(nextSim, easy.id, easy.date, easyTarget.date, easyTarget.restEntryId);
        } else {
          actions.push({
            kind: 'skip',
            entryId: easy.id,
            entryTitle: easy.title,
            date: easy.date,
            skippedReason: `Replaced by ${workout.title}`,
            reason: `dropped easy session to keep ${workout.title}`,
          });
          skippedCount++;
          simEntries = nextSim.map((e) =>
            e.id === easy.id ? { ...e, status: 'skipped' } : e,
          );
        }
      } else {
        actions.push({
          kind: 'skip',
          entryId: workout.id,
          entryTitle: workout.title,
          date: workout.date,
          skippedReason: reason || 'Day blocked',
          reason: 'no open day without stacking hard sessions',
        });
        skippedCount++;
        simEntries = simEntries.map((e) =>
          e.id === workout.id ? { ...e, status: 'skipped' } : e,
        );
      }
    }

    if (uniqueDates.length >= 3) {
      recommendCoach = true;
      coachReason = 'Multi-day block — your coach can reshape load across this week and next.';
    } else if (skippedCount > 0 || keyMovedOrSkipped >= 2) {
      recommendCoach = true;
      coachReason = 'Tight week — your coach can rebalance intensity and volume across the block.';
    }

    const moveCount = actions.filter((a) => a.kind === 'move').length;
    const skipActions = actions.filter((a) => a.kind === 'skip').length;
    const parts: string[] = [];
    if (moveCount > 0) parts.push(`Move ${moveCount} session${moveCount === 1 ? '' : 's'}`);
    if (skipActions > 0) parts.push(`skip ${skipActions}`);

    return {
      actions,
      summary: parts.length > 0 ? `${parts.join(' and ')} to fit your updated schedule.` : 'No changes needed.',
      recommendCoach,
      coachReason,
      coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, affected),
      affectedCount: affected.length,
    };
  }

  // ── CASE 2: TIME-CAPPING ONE OR MORE DAYS ─────────────────────────────────
  if (changeKind === 'cap' && maxDurationMinutes != null && maxDurationMinutes > 0) {
    const affected = simEntries
      .filter(
        (e) =>
          changedSet.has(e.date) &&
          e.type === 'workout' &&
          e.tier !== 'rest' &&
          e.status === 'planned' &&
          (e.durationMin ?? 0) > maxDurationMinutes,
      )
      .sort((a, b) => b.priority - a.priority);

    if (affected.length === 0) {
      return {
        actions: [],
        summary: `Existing sessions already fit within ${maxDurationMinutes} min.`,
        recommendCoach: false,
        coachReason: null,
        coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, []),
        affectedCount: 0,
      };
    }

    for (const workout of affected) {
      const origDur = workout.durationMin ?? maxDurationMinutes;
      const ratio = maxDurationMinutes / origDur;
      const isKey = workout.tier === 'hard' || workout.tier === 'long';

      // For key sessions cut by >25%, try swapping with a shorter unpinned
      // same-sport workout in the same week, or moving to an uncapped open day.
      if (isKey && ratio < 0.75) {
        const weekMon = mondayOfWeek(workout.date);
        const weekSun = shiftDateKey(weekMon, 6);

        const swapPartner = simEntries.find((cand) => {
          if (cand.id === workout.id || cand.date === workout.date) return false;
          if (cand.date < todayKey || cand.date < weekMon || cand.date > weekSun) return false;
          if (cand.type !== 'workout' || cand.status !== 'planned' || cand.pinned) return false;
          if ((cand.sport ?? 'cycling') !== (workout.sport ?? 'cycling')) return false;
          if (cand.tier !== 'easy') return false;
          if ((cand.durationMin ?? 0) > maxDurationMinutes) return false;

          const candAvail = resolveDateAvailability(cand.date, weeklyAvailability, dateOverrides);
          if (candAvail.status === 'blocked') return false;
          if (candAvail.maxDurationMinutes != null && origDur > candAvail.maxDurationMinutes) return false;

          // Ensure moving the key workout onto cand.date doesn't create back-to-back hard days.
          if (workout.tier === 'hard') {
            const withoutBoth = simEntries.filter((e) => e.id !== workout.id && e.id !== cand.id);
            if (
              hasHardOrRace(withoutBoth, shiftDateKey(cand.date, -1)) ||
              hasHardOrRace(withoutBoth, shiftDateKey(cand.date, 1))
            ) {
              return false;
            }
          }
          return true;
        });

        if (swapPartner) {
          actions.push({
            kind: 'swap',
            entryAId: workout.id,
            entryATitle: workout.title,
            dateA: workout.date,
            entryBId: swapPartner.id,
            entryBTitle: swapPartner.title,
            dateB: swapPartner.date,
            reason: `${swapPartner.title} fits your ${maxDurationMinutes}m cap while keeping ${workout.title} full-length`,
          });
          simEntries = simEntries.map((e) => {
            if (e.id === workout.id) return { ...e, date: swapPartner.date };
            if (e.id === swapPartner.id) return { ...e, date: workout.date };
            return e;
          });
          continue;
        }

        const openTarget = findBestTargetDay(
          workout,
          simEntries,
          weeklyAvailability,
          dateOverrides,
          prefs,
          todayKey,
          { allowDisplacement: false, knownRange },
        );
        if (openTarget) {
          actions.push({
            kind: 'move',
            entryId: workout.id,
            entryTitle: workout.title,
            sport: workout.sport,
            fromDate: workout.date,
            toDate: openTarget.date,
            restEntryId: openTarget.restEntryId,
            reason: `moved to ${formatShortDate(openTarget.date)} so it fits full-length`,
          });
          simEntries = simulateMove(simEntries, workout.id, workout.date, openTarget.date, openTarget.restEntryId);
          continue;
        }

        // Fall through to shortening if nowhere else fits, and recommend Coach.
        recommendCoach = true;
        coachReason = `Shortening a key session to ${maxDurationMinutes}m — your coach can redesign the intervals to fit.`;
      }

      const scaledLoad = workout.load != null ? Math.max(5, Math.round(workout.load * ratio)) : null;
      actions.push({
        kind: 'shorten',
        entryId: workout.id,
        entryTitle: workout.title,
        date: workout.date,
        fromDurationMin: origDur,
        toDurationMin: maxDurationMinutes,
        fromLoad: workout.load,
        toLoad: scaledLoad,
        reason: `trimmed from ${origDur}m to fit your ${maxDurationMinutes}m window`,
      });
    }

    return {
      actions,
      summary: `Adjust ${actions.length} session${actions.length === 1 ? '' : 's'} for your ${maxDurationMinutes}m cap.`,
      recommendCoach,
      coachReason,
      coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, affected),
      affectedCount: affected.length,
    };
  }

  // ── CASE 3: FREEING UP A NORMALLY-BLOCKED DAY ─────────────────────────────
  if (changeKind === 'free') {
    for (const freedDate of uniqueDates) {
      const avail = resolveDateAvailability(freedDate, weeklyAvailability, dateOverrides);
      if (avail.status === 'blocked') continue;

      const onFreed = entriesOn(simEntries, freedDate);
      if (onFreed.some((e) => e.type === 'race' || (e.type === 'workout' && e.tier !== 'rest'))) {
        continue;
      }
      const restOnFreed = onFreed.find((e) => e.type === 'rest' || e.tier === 'rest') || null;
      // A pinned rest day is one the athlete chose; leave it alone.
      if (restOnFreed?.pinned) continue;

      const weekMon = mondayOfWeek(freedDate);
      const weekSun = shiftDateKey(weekMon, 6);

      // Look for an unpinned planned hard workout in the same week that is
      // currently back-to-back with another hard day or race, where moving it
      // onto `freedDate` resolves the clash cleanly.
      const weekPlanned = simEntries.filter(
        (e) =>
          e.date >= todayKey &&
          e.date >= weekMon &&
          e.date <= weekSun &&
          e.date !== freedDate &&
          e.type === 'workout' &&
          e.tier !== 'rest' &&
          e.status === 'planned' &&
          !e.pinned,
      );

      const crampedHard = weekPlanned.find((w) => {
        if (w.tier !== 'hard') return false;
        if (avail.maxDurationMinutes != null && (w.durationMin ?? 0) > avail.maxDurationMinutes) return false;
        const withoutW = simEntries.filter((e) => e.id !== w.id);
        const currentlyClashing =
          hasHardOrRace(withoutW, shiftDateKey(w.date, -1)) ||
          hasHardOrRace(withoutW, shiftDateKey(w.date, 1));
        if (!currentlyClashing) return false;
        const freedClashing =
          hasHardOrRace(withoutW, shiftDateKey(freedDate, -1)) ||
          hasHardOrRace(withoutW, shiftDateKey(freedDate, 1));
        return !freedClashing;
      });

      if (crampedHard) {
        actions.push({
          kind: 'move',
          entryId: crampedHard.id,
          entryTitle: crampedHard.title,
          sport: crampedHard.sport,
          fromDate: crampedHard.date,
          toDate: freedDate,
          restEntryId: restOnFreed?.id ?? null,
          reason: 'uses newly freed day to eliminate back-to-back hard days',
        });
        simEntries = simulateMove(simEntries, crampedHard.id, crampedHard.date, freedDate, restOnFreed?.id);
        continue;
      }

      // Secondary check: a workout sitting on a day that exceeds its time cap
      // that would fit uncapped on the newly freed day.
      const overCapped = weekPlanned.find((w) => {
        const curAvail = resolveDateAvailability(w.date, weeklyAvailability, dateOverrides);
        if (curAvail.maxDurationMinutes == null || w.durationMin == null) return false;
        if (w.durationMin <= curAvail.maxDurationMinutes) return false;
        if (avail.maxDurationMinutes != null && w.durationMin > avail.maxDurationMinutes) return false;
        return true;
      });

      if (overCapped) {
        actions.push({
          kind: 'move',
          entryId: overCapped.id,
          entryTitle: overCapped.title,
          sport: overCapped.sport,
          fromDate: overCapped.date,
          toDate: freedDate,
          restEntryId: restOnFreed?.id ?? null,
          reason: 'moves out of a time-capped day onto your newly open day',
        });
        simEntries = simulateMove(simEntries, overCapped.id, overCapped.date, freedDate, restOnFreed?.id);
      }
    }

    return {
      actions,
      summary: actions.length > 0
        ? `Found ${actions.length} spacing improvement using your newly open day.`
        : `${uniqueDates.length === 1 ? formatShortDate(uniqueDates[0]) : 'Those days'} will be open — your week is already well-spaced.`,
      recommendCoach: false,
      coachReason: null,
      coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, []),
      affectedCount: actions.length,
    };
  }

  // ── CASE 4: RESET TO WEEKLY DEFAULT ───────────────────────────────────────
  // If resetting turns a freed-up day back into a weekly-blocked day, treat
  // those now-blocked dates like a block.
  const nowBlockedDates = uniqueDates.filter(
    (d) => resolveDateAvailability(d, weeklyAvailability, dateOverrides).status === 'blocked',
  );
  if (nowBlockedDates.length > 0) {
    return computeAvailabilityRebalance({
      ...options,
      changedDates: nowBlockedDates,
      changeKind: 'block',
      reason: 'Weekly schedule',
    });
  }

  return {
    actions: [],
    summary: 'Restored weekly default availability.',
    recommendCoach: false,
    coachReason: null,
    coachPrompt: buildCoachPrompt(uniqueDates, changeKind, reason, maxDurationMinutes, []),
    affectedCount: 0,
  };
}

/**
 * Scan all upcoming workouts in the loaded calendar window and compute moves
 * for any workout sitting on a blocked date (used after changing weekly
 * defaults in AvailabilitySettings).
 */
export function computeWeeklyChangeRebalance(options: {
  entries: RebalanceInputEntry[];
  weeklyAvailability: DayAvailability[];
  dateOverrides: Map<string, DateOverride> | Record<string, DateOverride> | DateOverride[];
  preferences?: RebalancePreferences | null;
  todayKey: string;
  knownRange?: KnownRange;
}): RebalancePlan {
  const blockedDatesWithWorkouts = Array.from(
    new Set(
      options.entries
        .map(normalizeEntry)
        .filter((e): e is NormalizedEntry => e !== null)
        .filter(
          (e) =>
            e.date >= options.todayKey &&
            e.type === 'workout' &&
            e.tier !== 'rest' &&
            e.status === 'planned' &&
            resolveDateAvailability(e.date, options.weeklyAvailability, options.dateOverrides).status === 'blocked',
        )
        .map((e) => e.date),
    ),
  ).sort();

  if (blockedDatesWithWorkouts.length === 0) {
    return {
      actions: [],
      summary: 'All upcoming sessions already fit your updated weekly schedule.',
      recommendCoach: false,
      coachReason: null,
      coachPrompt: 'I updated my weekly training availability. Can you review my upcoming weeks?',
      affectedCount: 0,
    };
  }

  return computeAvailabilityRebalance({
    entries: options.entries,
    changedDates: blockedDatesWithWorkouts,
    changeKind: 'block',
    reason: 'Weekly schedule update',
    weeklyAvailability: options.weeklyAvailability,
    dateOverrides: options.dateOverrides,
    preferences: options.preferences,
    todayKey: options.todayKey,
    knownRange: options.knownRange,
  });
}

/**
 * Execute a computed RebalancePlan against `calendar_entries` and return a
 * single reversible `undo()` closure.
 */
export async function executeRebalancePlan(
  userId: string,
  plan: RebalancePlan,
): Promise<{
  success: boolean;
  applied: number;
  failed: number;
  undo: () => Promise<void>;
}> {
  const undoStack: Array<() => Promise<unknown>> = [];
  let applied = 0;
  let failed = 0;

  for (const action of plan.actions) {
    if (action.kind === 'move') {
      if (action.restEntryId) {
        // The session and the rest entry trade places: one write pair, nothing
        // deleted, and swapping again undoes it. This used to delete the rest
        // entry first, unchecked, with no undo, so undo (or a failed move)
        // lost the rest day for good.
        const restEntryId = action.restEntryId;
        const res = await swapEntries(userId, action.entryId, restEntryId);
        if (res.success) {
          applied++;
          undoStack.push(() => swapEntries(userId, action.entryId, restEntryId));
        } else {
          failed++;
        }
        continue;
      }
      const res = await moveEntry(userId, action.entryId, action.toDate);
      if (res.success) {
        applied++;
        undoStack.push(() => moveEntry(userId, action.entryId, action.fromDate));
      } else {
        failed++;
      }
    } else if (action.kind === 'swap') {
      const res = await swapEntries(userId, action.entryAId, action.entryBId);
      if (res.success) {
        applied++;
        undoStack.push(() => swapEntries(userId, action.entryAId, action.entryBId));
      } else {
        failed++;
      }
    } else if (action.kind === 'shorten') {
      const patch: Record<string, unknown> = { target_duration_min: action.toDurationMin };
      if (action.toLoad != null) patch.target_load = action.toLoad;
      const res = await updateEntry(userId, action.entryId, patch);
      if (res.success) {
        applied++;
        const restore: Record<string, unknown> = { target_duration_min: action.fromDurationMin };
        if (action.fromLoad != null) restore.target_load = action.fromLoad;
        undoStack.push(() => updateEntry(userId, action.entryId, restore));
      } else {
        failed++;
      }
    } else if (action.kind === 'skip') {
      const res = await setEntryStatus(userId, action.entryId, 'skipped', {
        skippedReason: action.skippedReason,
      });
      if (res.success) {
        applied++;
        undoStack.push(() => setEntryStatus(userId, action.entryId, 'planned'));
      } else {
        failed++;
      }
    }
  }

  return {
    success: failed === 0,
    applied,
    failed,
    undo: async () => {
      for (const fn of [...undoStack].reverse()) {
        await fn();
      }
    },
  };
}
