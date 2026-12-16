/**
 * Today — Training-Arc Spine: the single data contract.
 *
 * A redesign of the Today page built around a scrubbable fitness timeline (see
 * docs/today-view). Every zone binds to one `SpineData` object produced by
 * `getTodaySpine()` — no zone fetches its own truth (same principle as the
 * routing-first glance's getToday()).
 *
 * Terminology mirrors the app: canonical TFI / AFI / Form Score (FS) / RSS read
 * canonical-first with legacy fallback (tfi ?? ctl, afi ?? atl, form_score ??
 * tsb, rss ?? tss) per CLAUDE.md. The prototype's TSB/CTL/ATL labels are just
 * the on-screen display of FS/TFI/AFI.
 */

import type { SessionRow } from '../../lib/training/session';
import type { RecentRide } from '../today/shared/recentRides';
import type { RideStreams } from '../../utils/rideGeo';

export type { RecentRide };

/**
 * The newest ride that can be drawn, for zone 03's LAST RIDE view. Carries
 * the per-point streams (the only place on SpineData that does) so the
 * colored map can render without a second read; `hasStreamTrack` decides
 * whether that view is the default.
 */
export interface LatestRideMap {
  id: string;
  name: string;
  startDate: string;
  distanceKm: number;
  elevationM: number;
  durationSec: number;
  polyline: string | null;
  streams: RideStreams | null;
  hasStreamTrack: boolean;
  /** The ride's own max HR (sanitised), for HR zone colouring. */
  maxHr: number | null;
  /** 'cycling' | 'running' | 'other'. */
  sport?: 'cycling' | 'running' | 'other';
}

/** Per-day zone/activity chip shown in the node's teal header. */
export interface DayActivity {
  /** 'PLAN' | 'REST' | 'Z1'..'Z4' | 'RIDE'. */
  tag: string;
  name: string;
  /** e.g. '2h00 · 86 RSS' or '32 km · ~195W'. */
  meta: string;
  /** Hex for the chip text (varies by zone), per the design tokens. */
  tagColor: string;
}

/**
 * One day on the spine. Indices 0..todayIndex are real/observed; indices past
 * todayIndex are the forward projection (dashed line, planned bars). Future days
 * are never selectable — you can't have a "state" that hasn't happened.
 */
export interface DayNode {
  index: number; // 0-based position in `days`
  date: string; // YYYY-MM-DD
  /** 'TUE 30 JUN' — pre-formatted for the date flag + node header. */
  dateLabel: string;
  isFuture: boolean;
  tfi: number; // Training Fitness Index (displayed as CTL)
  afi: number; // Acute Fatigue Index (displayed as ATL)
  fs: number; // Form Score = TFI − AFI (displayed as TSB)
  rss: number; // daily load (0 on a rest day); planned target on future days
  /**
   * True when the day carries a real session — a completed ride in the past, a
   * plan-row workout in the future. False for rest days AND for the no-plan
   * maintenance fill that only shapes the projection line (never drawn as bars).
   */
  planned: boolean;
  volHours: number; // rolling 7-day ride time, hours
  activity: DayActivity;
}

/** Goal event (A-race etc.) rendered as the coral flag at the right of the arc. */
export interface SpineEvent {
  name: string;
  date: string; // YYYY-MM-DD
  daysToRace: number;
  priority: string | null;
}

/** This-week aggregates for the map overlay chips. */
export interface WeekRollup {
  distanceKm: number;
  distanceMi: number;
  elevationM: number;
  elevationFt: number;
  /** Rides only (the map chip). */
  rideCount: number;
  /** Runs only. */
  runCount?: number;
  /** Every activity in the week. */
  activityCount?: number;
}

/** A sport, as the Spine uses it. 'other' is explicit non-cycling/non-running (strength, yoga, swim); null when unknown. */
export type SpineSport = 'cycling' | 'running' | 'other' | null;

/** The second session on a two-a-day, mentioned in one line beside the lead. */
export interface OtherSession {
  sport: SpineSport;
  name: string;
  type: string;
  durationMin: number;
}

/**
 * Today's prescribed session. Carries `workoutId` so the Beat 4 route link can
 * deep-link the prescribed workout into RouteBuilder2 (which reads `workoutId` /
 * `duration` / `distance` from the query string).
 */
export interface TodaysWorkout {
  name: string;
  type: string;
  durationMin: number;
  targetRss: number;
  /**
   * `planned_workouts.workout_id` — the workout-library key RouteBuilder2
   * resolves, NOT the plan row's own uuid (which resolves to nothing). Null
   * for the arc-generated rows that name only a type and a length; the
   * builder infers a shape from `goal`/`duration` in that case.
   */
  workoutId: string | null;
  /** The session's sport (calendar_entries.sport, inferred for older rows). */
  sport?: SpineSport;
  /** The calendar entry's own id, so the route builder can paint its prescription. */
  entryId?: string | null;
  targetDistanceKm?: number | null;
  /** On a two-a-day, the session that is not the lead. */
  otherSession?: OtherSession | null;
  /** The calendar row behind this session, for drawing its structure. */
  row?: SessionRow | null;
}

/**
 * The most recent ride, for the Beat 1 recap. Duration/distance/geometry come
 * from the single largest ride on that date; `rss` and `tier` are the day's
 * total. On a multi-ride day the tier can therefore read a touch high — see
 * the multi-ride-days question in docs/today-mobile-beats-spec.md §11.
 */
export interface LastRide {
  date: string; // YYYY-MM-DD (local)
  /** 0 = today. */
  daysAgo: number;
  name: string | null;
  durationMin: number;
  rss: number;
  /** Null when the ride carried no usable geometry row (indoor/virtual). */
  distanceKm: number | null;
  elevationM: number | null;
  polyline: string | null;
  /** Rides recorded on `date`. >1 means the recap is the largest of several. */
  rideCountOnDate: number;
  /** Sport of the recapped (largest) activity; null when unknown. */
  sport?: SpineSport;
  /** Runs only: average pace, seconds per km. */
  paceSecPerKm?: number | null;
}

/**
 * Identity of the newest known activity. Beat 2's "ask me after my next ride"
 * deferral fires when this id changes — ids, not timestamps, because a ride
 * that starts at 08:00 and syncs at 10:00 is invisible to a timestamp check
 * made at 09:00.
 */
export interface LatestActivity {
  id: string;
  startDate: string;
}

/** Persona + the recommendation block seed for the coach zone. */
export interface CoachSeed {
  personaId: string;
  personaName: string;
  /** One-line take (deferred; null on the shell / while loading). */
  oneLineTake: string | null;
  /** "Today's call" recommendation title, e.g. today's workout name. */
  recTitle: string;
  /** Recommendation body sentence. */
  recBody: string;
}

// ── The object ──────────────────────────────────────────────────────────────
export interface SpineData {
  /** 43 past days (index 0..42) + 21 projected days (43..63), ascending. */
  days: DayNode[];
  /** Index of "today" in `days` (the scrub upper bound). */
  todayIndex: number;
  event: SpineEvent | null;
  weekRollup: WeekRollup;
  recentRides: RecentRide[];
  /** Newest drawable ride with its streams, for the zone-03 LAST RIDE map. */
  latestRideMap: LatestRideMap | null;
  /**
   * The athlete's real FTP, or null when unset. Distinct from the 200 W the
   * load math substitutes — a placeholder must never colour power zones.
   */
  athleteFtp: number | null;
  coach: CoachSeed;
  /** Header one-liner, e.g. 'Peak lands in 9 days, right on the gran fondo.' */
  summaryLine: string | null;
  /** False when the athlete has too little history to draw a meaningful arc. */
  hasHistory: boolean;
  /** True on a planned rest/recovery week — flips neutral-band copy from
   * "coasting" to "recovery week" (the plan working as intended). */
  recoveryWeek: boolean;

  // ── Beat surfaces (src/views/today-spine/beats) ───────────────────────────
  /** Today's plan row, or null when nothing is scheduled. */
  todaysWorkout: TodaysWorkout | null;
  /** Most recent ride at or before today. Null when there is none in window. */
  lastRide: LastRide | null;
  /** Median ride duration over the last 28 days — the no-plan route pre-fill. */
  typicalRideMin: number | null;
  /** Median run duration over the last 28 days. */
  typicalRunMin?: number | null;
  /** The athlete's primary sport (user_profiles.primary_sport). */
  primarySport?: 'cycling' | 'running';
  /** Latest per-sport fitness (migration 133); null when either is missing. */
  fitnessBySport?: { ride: number; run: number } | null;
  /** Newest known activity, for Beat 2's next-ride deferral. */
  latestActivity: LatestActivity | null;
}
