/**
 * stagePlanner — split a route into days (docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md
 * Phase 3 item 5, §4 "Multi-day and bikepacking").
 *
 * Modes:
 *   days       N days of equal effort, where effort = km + climbing ÷ 100 m
 *              (decision 2026-11-29: a hilly day is shorter)
 *   distance   a target km per day
 *   climbing   a target metres of climbing per day
 *   time       a target hours per day, from the rider's ETA (`secondsAtKm`)
 *
 * Then `snapBreaks` moves each break to the nearest lodging or camping
 * within a window around it (places come from stagePlaces.ts), and
 * `resupplyNear` lists groceries and water before each stop.
 *
 * Pure. Distances in km along the route; climbing in m.
 */

export type StageMode = 'days' | 'distance' | 'climbing' | 'time';
export type OvernightPreference = 'either' | 'lodging' | 'camping';

export interface StageSettings {
  mode: StageMode;
  /** Days (mode days), km, m or hours per day. */
  value: number;
  overnight: OvernightPreference;
}

export interface ProfilePoint {
  distance_km: number;
  elevation_m: number;
}

export interface StagePlace {
  id: string;
  name: string;
  /** routePOIService category: lodging | camping | groceries | water | … */
  category: string;
  lat: number;
  lon: number;
  /** Distance along the whole route. */
  km: number;
  offRoute_m: number;
  openingHours?: string | null;
  website?: string | null;
}

export interface StageDay {
  index: number;
  start_km: number;
  end_km: number;
  distance_km: number;
  gain_m: number;
  loss_m: number;
}

export interface SnappedBreak {
  /** Where the day ends now. */
  km: number;
  /** Where the split put it before snapping. */
  ideal_km: number;
  /** The place the day ends at, when one was found in the window. */
  place: StagePlace | null;
  /** Overnight options in the window, best first (for "Move end"). */
  options: StagePlace[];
}

export const STAGE_RULES = {
  /** 100 m of climbing counts as 1 km of effort. */
  climbM_perEffortKm: 100,
  maxDays: 30,
  /** A last day shorter than this share of a full day joins the day before. */
  minLastDayShare: 0.25,
  /** Snap window: this share of the day, clamped. */
  windowShare: 0.15,
  windowMinKm: 5,
  windowMaxKm: 25,
  /** No two stops closer than this. */
  minDayKm: 10,
  /** Resupply listed within this share of the day before the stop. */
  resupplyShare: 0.2,
} as const;

export const STAGE_COPY = {
  oneDay: 'This route fits in one day at that setting.',
  noPlace: 'No lodging or camping found nearby.',
  placesFailed: 'Couldn’t look up places here.',
  routeChanged: 'The route changed since this split. Split it again.',
  findPlaces: 'Find places to stay',
  approxNote: 'Climbing and times are estimates.',
} as const;

const OVERNIGHT = new Set(['lodging', 'camping']);
const RESUPPLY = new Set(['groceries', 'water']);

/** Cumulative climbing (m) at each profile point. */
export function cumulativeGain(profile: ReadonlyArray<ProfilePoint>): number[] {
  const out: number[] = [];
  let g = 0;
  for (let i = 0; i < profile.length; i++) {
    if (i > 0) {
      const d = profile[i].elevation_m - profile[i - 1].elevation_m;
      if (d > 0) g += d;
    }
    out.push(g);
  }
  return out;
}

/** km where a non-decreasing series sampled at `kms` first reaches `target`. */
function invert(kms: ReadonlyArray<number>, values: ReadonlyArray<number>, target: number): number {
  if (target <= values[0]) return kms[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] >= target) {
      const span = values[i] - values[i - 1];
      const t = span > 0 ? (target - values[i - 1]) / span : 0;
      return kms[i - 1] + t * (kms[i] - kms[i - 1]);
    }
  }
  return kms[kms.length - 1];
}

/** Value of a series at `km` (linear between samples). */
function valueAt(kms: ReadonlyArray<number>, values: ReadonlyArray<number>, km: number): number {
  if (km <= kms[0]) return values[0];
  for (let i = 1; i < kms.length; i++) {
    if (kms[i] >= km) {
      const span = kms[i] - kms[i - 1];
      const t = span > 0 ? (km - kms[i - 1]) / span : 0;
      return values[i - 1] + t * (values[i] - values[i - 1]);
    }
  }
  return values[values.length - 1];
}

/** A flat two-point profile for a route with no elevation yet. */
export function flatProfile(total_km: number): ProfilePoint[] {
  return [
    { distance_km: 0, elevation_m: 0 },
    { distance_km: total_km, elevation_m: 0 },
  ];
}

export interface PlanOptions extends Pick<StageSettings, 'mode' | 'value'> {
  /** Rider's ride time to reach `km` from the start, seconds (mode time). */
  secondsAtKm?: (km: number) => number;
}

/** Day breaks (km along the route, increasing, excluding start and end). */
export function planBreaks(profile: ReadonlyArray<ProfilePoint>, options: PlanOptions): number[] {
  if (profile.length < 2 || !(options.value > 0)) return [];
  const kms = profile.map((p) => p.distance_km);
  const total_km = kms[kms.length - 1];
  if (!(total_km > 0)) return [];
  const gain = cumulativeGain(profile);

  let series: number[];
  let perDay: number;
  if (options.mode === 'days') {
    const n = Math.min(STAGE_RULES.maxDays, Math.max(1, Math.round(options.value)));
    series = kms.map((k, i) => k + gain[i] / STAGE_RULES.climbM_perEffortKm);
    const totalEffort = series[series.length - 1];
    const out: number[] = [];
    for (let d = 1; d < n; d++) out.push(invert(kms, series, (totalEffort * d) / n));
    return out;
  }
  if (options.mode === 'distance') {
    series = kms;
    perDay = options.value;
  } else if (options.mode === 'climbing') {
    series = gain;
    perDay = options.value;
  } else {
    const at = options.secondsAtKm;
    if (!at) return [];
    series = kms.map((k) => at(k) / 3600);
    perDay = options.value;
  }
  const end = series[series.length - 1];
  const out: number[] = [];
  let next = perDay;
  while (next < end && out.length < STAGE_RULES.maxDays - 1) {
    out.push(invert(kms, series, next));
    next += perDay;
  }
  // A short last day joins the one before.
  if (out.length > 0) {
    const lastStart = valueAt(kms, series, out[out.length - 1]);
    if (end - lastStart < perDay * STAGE_RULES.minLastDayShare) out.pop();
  }
  return out;
}

/** The profile between two km, rebased to start at 0 (interpolated ends). */
export function sliceProfile(profile: ReadonlyArray<ProfilePoint>, from_km: number, to_km: number): ProfilePoint[] {
  if (profile.length < 2 || !(to_km > from_km)) return [];
  const kms = profile.map((p) => p.distance_km);
  const els = profile.map((p) => p.elevation_m);
  const out: ProfilePoint[] = [{ distance_km: 0, elevation_m: valueAt(kms, els, from_km) }];
  for (const p of profile) {
    if (p.distance_km > from_km && p.distance_km < to_km) out.push({ distance_km: p.distance_km - from_km, elevation_m: p.elevation_m });
  }
  out.push({ distance_km: to_km - from_km, elevation_m: valueAt(kms, els, to_km) });
  return out;
}

/** The rider's ETA for a (rebased) profile: total and per-segment cumulative seconds. */
export type DayEta = (
  profile: ProfilePoint[],
) => { totalSeconds: number; segments: Array<{ distanceKm: number; cumulativeSeconds: number }> } | null;

/**
 * Hours-per-day breaks with each day's ETA computed from that day's own
 * start, so fatigue resets overnight (the ETA's fatigue factor builds over
 * the distance it's given).
 */
export function planBreaksByTime(profile: ReadonlyArray<ProfilePoint>, hours: number, eta: DayEta): number[] {
  if (profile.length < 2 || !(hours > 0)) return [];
  const total_km = profile[profile.length - 1].distance_km;
  const target = hours * 3600;
  const out: number[] = [];
  let start = 0;
  while (out.length < STAGE_RULES.maxDays - 1) {
    const rest = sliceProfile(profile, start, total_km);
    const r = rest.length >= 2 ? eta(rest) : null;
    if (!r || !(r.totalSeconds > 0)) break;
    if (r.totalSeconds <= target) {
      // What's left fits in a day; a short one joins the day before.
      if (out.length > 0 && r.totalSeconds < target * STAGE_RULES.minLastDayShare) out.pop();
      break;
    }
    const rest_km = total_km - start;
    let day_km: number;
    if (r.segments.length > 0) {
      day_km = invert(
        [0, ...r.segments.map((x) => x.distanceKm)],
        [0, ...r.segments.map((x) => x.cumulativeSeconds)],
        target,
      );
    } else {
      day_km = rest_km * (target / r.totalSeconds);
    }
    if (!(day_km > 0)) break;
    start += day_km;
    out.push(start);
  }
  return out;
}

/** Days from breaks, with distance and climbing for each. */
export function daysFromBreaks(profile: ReadonlyArray<ProfilePoint>, breaks_km: ReadonlyArray<number>): StageDay[] {
  if (profile.length < 2) return [];
  const kms = profile.map((p) => p.distance_km);
  const total_km = kms[kms.length - 1];
  const gain = cumulativeGain(profile);
  const loss: number[] = [];
  let l = 0;
  for (let i = 0; i < profile.length; i++) {
    if (i > 0) {
      const d = profile[i].elevation_m - profile[i - 1].elevation_m;
      if (d < 0) l -= d;
    }
    loss.push(l);
  }
  const edges = [0, ...breaks_km, total_km];
  const days: StageDay[] = [];
  for (let i = 1; i < edges.length; i++) {
    const a = edges[i - 1];
    const b = edges[i];
    days.push({
      index: i - 1,
      start_km: a,
      end_km: b,
      distance_km: b - a,
      gain_m: valueAt(kms, gain, b) - valueAt(kms, gain, a),
      loss_m: valueAt(kms, loss, b) - valueAt(kms, loss, a),
    });
  }
  return days;
}

function windowFor(dayLength_km: number): number {
  return Math.min(STAGE_RULES.windowMaxKm, Math.max(STAGE_RULES.windowMinKm, dayLength_km * STAGE_RULES.windowShare));
}

/** Distance from the ideal stop, plus the detour off the route there and back. */
function placeScore(p: StagePlace, ideal_km: number): number {
  return Math.abs(p.km - ideal_km) + (2 * p.offRoute_m) / 1000;
}

/** Window (km either side) used around each break; stagePlaces.ts searches it. */
export function breakWindows(breaks_km: ReadonlyArray<number>, total_km: number): number[] {
  const edges = [0, ...breaks_km, total_km];
  return breaks_km.map((b, i) => windowFor(b - edges[i]));
}

/**
 * Move each break to the best overnight place within its window (nearest,
 * close to the route, of the rider's preferred kind). Breaks stay in order
 * and at least `minDayKm` apart; a break with no place keeps its km.
 */
export function snapBreaks(
  breaks_km: ReadonlyArray<number>,
  places: ReadonlyArray<StagePlace>,
  options: { total_km: number; overnight: OvernightPreference },
): SnappedBreak[] {
  const overnight = places.filter(
    (p) => OVERNIGHT.has(p.category) && (options.overnight === 'either' || p.category === options.overnight),
  );
  const windows = breakWindows(breaks_km, options.total_km);
  const out: SnappedBreak[] = [];
  let prev = 0;
  for (let i = 0; i < breaks_km.length; i++) {
    const ideal = breaks_km[i];
    const w = windows[i];
    const nextIdeal = breaks_km[i + 1] ?? options.total_km;
    const lo = Math.max(ideal - w, prev + STAGE_RULES.minDayKm);
    const hi = Math.min(ideal + w, nextIdeal - STAGE_RULES.minDayKm, options.total_km - STAGE_RULES.minDayKm);
    const options_ = overnight
      .filter((p) => p.km >= lo && p.km <= hi)
      .sort((a, b) => placeScore(a, ideal) - placeScore(b, ideal));
    const place = options_[0] ?? null;
    const km = place ? place.km : Math.min(Math.max(ideal, prev + STAGE_RULES.minDayKm), options.total_km);
    out.push({ km, ideal_km: ideal, place, options: options_.slice(0, 6) });
    prev = km;
  }
  return out;
}

/** Groceries and water in the last part of the day and at the stop. */
export function resupplyNear(day: StageDay, places: ReadonlyArray<StagePlace>): StagePlace[] {
  const from = day.end_km - day.distance_km * STAGE_RULES.resupplyShare;
  return places
    .filter((p) => RESUPPLY.has(p.category) && p.km >= from && p.km <= day.end_km + 2)
    .sort((a, b) => a.km - b.km)
    .slice(0, 6);
}

/** Move one break, keeping the order and the minimum day length. */
export function moveBreak(breaks_km: ReadonlyArray<number>, index: number, km: number, total_km: number): number[] {
  const out = [...breaks_km];
  if (index < 0 || index >= out.length) return out;
  const lo = (index > 0 ? out[index - 1] : 0) + STAGE_RULES.minDayKm;
  const hi = (index < out.length - 1 ? out[index + 1] : total_km) - STAGE_RULES.minDayKm;
  if (hi < lo) return out;
  out[index] = Math.min(hi, Math.max(lo, km));
  return out;
}

/** Every fixed string (for the copy test). */
export function allStageCopy(): string[] {
  return Object.values(STAGE_COPY);
}
