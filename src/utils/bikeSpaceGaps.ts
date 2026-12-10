/**
 * bikeSpaceGaps — "not mapped" is not "no shoulder".
 *
 * OpenStreetMap often maps a road's bike lane or shoulder on most of its
 * ways and leaves a piece in the middle blank: North 95th Street north of
 * Boulder has `cycleway:both=lane` on the ways either side of a 640 m way
 * that says nothing about bikes at all, so that stretch read as a main
 * highway with no room to ride. A blank piece of the same road between two
 * mapped pieces most likely carries the bike space through.
 *
 * Given the way matched to each coordinate segment of a route (as
 * `matchRouteWays` returns them), this finds runs whose ways say nothing
 * about bike space (no `cycleway*` or `shoulder*` key) and that sit between
 * two pieces of the SAME road which do map a bike lane or shoulder:
 *
 *   - same `highway` class on both sides and through the gap;
 *   - same name or ref wherever both pieces carry one;
 *   - no turn at either end (the route keeps its heading, within
 *     `MAX_TURN_DEG`, so a crossing onto another road isn't bridged);
 *   - the gap is at most `MAX_GAP_M` long.
 *
 * The answer is per way: the facility to count (`ComfortExtras
 * .bikeSpaceLikely`). When the two sides differ (a lane on one, a shoulder
 * on the other) the one that gives the gap the worse class wins.
 *
 * An unmapped road with nothing mapped either side keeps the cautious
 * reading (no space), with copy that says it isn't mapped.
 *
 * Used by the comfort check (`classifyRouteSegments`) and the road card
 * (`buildRouteInspection`) alike, so the two agree. Pure. Browser and Node.
 */
import type { Coordinate } from '../types/geo';
import type { TaggedWay } from './wayTags';
import { haversineMeters } from './distanceUnits';
import { bikeSpaceFor, bikeSpaceMapped, comfortClassForTags } from './comfortClass';

/** Longest blank piece bridged, metres. */
export const MAX_GAP_M = 1500;
/** Largest change of heading where the gap meets each side, degrees. */
export const MAX_TURN_DEG = 40;
/** Distance either side of a junction the heading is measured over, metres. */
const HEADING_SPAN_M = 60;

type Space = 'lane' | 'shoulder';

/** The bike space OSM itself maps on a way, when it's a lane or a shoulder. */
function mappedSpace(way: TaggedWay | null): Space | null {
  if (!way?.tags || !bikeSpaceMapped(way.tags)) return null;
  const f = bikeSpaceFor(way.tags).facility;
  return f === 'lane' || f === 'shoulder' ? f : null;
}

function nameOf(way: TaggedWay): string | null {
  return way.tags?.name || way.tags?.ref || null;
}

function sameRoad(a: TaggedWay, b: TaggedWay): boolean {
  const ha = a.tags?.highway;
  if (!ha || ha !== b.tags?.highway) return false;
  const na = nameOf(a);
  const nb = nameOf(b);
  return !na || !nb || na === nb;
}

function bearing(a: Coordinate, b: Coordinate): number {
  const toRad = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * toRad) * Math.cos(b[1] * toRad);
  const x =
    Math.cos(a[1] * toRad) * Math.sin(b[1] * toRad) -
    Math.sin(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.cos((b[0] - a[0]) * toRad);
  return Math.atan2(y, x) / toRad;
}

function turnDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * The route's heading arriving at and leaving coordinate `node`, each
 * measured over up to `HEADING_SPAN_M`.
 */
function headingsAt(coordinates: ReadonlyArray<Coordinate>, lengths: number[], node: number): [number, number] | null {
  let i = node;
  let back = 0;
  while (i > 0 && back < HEADING_SPAN_M) back += lengths[--i];
  let j = node;
  let ahead = 0;
  while (j < coordinates.length - 1 && ahead < HEADING_SPAN_M) ahead += lengths[j++];
  if (i === node || j === node) return null;
  return [bearing(coordinates[i], coordinates[node]), bearing(coordinates[node], coordinates[j])];
}

function keepsHeading(coordinates: ReadonlyArray<Coordinate>, lengths: number[], node: number): boolean {
  const h = headingsAt(coordinates, lengths, node);
  return !h || turnDeg(h[0], h[1]) <= MAX_TURN_DEG;
}

/** The side that gives `way` the worse class (a tie keeps the shoulder). */
function worseSpace(way: TaggedWay, a: Space, b: Space): Space {
  if (a === b) return a;
  const cls = (s: Space) => {
    const c = comfortClassForTags(way.tags, { bikeSpaceLikely: s })?.cls;
    return c === 'X' ? 6 : (c ?? 0);
  };
  const ca = cls(a);
  const cb = cls(b);
  if (ca === cb) return a === 'shoulder' ? a : b;
  return ca > cb ? a : b;
}

/**
 * Ways along the route whose bike space is most likely there though OSM
 * doesn't map it, with the facility to count. `matched[i]` is the way on
 * coordinate segment i (null where none matched).
 */
export function bikeSpaceGaps(
  coordinates: ReadonlyArray<Coordinate>,
  matched: ReadonlyArray<TaggedWay | null>,
): Map<TaggedWay, Space> {
  const out = new Map<TaggedWay, Space>();
  const n = Math.min(matched.length, coordinates.length - 1);
  if (n < 3) return out;
  const lengths: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = coordinates[i];
    const b = coordinates[i + 1];
    lengths.push(haversineMeters(a[1], a[0], b[1], b[0]));
  }

  const blank = (w: TaggedWay | null): w is TaggedWay => !!w?.tags?.highway && !bikeSpaceMapped(w.tags);

  let i = 0;
  while (i < n) {
    if (!blank(matched[i])) {
      i++;
      continue;
    }
    // [start, end] is a run of blank segments.
    const start = i;
    let end = i;
    while (end + 1 < n && blank(matched[end + 1])) end++;
    i = end + 1;

    const before = start > 0 ? matched[start - 1] : null;
    const after = end + 1 < n ? matched[end + 1] : null;
    const sb = mappedSpace(before);
    const sa = mappedSpace(after);
    if (!before || !after || !sb || !sa || !sameRoad(before, after)) continue;

    let gap_m = 0;
    let ok = true;
    for (let k = start; k <= end && ok; k++) {
      gap_m += lengths[k];
      const w = matched[k]!;
      ok = gap_m <= MAX_GAP_M && sameRoad(before, w) && sameRoad(w, after);
    }
    if (!ok) continue;
    if (!keepsHeading(coordinates, lengths, start) || !keepsHeading(coordinates, lengths, end + 1)) continue;

    for (let k = start; k <= end; k++) {
      const w = matched[k]!;
      if (!out.has(w)) out.set(w, worseSpace(w, sb, sa));
    }
  }
  return out;
}

/** A way's extras with the inferred bike space added (rider reports still win). */
export function withLikelyBikeSpace<T extends { bikeSpaceLikely?: Space | null }>(
  extras: T | null | undefined,
  likely: Space | undefined,
): T | null | undefined {
  if (!likely) return extras;
  return { ...(extras ?? ({} as T)), bikeSpaceLikely: likely };
}
