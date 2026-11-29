/**
 * windPlanner — when to start a route, and which way round to ride a loop,
 * so the wind helps most (docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md Phase 3
 * item 3).
 *
 * The model rides the route through time: each stretch is reached at
 * `start + rideTime × (distance so far ÷ total)`, takes the forecast wind
 * at that moment (interpolated between the 3-hour slots of
 * `/api/weather-forecast?mode=list`) from the nearest forecast point, and
 * counts the wind's head component (`speed × cos(travel − wind-from)`,
 * positive into the wind).
 *
 * The score is the mean head component with the last third of the ride
 * weighted ×1.5: a headwind on the way home, tired, costs more than the same
 * headwind fresh. So "into the wind first, tailwind home" wins even under a
 * steady wind, and a wind that turns during the day picks its window.
 *
 * Only loops are offered the other direction: reversing a point-to-point
 * route changes where it ends.
 *
 * Copy rule: no absolutes. Pure; browser and Node.
 */
import type { Coordinate } from '../types/geo';
import { haversineMeters } from './distanceUnits';

export interface ForecastSlot {
  /** ISO time of the slot. */
  forecastFor: string;
  /** km/h */
  windSpeed: number;
  /** Where the wind comes from, degrees (0 = north). */
  windDegrees: number;
  windGust?: number | null;
  /** 0–100 */
  precipitationChance?: number | null;
}

export interface PointForecast {
  at: Coordinate;
  slots: ForecastSlot[];
  /** The place's offset from UTC in minutes (OpenWeather city.timezone / 60). */
  tzOffsetMinutes: number;
}

export interface WindSample {
  speed_kmh: number;
  degrees: number;
  gust_kmh: number | null;
  rainPct: number | null;
}

export interface RideWind {
  /** Distance-weighted mean head component, km/h (negative = tailwind). */
  avgHead_kmh: number;
  /** The same over the last third of the ride. */
  homeHead_kmh: number;
  /** Distance with more than 5 km/h of head / tail component, km. */
  headKm: number;
  tailKm: number;
  maxGust_kmh: number | null;
  /** Rain chance at the start, 0–100, when the forecast has it. */
  startRainPct: number | null;
  /** Lower is better. */
  score: number;
}

export type RideDirection = 'as_drawn' | 'reversed';

export interface WindOption {
  start_ms: number;
  /** Local date at the start point, YYYY-MM-DD. */
  dayKey: string;
  /** "Sat 7:00" in the start point's local time. */
  label: string;
  direction: RideDirection;
  wind: RideWind;
  rainLikely: boolean;
}

export interface WindPlan {
  best: WindOption;
  /** The best option on each day, earliest day first. */
  bestPerDay: WindOption[];
  /** The plan as it stands (planned start or now, as drawn); null outside the forecast. */
  current: WindOption | null;
  /** How much better `best` scores than `current`, km/h; null without a current plan. */
  gain_kmh: number | null;
}

export const WIND_PLANNER = {
  /** Head or tail component that counts as "riding into / with the wind", km/h. */
  significantKmh: 5,
  /** Weight on the last third of the ride. */
  homeWeight: 1.5,
  /** Below this gain the current plan is reported as good enough, km/h… */
  minGainKmh: 2,
  /** …unless the last third improves by at least this much (km/h). */
  minHomeGainKmh: 5,
  /** Starts with at least this rain chance rank after dry ones. */
  rainLikelyPct: 60,
  /** Routes longer than this also take the forecast at their farthest point. */
  farPointMinKm: 40,
  /** How far before the first slot / after the last a slot still answers. */
  beforeFirstMs: 3 * 3600_000,
  afterLastMs: 90 * 60_000,
  /** At most this many segments are scored per candidate (long routes are thinned). */
  maxSegments: 400,
} as const;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RAD = Math.PI / 180;

function slotMs(s: ForecastSlot): number {
  return Date.parse(s.forecastFor);
}

/** Wind at `t_ms`, interpolated between the surrounding slots; null outside the forecast. */
export function windAt(slots: ReadonlyArray<ForecastSlot>, t_ms: number): WindSample | null {
  if (!slots || slots.length === 0 || !Number.isFinite(t_ms)) return null;
  const first = slotMs(slots[0]);
  const last = slotMs(slots[slots.length - 1]);
  if (t_ms < first - WIND_PLANNER.beforeFirstMs || t_ms > last + WIND_PLANNER.afterLastMs) return null;
  const sample = (s: ForecastSlot): WindSample => ({
    speed_kmh: s.windSpeed,
    degrees: s.windDegrees,
    gust_kmh: s.windGust ?? null,
    rainPct: s.precipitationChance ?? null,
  });
  if (t_ms <= first) return sample(slots[0]);
  if (t_ms >= last) return sample(slots[slots.length - 1]);
  let i = 0;
  while (i < slots.length - 2 && slotMs(slots[i + 1]) <= t_ms) i++;
  const a = slots[i];
  const b = slots[i + 1];
  const span = slotMs(b) - slotMs(a);
  const f = span > 0 ? (t_ms - slotMs(a)) / span : 0;
  // Direction through unit vectors, so 350° → 10° passes through north.
  const x = (1 - f) * Math.sin(a.windDegrees * RAD) + f * Math.sin(b.windDegrees * RAD);
  const y = (1 - f) * Math.cos(a.windDegrees * RAD) + f * Math.cos(b.windDegrees * RAD);
  const degrees = (Math.atan2(x, y) / RAD + 360) % 360;
  const gA = a.windGust ?? null;
  const gB = b.windGust ?? null;
  const rA = a.precipitationChance ?? null;
  const rB = b.precipitationChance ?? null;
  return {
    speed_kmh: (1 - f) * a.windSpeed + f * b.windSpeed,
    degrees,
    gust_kmh: gA != null && gB != null ? (1 - f) * gA + f * gB : (gA ?? gB),
    rainPct: rA != null && rB != null ? Math.max(rA, rB) : (rA ?? rB),
  };
}

function bearingDeg(a: Coordinate, b: Coordinate): number {
  const φ1 = a[1] * RAD;
  const φ2 = b[1] * RAD;
  const Δλ = (b[0] - a[0]) * RAD;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

interface PreparedRoute {
  /** Per segment: length (m), bearing, mid-distance fraction, forecast index. */
  len_m: number[];
  bearing: number[];
  frac: number[];
  fc: number[];
  total_m: number;
}

function thin(coords: ReadonlyArray<Coordinate>, max: number): Coordinate[] {
  if (coords.length - 1 <= max) return [...coords];
  const step = (coords.length - 1) / max;
  const out: Coordinate[] = [];
  for (let i = 0; i <= max; i++) out.push(coords[Math.round(i * step)]);
  return out;
}

function prepare(coords: ReadonlyArray<Coordinate>, forecasts: ReadonlyArray<PointForecast>): PreparedRoute | null {
  if (!coords || coords.length < 2 || forecasts.length === 0) return null;
  const pts = thin(coords, WIND_PLANNER.maxSegments);
  const len_m: number[] = [];
  const bearing: number[] = [];
  const mids: number[] = [];
  const fc: number[] = [];
  let total_m = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const l = haversineMeters(a[1], a[0], b[1], b[0]);
    if (!(l > 0)) continue;
    len_m.push(l);
    bearing.push(bearingDeg(a, b));
    mids.push(total_m + l / 2);
    total_m += l;
    let best = 0;
    let bestD = Infinity;
    forecasts.forEach((f, k) => {
      const d = haversineMeters(b[1], b[0], f.at[1], f.at[0]);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    fc.push(best);
  }
  if (total_m <= 0) return null;
  return { len_m, bearing, frac: mids.map((m) => m / total_m), fc, total_m };
}

function score(route: PreparedRoute, start_ms: number, ride_s: number, forecasts: ReadonlyArray<PointForecast>): RideWind | null {
  const S = WIND_PLANNER.significantKmh;
  let head = 0;
  let homeHead = 0;
  let homeLen = 0;
  let weighted = 0;
  let weights = 0;
  let headKm = 0;
  let tailKm = 0;
  let maxGust: number | null = null;
  let startRain: number | null = null;
  for (let i = 0; i < route.len_m.length; i++) {
    const t = start_ms + ride_s * 1000 * route.frac[i];
    const w = windAt(forecasts[route.fc[i]].slots, t);
    if (!w) return null;
    if (i === 0) startRain = w.rainPct;
    const comp = w.speed_kmh * Math.cos((route.bearing[i] - w.degrees) * RAD);
    const l = route.len_m[i];
    head += comp * l;
    const home = route.frac[i] > 2 / 3;
    if (home) {
      homeHead += comp * l;
      homeLen += l;
    }
    const wt = home ? WIND_PLANNER.homeWeight : 1;
    weighted += comp * l * wt;
    weights += l * wt;
    if (comp > S) headKm += l / 1000;
    else if (comp < -S) tailKm += l / 1000;
    if (w.gust_kmh != null) maxGust = Math.max(maxGust ?? 0, w.gust_kmh);
  }
  return {
    avgHead_kmh: head / route.total_m,
    homeHead_kmh: homeLen > 0 ? homeHead / homeLen : 0,
    headKm,
    tailKm,
    maxGust_kmh: maxGust,
    startRainPct: startRain,
    score: weights > 0 ? weighted / weights : 0,
  };
}

/** Wind along the route for one start time. Null when the ride leaves the forecast. */
export function rideWind(
  coords: ReadonlyArray<Coordinate>,
  start_ms: number,
  ride_s: number,
  forecasts: ReadonlyArray<PointForecast>,
): RideWind | null {
  const route = prepare(coords, forecasts);
  if (!route || !(ride_s > 0)) return null;
  return score(route, start_ms, ride_s, forecasts);
}

function localParts(ms: number, tzOffsetMinutes: number): { dayKey: string; hour: number; label: string } {
  const d = new Date(ms + tzOffsetMinutes * 60_000);
  const hour = d.getUTCHours();
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return {
    dayKey: d.toISOString().slice(0, 10),
    hour,
    label: `${DAYS[d.getUTCDay()]} ${hour}:${mm}`,
  };
}

function rank(o: WindOption): [number, number] {
  return [o.rainLikely ? 1 : 0, o.wind.score];
}

function better(a: WindOption, b: WindOption): boolean {
  const [ra, sa] = rank(a);
  const [rb, sb] = rank(b);
  return ra !== rb ? ra < rb : sa < sb;
}

export interface BestWindowsOptions {
  isLoop: boolean;
  now_ms: number;
  /** The plan as it stands: the planned start, else now. */
  current_ms?: number | null;
  /** Local start hours considered, inclusive. */
  fromHour?: number;
  toHour?: number;
}

/**
 * The best start (and, for a loop, direction) in the forecast. Null when no
 * candidate start fits the ride inside the forecast.
 */
export function bestWindows(
  coords: ReadonlyArray<Coordinate>,
  ride_s: number,
  forecasts: ReadonlyArray<PointForecast>,
  options: BestWindowsOptions,
): WindPlan | null {
  if (!(ride_s > 0) || forecasts.length === 0 || forecasts[0].slots.length === 0) return null;
  const fromHour = options.fromHour ?? 6;
  const toHour = options.toHour ?? 19;
  const tz = forecasts[0].tzOffsetMinutes ?? 0;
  const forward = prepare(coords, forecasts);
  if (!forward) return null;
  const reversedCoords = [...coords].reverse();
  const backward = options.isLoop ? prepare(reversedCoords, forecasts) : null;

  const makeOption = (start_ms: number, direction: RideDirection): WindOption | null => {
    const route = direction === 'reversed' ? backward : forward;
    if (!route) return null;
    const wind = score(route, start_ms, ride_s, forecasts);
    if (!wind) return null;
    const p = localParts(start_ms, tz);
    return {
      start_ms,
      dayKey: p.dayKey,
      label: p.label,
      direction,
      wind,
      rainLikely: (wind.startRainPct ?? 0) >= WIND_PLANNER.rainLikelyPct,
    };
  };

  const lastSlot_ms = Math.max(...forecasts.map((f) => slotMs(f.slots[f.slots.length - 1])));
  const firstHour = Math.ceil(options.now_ms / 3600_000) * 3600_000;
  const options_: WindOption[] = [];
  for (let t = firstHour; t <= lastSlot_ms; t += 3600_000) {
    const { hour } = localParts(t, tz);
    if (hour < fromHour || hour > toHour) continue;
    for (const dir of (options.isLoop ? ['as_drawn', 'reversed'] : ['as_drawn']) as RideDirection[]) {
      const o = makeOption(t, dir);
      if (o) options_.push(o);
    }
  }
  if (options_.length === 0) return null;

  let best = options_[0];
  const perDay = new Map<string, WindOption>();
  for (const o of options_) {
    if (better(o, best)) best = o;
    const d = perDay.get(o.dayKey);
    if (!d || better(o, d)) perDay.set(o.dayKey, o);
  }
  const bestPerDay = [...perDay.values()].sort((a, b) => a.start_ms - b.start_ms).slice(0, 6);
  const current = makeOption(options.current_ms ?? options.now_ms, 'as_drawn');
  return {
    best,
    bestPerDay,
    current,
    gain_kmh: current ? current.wind.score - best.wind.score : null,
  };
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

function kmh(n: number): number {
  return Math.max(1, Math.round(Math.abs(n)));
}

/** "4 km/h headwind" / "3 km/h tailwind" / "little wind" for a mean head component. */
export function windPhrase(head_kmh: number): string {
  if (Math.abs(head_kmh) < 1) return 'little wind';
  return `${kmh(head_kmh)} km/h ${head_kmh > 0 ? 'headwind' : 'tailwind'}`;
}

/** "about 4 km/h headwind on average" / "little wind on average". */
function onAverage(head_kmh: number): string {
  const p = windPhrase(head_kmh);
  return p === 'little wind' ? 'little wind on average' : `about ${p} on average`;
}

export function directionLabel(d: RideDirection): string {
  return d === 'reversed' ? 'Other way round' : 'As drawn';
}

/**
 * One sentence of advice. `currentIsPlanned` says whether `current` is the
 * rider's planned start ("your planned start") or now ("riding now").
 */
/** Whether `best` is worth suggesting over the current plan. */
export function isWorthSuggesting(plan: WindPlan | null): boolean {
  if (!plan) return false;
  if (!plan.current || plan.gain_kmh == null) return true;
  if (plan.gain_kmh >= WIND_PLANNER.minGainKmh) return true;
  return plan.current.wind.homeHead_kmh - plan.best.wind.homeHead_kmh >= WIND_PLANNER.minHomeGainKmh;
}

export function windAdvice(plan: WindPlan | null, currentIsPlanned = false): string | null {
  if (!plan) return null;
  const { best, current, gain_kmh } = plan;
  const against = currentIsPlanned ? 'your planned start' : 'riding now';
  const home =
    best.wind.homeHead_kmh <= -3
      ? ', with the wind mostly behind you for the last third'
      : best.wind.homeHead_kmh >= WIND_PLANNER.significantKmh
        ? ', though the last third is into the wind'
        : '';
  const how = best.direction === 'reversed' ? 'Ride it the other way round' : 'Ride it as drawn';
  const rain = best.rainLikely ? ' Rain is likely then too; every window in the forecast looks wet.' : '';
  const homeGain = current ? current.wind.homeHead_kmh - best.wind.homeHead_kmh : 0;
  if (current && gain_kmh != null && gain_kmh < WIND_PLANNER.minGainKmh) {
    if (homeGain >= WIND_PLANNER.minHomeGainKmh) {
      return `${how}, starting ${best.label}: about the same wind overall, but ${kmh(homeGain)} km/h less headwind over the last third.${rain}`;
    }
    return `Nothing in the forecast beats ${against} by much: ${onAverage(current.wind.avgHead_kmh)}.`;
  }
  if (current && gain_kmh != null) {
    return `${how}, starting ${best.label}: about ${kmh(gain_kmh)} km/h less headwind than ${against}${home}.${rain}`;
  }
  return `${how}, starting ${best.label}: ${onAverage(best.wind.avgHead_kmh)}${home}.${rain}`;
}

/** Fixed strings shown with the plan (for the no-absolutes copy test). */
export const WIND_PLANNER_COPY = {
  find: 'Find the best start and direction',
  finding: 'Checking the forecast…',
  unavailable: 'Wind forecast unavailable right now.',
  tooFar: 'Forecasts reach about five days ahead; this ride doesn’t fit in that window.',
  use: 'Use this',
  perDay: 'Best start each day',
} as const;
