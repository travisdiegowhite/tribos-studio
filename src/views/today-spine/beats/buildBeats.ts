/**
 * buildBeats — the whole mobile beats state matrix, as one pure function.
 *
 * Components render the returned view-model and derive nothing, so every rule
 * in docs/today-mobile-beats-spec.md §5 is exercised by buildBeats.test.ts
 * without mounting React or touching Supabase.
 *
 * Everything comes from the page's single SpineData. Copy comes from copy.ts;
 * effort words and workout phrasings come from the shared vocabulary
 * (src/utils/todayVocabulary.ts) so the beats can't drift from the rest of
 * Today.
 */

import { resolveSession } from '../../../lib/training/session';
import { formPhrase, workoutTypeCopy } from '../../../utils/todayVocabulary';
import { buildWorkoutRouteHref } from '../../../utils/workoutRouteHref';
import { formBandForScore } from '../../../utils/formBands';
import { formatDistanceKm, formatDurationMin, formatElevationM, type UnitsPreference } from '../units';
import {
  pickOpener,
  renderAlsoToday,
  renderBeat1,
  renderBeat3,
  renderBeat4Prompt,
  restOfDayClause,
  BEAT4_CTA,
  sportWords,
  type CopySport,
} from './copy';
import type { LastRide, SpineData } from '../types';
import type {
  Beat1State,
  Beat1VM,
  Beat3DayType,
  Beat3VM,
  Beat4VM,
  BeatsVM,
  EffortTier,
  Feel,
  RhythmDay,
  SessionShape,
} from './types';

// ── classification ──────────────────────────────────────────────────────────

/**
 * The same RSS cuts labelActivity uses (getTodaySpine.ts) — the tier a ride
 * gets here and the tag it gets on the spine can never disagree.
 */
export function effortTier(rss: number): EffortTier | null {
  if (!Number.isFinite(rss) || rss <= 0) return null;
  if (rss < 45) return 'easy';
  if (rss < 70) return 'steady';
  if (rss < 88) return 'brisk';
  return 'hard';
}

/**
 * A day genuinely off the bike. Deliberately NOT getTodaySpine's REST_TYPES,
 * which also matches 'recovery' — for load purposes a recovery ride scores
 * zero, but for the rider it is still a ride, and Beat 3 must not tell someone
 * with a recovery spin on the calendar that there's nothing to do today.
 */
const PURE_REST = /rest|off/i;

const HARD_TYPES = new Set(['threshold', 'sweet_spot', 'vo2max', 'anaerobic', 'race']);
const EASY_TYPES = new Set(['recovery']);

/** Silhouette bar height by workout type, 0..1. */
const TYPE_INTENSITY: Record<string, number> = {
  rest: 0,
  recovery: 0.25,
  endurance: 0.42,
  tempo: 0.6,
  sweet_spot: 0.72,
  threshold: 0.82,
  race: 0.9,
  vo2max: 0.92,
  anaerobic: 1,
};

/**
 * One rung down, and one only (spec §5.3). Types absent from the map are
 * already at the bottom and stay put.
 */
const DOWNGRADE: Record<string, string> = {
  race: 'endurance',
  anaerobic: 'endurance',
  vo2max: 'endurance',
  threshold: 'endurance',
  sweet_spot: 'endurance',
  tempo: 'endurance',
  endurance: 'recovery',
};

function normalizeType(type: string | null | undefined): string {
  return (type ?? '').toLowerCase().trim();
}

// ── Beat 1 ──────────────────────────────────────────────────────────────────

function beat1State(last: LastRide | null): Beat1State {
  // hasHistory deliberately does not gate this beat. It gates claims about
  // form; recapping a ride that happened makes no such claim, so a rider with
  // one ride to their name still gets it acknowledged.
  if (!last) return 'no-history';
  if (last.daysAgo === 0) return 'ridden-today';
  if (last.daysAgo <= 6) return 'recent';
  if (last.daysAgo <= 20) return 'gap';
  return 'long-gap';
}

/** One citation, never two: climbing when the ride was climby, else distance. */
function statPhrase(last: LastRide, units: UnitsPreference): string | null {
  if (last.distanceKm == null || last.distanceKm <= 0) return null;
  const elevation = last.elevationM ?? 0;
  if (elevation > 0 && elevation / last.distanceKm >= 12) {
    return `${formatElevationM(elevation, units)} of climbing`;
  }
  return formatDistanceKm(last.distanceKm, units);
}

function buildRhythm(data: SpineData): RhythmDay[] {
  const start = Math.max(0, data.todayIndex - 6);
  return data.days.slice(start, data.todayIndex + 1).map((d) => ({
    date: d.date,
    tier: effortTier(d.rss),
    isToday: d.index === data.todayIndex,
  }));
}

/** One adjective for the "also" line: "a 30-min easy run", "a 45-min tempo ride". */
function shortSessionWord(type: string): string {
  if (type === 'recovery' || type === 'endurance' || type === '') return 'easy';
  return workoutTypeCopy(type).label.toLowerCase();
}

/** The athlete's default sport for words, when an activity or session doesn't say. */
function primaryOf(data: SpineData): CopySport {
  return data.primarySport ?? 'cycling';
}

function buildBeat1(data: SpineData, units: UnitsPreference): Beat1VM {
  const last = data.lastRide;
  const state = beat1State(last);
  const tier = last ? effortTier(last.rss) : null;
  const duration = last && last.durationMin > 0 ? formatDurationMin(last.durationMin) : null;
  // An activity of another kind (a swim, a hike) recaps as a "session".
  const sport: CopySport = last ? (last.sport === undefined ? primaryOf(data) : last.sport) : primaryOf(data);

  return {
    state,
    noun: sportWords(sport).noun,
    line: renderBeat1({
      state,
      opener: last && tier ? pickOpener(tier, last.date, sport) : '',
      duration,
      stat: last ? statPhrase(last, units) : null,
      daysAgo: last?.daysAgo ?? 0,
      sport,
    }),
    polyline: last?.polyline ?? null,
    tier,
    rhythm: buildRhythm(data),
  };
}

// ── Beat 3 ──────────────────────────────────────────────────────────────────

function beat3DayType(data: SpineData): Beat3DayType {
  const todayNode = data.days[data.todayIndex];
  // Order matters. A ride already recorded today outranks whatever the plan
  // said, so the page can never prescribe a session the rider just finished.
  if (!data.hasHistory) return 'no-history';
  if (todayNode.rss > 0) return 'ridden-today';

  const tw = data.todaysWorkout;
  if (!tw) return 'no-plan';
  const type = normalizeType(tw.type);
  if (PURE_REST.test(type)) return 'rest';
  if (HARD_TYPES.has(type)) return 'planned-hard';
  if (EASY_TYPES.has(type)) return 'planned-easy';
  // Unknown types read as moderate: a wrong guess that says "steady riding"
  // is recoverable, one that says "very hard, punchy efforts" is not.
  return 'planned-moderate';
}

/** One clause of justification — event proximity outranks the load model. */
function whyClause(data: SpineData): string {
  const event = data.event;
  if (event && event.daysToRace > 0 && event.daysToRace <= 14) {
    return `${event.name} is ${event.daysToRace} ${event.daysToRace === 1 ? 'day' : 'days'} out`;
  }
  const fs = data.days[data.todayIndex].fs;
  return `you're ${formPhrase(fs, { recoveryWeek: data.recoveryWeek })}`;
}

function buildBeat3(data: SpineData, feel: Feel | null): Beat3VM {
  const dayType = beat3DayType(data);
  const tw = data.todaysWorkout;
  const plannedType = normalizeType(tw?.type);

  const prescribable =
    dayType === 'planned-easy' || dayType === 'planned-moderate' || dayType === 'planned-hard';

  let session: SessionShape | null = null;
  let downgraded = false;
  if (prescribable && tw) {
    const targetType = feel === 'flat' ? (DOWNGRADE[plannedType] ?? plannedType) : plannedType;
    downgraded = targetType !== plannedType;
    // The session's real steps when the row carries them. A downgrade draws
    // the eased session (same length, endurance type, no old structure), so
    // the silhouette still redraws on the felt-response tap.
    const row = tw.row
      ? downgraded
        ? { ...tw.row, workout_type: targetType, workout_id: null, details: null }
        : tw.row
      : null;
    const resolved = row ? resolveSession(row, { today: data.days[data.todayIndex]?.date ?? '' }) : null;
    session = {
      type: targetType,
      // Duration is unchanged by a downgrade: the trade is intensity for
      // intensity, and shortening the day as well would be a second decision
      // the rider never asked for.
      durationMin: tw.durationMin,
      intensity: TYPE_INTENSITY[targetType] ?? 0.5,
      ...(resolved && resolved.steps.length > 0 ? { steps: resolved.steps, sport: resolved.sport } : {}),
    };
  }

  const band = formBandForScore(data.days[data.todayIndex].fs) as { key?: string } | null;
  const sport: CopySport = tw?.sport ?? primaryOf(data);

  // A two-a-day's other session, mentioned once, only while the lead is
  // still ahead (on a ridden or rest day it would be a second prescription).
  const other = tw?.otherSession;
  const also =
    prescribable && other
      ? renderAlsoToday({
          sport: other.sport,
          durationLabel: other.durationMin > 0 ? `${Math.round(other.durationMin)}-min` : null,
          plain: shortSessionWord(normalizeType(other.type)),
        })
      : null;

  return {
    dayType,
    also,
    line: renderBeat3({
      dayType,
      feel,
      plainName: workoutTypeCopy(session ? session.type : 'endurance', sport).phrase,
      plannedPlain: workoutTypeCopy(plannedType, sport).phrase,
      easierPlain: workoutTypeCopy(DOWNGRADE[plannedType] ?? plannedType, sport).phrase,
      why: whyClause(data),
      restOfDay: restOfDayClause(band?.key === 'overreached', sport),
      sport,
    }),
    session,
    downgraded,
  };
}

// ── Beat 4 ──────────────────────────────────────────────────────────────────

const DEFAULT_RIDE_MIN = 60;
const DEFAULT_RUN_MIN = 40;

function buildBeat4(data: SpineData, beat3: Beat3VM): Beat4VM {
  const today = data.days[data.todayIndex];
  const riddenToday = today.rss > 0;
  const nonRouteSession = data.todaysWorkout?.sport === 'other';
  const state = riddenToday || beat3.dayType === 'rest' || nonRouteSession ? 'browse' : 'route';

  if (state === 'browse') {
    return {
      state,
      prompt: renderBeat4Prompt('browse', false, primaryOf(data)),
      ctaLabel: BEAT4_CTA.browse,
      href: '/ride/library',
    };
  }

  if (beat3.session) {
    // The shared contract (src/utils/workoutRouteHref.ts), so the builder opens
    // its arrival form pre-filled exactly as it does from the calendar rather
    // than treating the duration as a bare seed.
    //
    // A downgraded day deliberately drops the workout id and name: deep-linking
    // the planner row would pre-fill the very session Beat 3 just talked the
    // rider out of. The goal still travels, so the builder targets what the
    // page actually endorsed.
    return {
      state,
      prompt: renderBeat4Prompt('route', true),
      ctaLabel: BEAT4_CTA.route,
      href: buildWorkoutRouteHref(
        {
          // The entry's own sport travels even when a downgrade drops its
          // workout id — a run must open the builder on Run either way.
          id: beat3.downgraded ? null : data.todaysWorkout?.entryId ?? null,
          sport: data.todaysWorkout?.sport ?? null,
          workout_type: beat3.session.type,
          workout_id: beat3.downgraded ? null : data.todaysWorkout?.workoutId ?? null,
          name: beat3.downgraded ? null : data.todaysWorkout?.name ?? null,
          target_duration: Math.round(beat3.session.durationMin),
          target_distance_km: beat3.downgraded ? null : data.todaysWorkout?.targetDistanceKm ?? null,
        },
        today.date,
      ),
    };
  }

  // Nothing scheduled: offer the builder at the rider's usual length, but do
  // not manufacture a workout for it to target.
  // A runner's usual is a run: their typical run length, and the builder on Run.
  const runner = data.primarySport === 'running';
  const minutes = Math.round(
    (runner ? data.typicalRunMin : data.typicalRideMin) || (runner ? DEFAULT_RUN_MIN : DEFAULT_RIDE_MIN),
  );
  return {
    state,
    prompt: renderBeat4Prompt('route', false),
    ctaLabel: BEAT4_CTA.route,
    href: `/ride/new?duration=${minutes}${runner ? '&sport=running' : ''}`,
  };
}

// ── the object ──────────────────────────────────────────────────────────────

export function buildBeats(
  data: SpineData,
  feel: Feel | null,
  units: UnitsPreference,
): BeatsVM {
  const beat3 = buildBeat3(data, feel);
  return {
    beat1: buildBeat1(data, units),
    beat3,
    beat4: buildBeat4(data, beat3),
  };
}
