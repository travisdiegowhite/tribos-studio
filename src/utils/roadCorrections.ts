/**
 * roadCorrections — rider reports (road_comfort_reports, migration 141)
 * applied to the ways along a route.
 *
 * A correction is stored against a real OSM way and its line. The comfort
 * check usually works from BRouter's ways, which have no OSM id, so a way
 * matches a correction by id when it has one, else by running along the
 * correction's line: a few points of the way all within `MATCH_M` of it and
 * heading the same way (so a short crossing street isn't caught).
 *
 * The rider's own report beats the 3-rider consensus; "as shown" means no
 * change. Kinds: surface, comfort ("felt"), and shoulder (is there a
 * rideable shoulder, migration 147). Pure. Browser and Node.
 */
import type { Coordinate } from '../types/geo';
import type { TaggedWay } from './wayTags';
import type { ComfortExtras } from './comfortClass';
import type { SurfaceInference } from './surfaceInference';
import { inferSurface } from './surfaceInference';
import { sliceLineByDistance } from './lineSlice';
import { polylineLengthM } from './roadAttributes';

export type CorrectionKind = 'surface' | 'comfort' | 'shoulder';
export type SurfaceValue = 'paved' | 'gravel' | 'unpaved';
export type FeltValue = 'easier' | 'as_shown' | 'harder';
/** Is there a rideable shoulder (migration 147)? */
export type ShoulderValue = 'yes' | 'no';
export type CorrectionValue = SurfaceValue | FeltValue | ShoulderValue;

export interface RoadCorrection {
  osmWayId: number;
  kind: CorrectionKind;
  value: CorrectionValue;
  geometry: Array<[number, number]>;
  source: 'own' | 'consensus';
  reportCount?: number | null;
}

export interface WayCorrection {
  surface: SurfaceValue | null;
  surfaceSource: 'own' | 'consensus' | null;
  felt: FeltValue | null;
  feltSource: 'own' | 'consensus' | null;
  shoulder?: ShoulderValue | null;
  shoulderSource?: 'own' | 'consensus' | null;
}

/** A way is on a correction's road when its sample points are within this. */
export const MATCH_M = 20;
/** …and its heading is within this of the road's (degrees, either direction). */
export const MAX_HEADING_DIFF_DEG = 30;

const M_PER_DEG_LAT = 111_320;

function toLocal(p: readonly number[], lat0: number): [number, number] {
  return [p[0] * M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180), p[1] * M_PER_DEG_LAT];
}

/** Distance (m) from a point to a polyline, and the heading of the nearest segment. */
function nearest(point: readonly number[], line: ReadonlyArray<readonly number[]>): { d: number; heading: number } {
  const lat0 = point[1];
  const [px, py] = toLocal(point, lat0);
  let best = { d: Infinity, heading: 0 };
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = toLocal(line[i - 1], lat0);
    const [bx, by] = toLocal(line[i], lat0);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best.d) best = { d, heading: Math.atan2(dy, dx) };
  }
  return best;
}

function headingDiffDeg(a: number, b: number): number {
  let d = Math.abs(a - b) % Math.PI; // direction-agnostic
  if (d > Math.PI / 2) d = Math.PI - d;
  return (d * 180) / Math.PI;
}

function samples(geometry: ReadonlyArray<readonly number[]>): Array<readonly number[]> {
  if (geometry.length <= 3) return [...geometry];
  const at = (f: number) => geometry[Math.round((geometry.length - 1) * f)];
  return [at(0.1), at(0.5), at(0.9)];
}

/** Does `way` run along the corrected road? */
export function wayMatchesCorrection(way: TaggedWay, correction: RoadCorrection): boolean {
  if (way.id > 0) return way.id === correction.osmWayId;
  const g = way.geometry;
  if (!Array.isArray(g) || g.length < 2 || correction.geometry.length < 2) return false;
  const lat0 = g[0][1];
  const [ax, ay] = toLocal(g[0], lat0);
  const [bx, by] = toLocal(g[g.length - 1], lat0);
  const wayHeading = Math.atan2(by - ay, bx - ax);
  const wayLength = Math.hypot(bx - ax, by - ay);
  for (const p of samples(g)) {
    const n = nearest(p, correction.geometry);
    if (n.d > MATCH_M) return false;
    // A heading is only meaningful for a way longer than the match radius.
    if (wayLength > MATCH_M && headingDiffDeg(n.heading, wayHeading) > MAX_HEADING_DIFF_DEG) return false;
  }
  return true;
}

function bboxOf(line: ReadonlyArray<readonly number[]>) {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of line) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLng, minLat, maxLng, maxLat };
}

/**
 * A lookup from way → the corrections that apply to it, memoised per way.
 * Null when there are no corrections (callers skip the work).
 */
export function correctionLookup(
  corrections: ReadonlyArray<RoadCorrection> | null | undefined,
): ((way: TaggedWay) => WayCorrection | null) | null {
  if (!corrections || corrections.length === 0) return null;
  // Own reports first so they win.
  const ordered = [...corrections].sort((a, b) => (a.source === b.source ? 0 : a.source === 'own' ? -1 : 1));
  const pad = MATCH_M / M_PER_DEG_LAT;
  const boxes = ordered.map((c) => bboxOf(c.geometry));
  const memo = new Map<TaggedWay, WayCorrection | null>();
  return (way: TaggedWay) => {
    if (memo.has(way)) return memo.get(way)!;
    const wb = bboxOf(way.geometry);
    let out: WayCorrection | null = null;
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i];
      const b = boxes[i];
      if (way.id <= 0 && (wb.maxLng < b.minLng - pad * 2 || wb.minLng > b.maxLng + pad * 2 || wb.maxLat < b.minLat - pad || wb.minLat > b.maxLat + pad)) {
        continue;
      }
      if (!wayMatchesCorrection(way, c)) continue;
      out ??= { surface: null, surfaceSource: null, felt: null, feltSource: null, shoulder: null, shoulderSource: null };
      if (c.kind === 'surface' && !out.surfaceSource) {
        out.surface = c.value as SurfaceValue;
        out.surfaceSource = c.source;
      } else if (c.kind === 'comfort' && !out.feltSource) {
        out.felt = c.value as FeltValue;
        out.feltSource = c.source;
      } else if (c.kind === 'shoulder' && !out.shoulderSource) {
        out.shoulder = c.value as ShoulderValue;
        out.shoulderSource = c.source;
      }
    }
    memo.set(way, out);
    return out;
  };
}

/** Comfort-class extras from a way's corrections ("as shown" changes nothing). */
export function extrasFromCorrection(c: WayCorrection | null): ComfortExtras | null {
  if (!c) return null;
  const felt = c.felt === 'easier' || c.felt === 'harder' ? c.felt : null;
  const shoulder = c.shoulder === 'yes' || c.shoulder === 'no' ? c.shoulder : null;
  if (!c.surface && !felt && !shoulder) return null;
  return shoulder ? { surface: c.surface, felt, shoulder } : { surface: c.surface, felt };
}

export interface CorrectionHooks {
  extrasForWay: (way: TaggedWay) => ComfortExtras | null;
  surfaceForWay: (way: TaggedWay) => SurfaceInference | null;
  /** The raw correction for a way (the inspector shows who said what). */
  correctionForWay: (way: TaggedWay) => WayCorrection | null;
}

/** The per-way hooks the comfort check, surface layer and inspector take. */
export function correctionHooks(corrections: ReadonlyArray<RoadCorrection> | null | undefined): CorrectionHooks | null {
  const lookup = correctionLookup(corrections);
  if (!lookup) return null;
  return {
    extrasForWay: (way) => extrasFromCorrection(lookup(way)),
    surfaceForWay: (way) => {
      const c = lookup(way);
      return c?.surface ? inferSurface(way.tags, c.surface) : null;
    },
    correctionForWay: lookup,
  };
}

/** The route's bbox split into read tiles no bigger than `maxSpanDeg`. */
export function bboxTiles(
  coordinates: ReadonlyArray<Coordinate>,
  maxSpanDeg = 0.5,
  padDeg = 0.002,
  maxTiles = 16,
): Array<{ minLng: number; minLat: number; maxLng: number; maxLat: number }> {
  if (!coordinates || coordinates.length < 2) return [];
  const b = bboxOf(coordinates);
  const minLng = b.minLng - padDeg;
  const minLat = b.minLat - padDeg;
  const maxLng = b.maxLng + padDeg;
  const maxLat = b.maxLat + padDeg;
  const nx = Math.max(1, Math.ceil((maxLng - minLng) / maxSpanDeg));
  const ny = Math.max(1, Math.ceil((maxLat - minLat) / maxSpanDeg));
  if (nx * ny > maxTiles) return [];
  const dx = (maxLng - minLng) / nx;
  const dy = (maxLat - minLat) / ny;
  const tiles = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      tiles.push({ minLng: minLng + i * dx, minLat: minLat + j * dy, maxLng: minLng + (i + 1) * dx, maxLat: minLat + (j + 1) * dy });
    }
  }
  return tiles;
}

/** The API accepts at most this many points and about 5 km of road. */
export const MAX_REPORT_POINTS = 200;
export const MAX_REPORT_M = 4000;

/**
 * The line a report is stored with: the inspected stretch, cut to its first
 * 4 km and thinned to 200 points (endpoints kept), rounded like the API.
 */
export function correctionLine(line: ReadonlyArray<Coordinate>): Array<[number, number]> {
  let pts: ReadonlyArray<Coordinate> = line;
  if (pts.length >= 2 && polylineLengthM(pts) > MAX_REPORT_M) pts = sliceLineByDistance(pts, 0, MAX_REPORT_M);
  if (pts.length > MAX_REPORT_POINTS) {
    const step = (pts.length - 1) / (MAX_REPORT_POINTS - 1);
    pts = Array.from({ length: MAX_REPORT_POINTS }, (_, i) => pts[Math.round(i * step)]);
  }
  return pts.map((p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]);
}
