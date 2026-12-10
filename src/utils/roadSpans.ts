/**
 * roadSpans — the whole road a clicked stretch is on, from turn to turn.
 *
 * The comfort check's stretches split wherever a fact changes (a lane added
 * at a junction, a new speed limit), so on a busy road a click picked out a
 * few hundred metres. The rider thinks in roads: "North 95th Street, from
 * where I turned on to where I turn off". The route's turn cues already say
 * that: each cue starts a leg on the named street, until the next cue.
 * Consecutive legs that share a street name are one road (a "continue", or a
 * county road that jogs and keeps its name).
 *
 * A road is the leg around the click, and its parts are the check's
 * stretches inside it, clipped to it. Every part keeps its own verdict, so
 * the card still agrees with the strip; the road only groups them.
 *
 * Cue distances come from the router that made them (Valhalla, sometimes a
 * map-match of another router's line), so they are rescaled to this route's
 * length and then pinned to the cue's own point on the line. Leg ends within
 * `SNAP_M` of a stretch boundary snap to it, so a road doesn't start with a
 * 10 m sliver of the stretch before the turn.
 *
 * Pure. Browser and Node.
 */
import type { Coordinate } from '../types/geo';
import type { InspectedStretch, RouteInspection } from './roadInspection';

export interface CueLike {
  distance_km: number;
  streetNames?: string[];
  /** [lng, lat] on the route line. */
  coordinate?: readonly [number, number] | null;
}

export interface RoadLeg {
  start_m: number;
  end_m: number;
  /** Street names of the leg, as the cue gave them. Empty when unnamed. */
  names: string[];
}

export interface RoadSpan {
  /** The road's name (the first name the legs share). */
  name: string;
  /** Every name the road goes by along the span (name, ref, alternates). */
  names: string[];
  start_m: number;
  end_m: number;
  length_m: number;
  /** The check's stretches on this road, clipped to it, in route order. */
  parts: InspectedStretch[];
}

/** Leg ends this close to a stretch boundary move onto it. */
export const SNAP_M = 40;
/** Clipped pieces shorter than this at a road's ends are cue noise, not parts. */
export const MIN_PART_M = 15;
/** How far from its rescaled distance a cue's point is looked for on the line. */
const CUE_WINDOW_M = 400;
/** A cue's point must be this close to the line to pin its distance. */
const CUE_ON_LINE_M = 50;

function cleanNames(names: string[] | undefined): string[] {
  const out: string[] = [];
  for (const n of names ?? []) {
    const t = typeof n === 'string' ? n.trim() : '';
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Nearest point of the line to `p` among segments whose start lies in [lo, hi]. */
function nearestInWindow(
  coordinates: ReadonlyArray<Coordinate>,
  offsets_m: ReadonlyArray<number>,
  p: readonly [number, number],
  lo_m: number,
  hi_m: number,
): { distance_m: number; off_m: number } | null {
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  let best: { distance_m: number; off_m: number } | null = null;
  for (let i = 0; i < offsets_m.length; i++) {
    const segStart = offsets_m[i];
    const segEnd = i + 1 < offsets_m.length ? offsets_m[i + 1] : Infinity;
    if (segEnd < lo_m) continue;
    if (segStart > hi_m) break;
    const a = coordinates[i];
    const b = coordinates[i + 1];
    const ax = (a[0] - p[0]) * mPerDegLng;
    const ay = (a[1] - p[1]) * mPerDegLat;
    const dx = (b[0] - a[0]) * mPerDegLng;
    const dy = (b[1] - a[1]) * mPerDegLat;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    const segLen = Math.sqrt(len2);
    if (!best || off < best.off_m) best = { distance_m: segStart + t * segLen, off_m: off };
  }
  return best;
}

/**
 * Each cue's distance along this route, metres, in cue order and never
 * going backwards.
 */
export function cueDistancesOnRoute(
  cues: ReadonlyArray<CueLike>,
  coordinates: ReadonlyArray<Coordinate>,
  offsets_m: ReadonlyArray<number>,
  total_m: number,
): number[] {
  const lastKm = cues.reduce((m, c) => (Number.isFinite(c.distance_km) ? Math.max(m, c.distance_km) : m), 0);
  let scale = lastKm > 0 ? total_m / (lastKm * 1000) : 1;
  if (!(scale > 0.8 && scale < 1.25)) scale = 1;
  const out: number[] = [];
  let prev = 0;
  for (const cue of cues) {
    let d = Math.min(total_m, Math.max(0, (Number.isFinite(cue.distance_km) ? cue.distance_km : 0) * 1000 * scale));
    const p = cue.coordinate;
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && coordinates.length >= 2) {
      const hit = nearestInWindow(coordinates, offsets_m, p, d - CUE_WINDOW_M, d + CUE_WINDOW_M);
      if (hit && hit.off_m <= CUE_ON_LINE_M) d = hit.distance_m;
    }
    d = Math.max(prev, d);
    out.push(d);
    prev = d;
  }
  return out;
}

function sharesName(a: string[], b: string[]): boolean {
  return a.length > 0 && b.some((n) => a.includes(n));
}

/**
 * The route as legs between cues, one per road: consecutive legs that share
 * a street name merge. Empty when there are no cues.
 */
export function roadLegs(
  cues: ReadonlyArray<CueLike> | null | undefined,
  coordinates: ReadonlyArray<Coordinate>,
  inspection: Pick<RouteInspection, 'offsets_m' | 'total_m'>,
): RoadLeg[] {
  if (!cues || cues.length === 0 || inspection.total_m <= 0) return [];
  const starts = cueDistancesOnRoute(cues, coordinates, inspection.offsets_m, inspection.total_m);
  const legs: RoadLeg[] = [];
  for (let i = 0; i < cues.length; i++) {
    const start_m = i === 0 ? 0 : starts[i];
    const end_m = i + 1 < cues.length ? starts[i + 1] : inspection.total_m;
    if (end_m - start_m <= 0) continue;
    const names = cleanNames(cues[i].streetNames);
    const last = legs[legs.length - 1];
    if (last && sharesName(last.names, names)) {
      last.end_m = end_m;
      for (const n of names) if (!last.names.includes(n)) last.names.push(n);
      continue;
    }
    legs.push({ start_m, end_m, names });
  }
  return legs;
}

/** The stretch with its extent cut to [start_m, end_m]. Same facts and verdict. */
export function clipStretch(
  stretch: InspectedStretch,
  start_m: number,
  end_m: number,
  offsets_m: ReadonlyArray<number>,
): InspectedStretch {
  const s = Math.max(stretch.start_m, start_m);
  const e = Math.min(stretch.end_m, end_m);
  if (s === stretch.start_m && e === stretch.end_m) return stretch;
  const segAt = (d: number) => {
    let lo = stretch.startIdx;
    let hi = stretch.endIdx;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (offsets_m[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    ...stretch,
    start_m: s,
    end_m: e,
    length_m: Math.max(0, e - s),
    startIdx: segAt(s),
    endIdx: Math.max(segAt(s), segAt(Math.max(s, e - 1e-6))),
  };
}

function snapToBoundary(d: number, stretches: ReadonlyArray<InspectedStretch>): number {
  let best = d;
  let bestGap = SNAP_M;
  for (const s of stretches) {
    for (const b of [s.start_m, s.end_m]) {
      const gap = Math.abs(b - d);
      if (gap < bestGap) {
        best = b;
        bestGap = gap;
      }
    }
  }
  return best;
}

/**
 * The named road at `distance_m`, with its parts. Null when the route has no
 * cues there, or the leg has no street name (the card then shows the stretch
 * on its own, as before).
 */
export function roadAt(
  inspection: RouteInspection,
  legs: ReadonlyArray<RoadLeg>,
  distance_m: number,
): RoadSpan | null {
  if (legs.length === 0) return null;
  const d = Math.min(Math.max(distance_m, 0), inspection.total_m);
  const leg = legs.find((l) => d >= l.start_m && d < l.end_m) ?? (d >= inspection.total_m ? legs[legs.length - 1] : null);
  if (!leg || leg.names.length === 0) return null;

  const near = inspection.stretches.filter((s) => s.end_m > leg.start_m - SNAP_M && s.start_m < leg.end_m + SNAP_M);
  let start_m = snapToBoundary(leg.start_m, near);
  let end_m = snapToBoundary(leg.end_m, near);
  // Snapping never moves an end past the click.
  if (start_m > d) start_m = leg.start_m;
  if (end_m <= d) end_m = leg.end_m;

  const parts: InspectedStretch[] = [];
  for (const s of inspection.stretches) {
    if (s.end_m <= start_m || s.start_m >= end_m) continue;
    const part = clipStretch(s, start_m, end_m, inspection.offsets_m);
    const holdsClick = d >= part.start_m && d < part.end_m;
    if (part.length_m < MIN_PART_M && !holdsClick) continue;
    parts.push(part);
  }
  if (parts.length === 0) return null;
  const first = parts[0].start_m;
  const last = parts[parts.length - 1].end_m;
  return {
    name: leg.names[0],
    names: [...leg.names],
    start_m: first,
    end_m: last,
    length_m: last - first,
    parts,
  };
}

/** The part of `road` at `distance_m` (the nearest one at a dropped sliver). */
export function partAt(road: RoadSpan, distance_m: number): number {
  let best = 0;
  let bestGap = Infinity;
  for (let i = 0; i < road.parts.length; i++) {
    const p = road.parts[i];
    if (distance_m >= p.start_m && distance_m < p.end_m) return i;
    const gap = Math.min(Math.abs(distance_m - p.start_m), Math.abs(distance_m - p.end_m));
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
}
