/**
 * routeLimits — the hard limits an AI-generated route must meet before it is
 * shown as meeting the rider's ask (docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md
 * Phase 3 item 4, "AI that obeys hard limits").
 *
 *   distance   within ±10% of the ask (or ride time, in time mode)
 *   climbing   "about N": within the larger of ±25% or ±100 m;
 *              "under N" / "at least N": at most / at least N; "flat": ≤ 5 m/km
 *   gravel     at least 70% of the asked share (asks of 20% or more);
 *              a surface we couldn't measure fails
 *   comfort    the comfort validator passes at the rider's level; no road
 *              data fails (decision 2026-11-29: missing data is never a pass),
 *              and so does a route with more than 20% matched to no mapped
 *              road. Roads whose speed limit isn't mapped stay "flag, don't
 *              block" as in the validator (decision 2026-11-02).
 *
 * The gate (`routeLimitGate.ts`) measures; this module decides and words it.
 * Copy rule: no absolutes. Pure; browser and Node.
 */
import type { ComfortLevel } from './comfortLevels';
import type { ComfortValidation } from './comfortValidator';

export type ClimbMode = 'about' | 'max' | 'min';

export interface RouteLimits {
  /** Asked distance; null in time mode or when not asked. */
  distance_km: number | null;
  /** Asked ride time, minutes (time mode). */
  duration_min: number | null;
  /** ±share for distance and time. */
  tolerance: number;
  climb: { target_m: number; mode: ClimbMode } | null;
  /** Minimum gravel share, 0–100. */
  minGravelPct: number | null;
  /** Null for runs (no comfort check). */
  comfortLevel: ComfortLevel | null;
}

export interface RouteMeasure {
  distance_km: number;
  elevation_gain_m: number | null;
  duration_min?: number | null;
  /** Measured gravel share 0–100; null when not measured. */
  gravelPct: number | null;
  /** Null when the comfort check couldn't run. */
  comfort: ComfortValidation | null;
  /** A mock or fallback route the generator made up; never passes. */
  isFallback?: boolean;
}

export type LimitKind = 'distance' | 'time' | 'climbing' | 'gravel' | 'comfort' | 'source';

export interface LimitCheck {
  kind: LimitKind;
  ok: boolean;
  text: string;
}

export interface LimitResult {
  passes: boolean;
  checks: LimitCheck[];
  /** |actual − asked| ÷ asked for distance (or time); 0 when not asked. */
  distanceError: number;
}

export const ROUTE_LIMIT_RULES = {
  tolerance: 0.1,
  climbAboutShare: 0.25,
  climbAboutMinM: 100,
  flatMPerKm: 5,
  gravelShareOfAsk: 0.7,
  /** Share of the route matched to no mapped road above which comfort can't be checked. */
  maxUnmatchedShare: 0.2,
  gravelMinAskPct: 20,
} as const;

const M_PER_FT = 0.3048;

// ---------------------------------------------------------------------------
// Building limits
// ---------------------------------------------------------------------------

export interface FormLimitInput {
  target_mode?: 'time' | 'distance';
  duration_minutes?: number;
  distance_km?: number;
  elevation_gain_m?: number;
  route_profile?: string;
  surface_mix?: { gravel?: number };
}

const RUN_PROFILES = new Set(['run', 'trail_run']);

/** Limits for a Build-form generation. */
export function limitsFromForm(input: FormLimitInput, comfortLevel: ComfortLevel | null): RouteLimits {
  const timeMode = (input.target_mode ?? 'time') === 'time';
  const gravelAsk = typeof input.surface_mix?.gravel === 'number' ? input.surface_mix.gravel : null;
  const gravelPct = gravelAsk == null ? null : gravelAsk <= 1 ? gravelAsk * 100 : gravelAsk;
  return {
    distance_km: !timeMode && input.distance_km && input.distance_km > 0 ? input.distance_km : null,
    duration_min: timeMode && input.duration_minutes && input.duration_minutes > 0 ? input.duration_minutes : null,
    tolerance: ROUTE_LIMIT_RULES.tolerance,
    climb:
      typeof input.elevation_gain_m === 'number' && input.elevation_gain_m > 0
        ? { target_m: input.elevation_gain_m, mode: 'about' }
        : null,
    minGravelPct: gravelMin(gravelPct),
    comfortLevel: RUN_PROFILES.has(input.route_profile ?? '') ? null : comfortLevel,
  };
}

function gravelMin(targetPct: number | null): number | null {
  if (targetPct == null || !(targetPct >= ROUTE_LIMIT_RULES.gravelMinAskPct)) return null;
  return Math.round(targetPct * ROUTE_LIMIT_RULES.gravelShareOfAsk);
}

/**
 * The climbing a rider asked for in their own words: "about 800 m of
 * climbing", "under 2,000 ft of elevation", "at least 1000m climbing",
 * "flat". Null when they didn't say.
 */
export function parseClimbAsk(text: string, distance_km?: number | null): { target_m: number; mode: ClimbMode } | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/,(?=\d{3})/g, '');
  const m = t.match(
    /(?:(under|below|less than|at most|max(?:imum)?|no more than|over|more than|at least|min(?:imum)?|around|about|roughly|~)\s*)?(\d+(?:\.\d+)?)\s*(k)?\s*(m|meters?|metres?|ft|feet|')\s*(?:of\s+)?(?:climbing|climb|elevation|vert(?:ical)?|gain|ascent)/,
  );
  if (m) {
    const qualifier = m[1] ?? '';
    let n = Number(m[2]) * (m[3] ? 1000 : 1);
    if (m[4] === 'ft' || m[4] === 'feet' || m[4] === "'") n *= M_PER_FT;
    const mode: ClimbMode = /under|below|less|most|max|no more/.test(qualifier)
      ? 'max'
      : /over|more than|least|min/.test(qualifier)
        ? 'min'
        : 'about';
    return { target_m: Math.round(n), mode };
  }
  if (/\b(flat|flattest|no (big )?(hills|climbs)|pancake)\b/.test(t) && distance_km && distance_km > 0) {
    return { target_m: Math.round(distance_km * ROUTE_LIMIT_RULES.flatMPerKm), mode: 'max' };
  }
  return null;
}

export interface ChatPlanFields {
  distance_km?: number | null;
  gravelTargetPct?: number | null;
  climb_m?: number | null;
  climbMode?: ClimbMode | null;
}

/** Limits for a chat ask. The rider's own climbing words win over Claude's reading. */
export function limitsFromChat(
  prompt: string,
  plan: ChatPlanFields,
  comfortLevel: ComfortLevel | null,
): RouteLimits {
  const distance_km = plan.distance_km && plan.distance_km > 0 ? plan.distance_km : null;
  const fromWords = parseClimbAsk(prompt, distance_km);
  const fromPlan =
    plan.climb_m && plan.climb_m > 0
      ? { target_m: Math.round(plan.climb_m), mode: (plan.climbMode ?? 'about') as ClimbMode }
      : null;
  return {
    distance_km,
    duration_min: null,
    tolerance: ROUTE_LIMIT_RULES.tolerance,
    climb: fromWords ?? fromPlan,
    minGravelPct: gravelMin(plan.gravelTargetPct ?? null),
    comfortLevel,
  };
}

// ---------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------

export interface UnitOptions {
  imperial?: boolean;
}

function fmtDistance(km: number, o: UnitOptions): string {
  return o.imperial ? `${(km / 1.609344).toFixed(km < 16 ? 1 : 0)} mi` : `${km.toFixed(km < 10 ? 1 : 0)} km`;
}
function fmtClimb(m: number, o: UnitOptions): string {
  return o.imperial ? `${Math.round(m / M_PER_FT)} ft` : `${Math.round(m)} m`;
}
function fmtTime(min: number): string {
  const h = Math.floor(min / 60);
  const mm = Math.round(min % 60);
  return h > 0 ? `${h}h ${String(mm).padStart(2, '0')}m` : `${mm}m`;
}

const CLIMB_WORD: Record<ClimbMode, string> = { about: 'about', max: 'under', min: 'at least' };

export function climbOk(actual_m: number, climb: { target_m: number; mode: ClimbMode }): boolean {
  if (climb.mode === 'max') return actual_m <= climb.target_m;
  if (climb.mode === 'min') return actual_m >= climb.target_m;
  const slack = Math.max(climb.target_m * ROUTE_LIMIT_RULES.climbAboutShare, ROUTE_LIMIT_RULES.climbAboutMinM);
  return Math.abs(actual_m - climb.target_m) <= slack;
}

/** Whether a route meets every limit, with one line per limit. */
export function checkRouteLimits(measure: RouteMeasure, limits: RouteLimits, units: UnitOptions = {}): LimitResult {
  const checks: LimitCheck[] = [];
  let distanceError = 0;

  if (measure.isFallback) {
    checks.push({ kind: 'source', ok: false, text: 'A stand-in route, not one built for your ask' });
  }

  if (limits.distance_km != null) {
    distanceError = Math.abs(measure.distance_km - limits.distance_km) / limits.distance_km;
    checks.push({
      kind: 'distance',
      ok: distanceError <= limits.tolerance + 1e-9,
      text: `${fmtDistance(measure.distance_km, units)} (asked ${fmtDistance(limits.distance_km, units)})`,
    });
  } else if (limits.duration_min != null) {
    const d = measure.duration_min;
    if (d == null || !(d > 0)) {
      distanceError = 1;
      checks.push({ kind: 'time', ok: false, text: `Ride time unknown (asked ${fmtTime(limits.duration_min)})` });
    } else {
      distanceError = Math.abs(d - limits.duration_min) / limits.duration_min;
      checks.push({
        kind: 'time',
        ok: distanceError <= limits.tolerance + 1e-9,
        text: `${fmtTime(d)} (asked ${fmtTime(limits.duration_min)})`,
      });
    }
  }

  if (limits.climb) {
    const g = measure.elevation_gain_m;
    const asked = `${CLIMB_WORD[limits.climb.mode]} ${fmtClimb(limits.climb.target_m, units)}`;
    checks.push(
      g == null
        ? { kind: 'climbing', ok: false, text: `Climbing unknown (asked ${asked})` }
        : { kind: 'climbing', ok: climbOk(g, limits.climb), text: `${fmtClimb(g, units)} climbing (asked ${asked})` },
    );
  }

  if (limits.minGravelPct != null) {
    const p = measure.gravelPct;
    checks.push(
      p == null
        ? { kind: 'gravel', ok: false, text: `Surface not confirmed (asked at least ${limits.minGravelPct}% gravel)` }
        : {
            kind: 'gravel',
            ok: p >= limits.minGravelPct,
            text: `${Math.round(p)}% gravel (asked at least ${limits.minGravelPct}%)`,
          },
    );
  }

  if (limits.comfortLevel != null) {
    const v = measure.comfort;
    const unmatched_m = v
      ? v.segments.reduce((sum, s) => (s.confidence === 'unmatched' ? sum + s.length_m : sum), 0)
      : 0;
    if (!v) {
      checks.push({ kind: 'comfort', ok: false, text: `Couldn’t check comfort (not enough road data)` });
    } else if (v.total_m > 0 && unmatched_m / v.total_m > ROUTE_LIMIT_RULES.maxUnmatchedShare) {
      checks.push({
        kind: 'comfort',
        ok: false,
        text: `Couldn’t check comfort for ${Math.round((unmatched_m / v.total_m) * 100)}% of the route`,
      });
    } else if (v.passes) {
      checks.push({ kind: 'comfort', ok: true, text: `Within Comfort ${limits.comfortLevel}` });
    } else {
      const n = v.flaggedStretches.length + v.blockedStretches.length;
      checks.push({
        kind: 'comfort',
        ok: false,
        text:
          v.blockedStretches.length > 0
            ? `Uses roads well above Comfort ${limits.comfortLevel}`
            : `${n} ${n === 1 ? 'stretch' : 'stretches'} above Comfort ${limits.comfortLevel}`,
      });
    }
  }

  return { passes: checks.every((c) => c.ok), checks, distanceError };
}

/** Passing routes first, then fewest misses, then closest distance. Stable. */
export function rankByLimits<T extends { limits: LimitResult }>(items: ReadonlyArray<T>): T[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      const pa = a.item.limits.passes ? 0 : 1;
      const pb = b.item.limits.passes ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ma = a.item.limits.checks.filter((c) => !c.ok).length;
      const mb = b.item.limits.checks.filter((c) => !c.ok).length;
      if (ma !== mb) return ma - mb;
      if (a.item.limits.distanceError !== b.item.limits.distanceError) {
        return a.item.limits.distanceError - b.item.limits.distanceError;
      }
      return a.i - b.i;
    })
    .map((x) => x.item);
}

/** "Closest was 71 km (asked 60 km); 2 stretches above Comfort 2." */
export function missSummary(result: LimitResult): string {
  const misses = result.checks.filter((c) => !c.ok).map((c) => c.text);
  if (misses.length === 0) return 'The closest route meets your limits.';
  return `Closest: ${misses.join('; ')}.`;
}

export const ROUTE_LIMITS_COPY = {
  meets: 'Meets your limits',
  doesNotMeet: 'Doesn’t meet your limits',
  noneMet: 'None of the routes met your limits.',
  showClosest: 'Show closest anyway',
  tryComfortLoop: 'Try a comfort loop instead',
  changeLimits: 'Change limits',
  comfortLoopNone: 'A comfort loop didn’t fit these limits either. Try a shorter distance or a higher comfort level.',
  /** The closest route is on the map and missed a limit (2026-12: show, then ask). */
  shownMiss: 'This route doesn’t meet all your limits.',
  keepRoute: 'Keep this route',
} as const;

/** "Fit to Comfort 2": the button that swaps in a non-AI comfort loop. */
export function fitToComfortLabel(level: number): string {
  return `Fit to Comfort ${level}`;
}

/** The question asked after a route that missed the rider's comfort level is shown. */
export function comfortAsk(level: number): string {
  return `Want me to fit it to Comfort ${level}?`;
}
