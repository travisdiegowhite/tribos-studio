/**
 * routeLimitGate — measures each AI candidate and decides, with
 * routeLimits.ts, whether it meets the rider's limits before it is shown
 * (Phase 3 item 4).
 *
 * Per candidate (in parallel, at most `MAX_GATED`): the ways along it — its
 * own BRouter tags when it has them, else the shared corridor fetch the
 * comfort check uses (roadAttributes.fetchCorridorWays, cached) — then the
 * comfort validator at the rider's level and, when a gravel limit is set,
 * the gravel share from the same ways. Rider road corrections apply through
 * the same hooks as everywhere else.
 *
 * A check that can't finish within `timeoutMs` counts as "couldn't check
 * comfort", which fails: missing data is never a pass. Nothing here calls
 * Claude.
 */
import type { Coordinate } from '../types/geo';
import type { TaggedWay } from './wayTags';
import type { ComfortExtras } from './comfortClass';
import type { SurfaceInference } from './surfaceInference';
import { validateComfortRoute, type ComfortValidation } from './comfortValidator';
import {
  analyzeRouteSurface,
  fetchCorridorWays as defaultFetchCorridorWays,
  type CorridorWays,
} from './roadAttributes';
import { checkRouteLimits, rankByLimits, type LimitResult, type RouteLimits, type UnitOptions } from './routeLimits';

export const MAX_GATED = 4;
export const GATE_TIMEOUT_MS = 20_000;

export interface GateCandidate<T = unknown> {
  coordinates: ReadonlyArray<Coordinate>;
  distance_km: number;
  elevation_gain_m: number | null;
  duration_min?: number | null;
  /** Already measured by the builder (0–100). */
  gravelPct?: number | null;
  taggedWays?: ReadonlyArray<TaggedWay> | null;
  isFallback?: boolean;
  /** Already validated at the rider's level (the comfort ladder's own check). */
  knownComfort?: ComfortValidation | null;
  /** The caller's own object, handed back untouched. */
  source: T;
}

export interface GatedCandidate<T = unknown> {
  candidate: GateCandidate<T>;
  limits: LimitResult;
  comfort: ComfortValidation | null;
  gravelPct: number | null;
}

export interface GateDeps {
  fetchCorridorWays?: (coords: ReadonlyArray<Coordinate>, opts: { taggedWays?: ReadonlyArray<TaggedWay> }) => Promise<CorridorWays | null>;
  extrasForWay?: (way: TaggedWay) => ComfortExtras | null | undefined;
  surfaceForWay?: (way: TaggedWay) => SurfaceInference | null | undefined;
  timeoutMs?: number;
  units?: UnitOptions;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

async function measure<T>(c: GateCandidate<T>, limits: RouteLimits, deps: GateDeps) {
  const needComfort = limits.comfortLevel != null && !(c.knownComfort && c.knownComfort.level === limits.comfortLevel);
  const needGravel = limits.minGravelPct != null && c.gravelPct == null;
  const known = c.knownComfort && c.knownComfort.level === limits.comfortLevel ? c.knownComfort : null;
  if (c.isFallback || (!needComfort && !needGravel) || c.coordinates.length < 2) {
    return { comfort: c.isFallback ? null : known, gravelPct: c.gravelPct ?? null };
  }
  const fetchWays = deps.fetchCorridorWays ?? defaultFetchCorridorWays;
  const corridor = await fetchWays(c.coordinates, { taggedWays: c.taggedWays ?? undefined });
  if (!corridor || corridor.ways.length === 0) return { comfort: known, gravelPct: c.gravelPct ?? null };
  const comfort = !needComfort
    ? known
    : validateComfortRoute(c.coordinates, corridor.ways, {
        level: limits.comfortLevel!,
        extrasForWay: deps.extrasForWay,
      });
  let gravelPct = c.gravelPct ?? null;
  if (needGravel) {
    const surface = analyzeRouteSurface(c.coordinates, corridor, deps.surfaceForWay ?? null);
    gravelPct = surface ? surface.summary.gravelPct : null;
  }
  return { comfort, gravelPct };
}

/** Measure and check every candidate; ranked, passing first. */
export async function gateCandidates<T>(
  candidates: ReadonlyArray<GateCandidate<T>>,
  limits: RouteLimits,
  deps: GateDeps = {},
): Promise<Array<GatedCandidate<T>>> {
  const timeoutMs = deps.timeoutMs ?? GATE_TIMEOUT_MS;
  const list = candidates.slice(0, MAX_GATED);
  const measured = await Promise.all(
    list.map(async (c) => {
      const m = (await withTimeout(measure(c, limits, deps), timeoutMs)) ?? { comfort: null, gravelPct: c.gravelPct ?? null };
      const limitResult = checkRouteLimits(
        {
          distance_km: c.distance_km,
          elevation_gain_m: c.elevation_gain_m,
          duration_min: c.duration_min ?? null,
          gravelPct: m.gravelPct,
          comfort: m.comfort,
          isFallback: c.isFallback,
        },
        limits,
        deps.units,
      );
      return { candidate: c, limits: limitResult, comfort: m.comfort, gravelPct: m.gravelPct };
    }),
  );
  return rankByLimits(measured);
}
