/**
 * osmWayLookup — which real OpenStreetMap way a stretch of route is on.
 *
 * Ways from BRouter (the usual source of the comfort check's tags) carry
 * synthetic negative ids, bucketed speeds and no name. The road inspector
 * needs the real way: its name, exact tags, and the id a rider correction
 * attaches to. One small Overpass query around up to three points of the
 * stretch, then the same matcher the comfort check uses picks the way most
 * of the stretch runs along.
 *
 * Answers are cached per stretch; never throws. `lookupOsmWay` says whether
 * nothing matched or Overpass didn't answer.
 */
import type { Coordinate } from '../types/geo';
import type { TaggedWay } from './wayTags';
import { fetchOverpassElements } from './overpassClient';
import { elementsToTaggedWays } from './roadAttributes';
import { matchRouteWays } from './surfaceOverlay.js';

/** Search radius around each sample point, metres. */
export const OSM_LOOKUP_RADIUS_M = 20;

const cache = new Map<string, TaggedWay | null>();
const CACHE_MAX = 100;

function samplePoints(coords: ReadonlyArray<Coordinate>): Coordinate[] {
  if (coords.length <= 3) return [...coords];
  const pick = (f: number) => coords[Math.min(coords.length - 1, Math.round((coords.length - 1) * f))];
  return [pick(0.15), pick(0.5), pick(0.85)];
}

export function osmLookupQuery(coords: ReadonlyArray<Coordinate>): string {
  const terms = samplePoints(coords)
    .map(([lng, lat]) => `way(around:${OSM_LOOKUP_RADIUS_M},${lat.toFixed(6)},${lng.toFixed(6)})[highway];`)
    .join('');
  return `[out:json][timeout:15];(${terms});out tags geom;`;
}

/**
 * The way most of the stretch matches, by segment count. With `minShare`,
 * only a way matching at least that share of the segments counts (a road's
 * ways also touch the stretch next to their end). Pure.
 */
export function pickDominantWay(
  coords: ReadonlyArray<Coordinate>,
  ways: ReadonlyArray<TaggedWay>,
  minShare = 0,
): TaggedWay | null {
  if (ways.length === 0) return null;
  if (coords.length < 2) return ways[0];
  const matched = matchRouteWays(coords, ways) as Array<TaggedWay | null> | null;
  if (!matched) return null;
  const counts = new Map<TaggedWay, number>();
  for (const w of matched) if (w) counts.set(w, (counts.get(w) ?? 0) + 1);
  let best: TaggedWay | null = null;
  let bestN = 0;
  for (const [w, n] of counts) {
    if (n > bestN) {
      best = w;
      bestN = n;
    }
  }
  if (best && minShare > 0 && bestN < minShare * matched.length) return null;
  return best;
}

function cacheKey(coords: ReadonlyArray<Coordinate>): string {
  return samplePoints(coords)
    .map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`)
    .join('|');
}

export type OsmLookup =
  | { status: 'found'; way: TaggedWay }
  /** Overpass answered and no road matches the stretch. */
  | { status: 'none'; way: null }
  /** Overpass didn't answer (every mirror failed or timed out): worth retrying. */
  | { status: 'error'; way: null };

/**
 * The real OSM way under a stretch, telling "no road there" apart from
 * "OpenStreetMap didn't answer". Only answers are cached, so a retry after
 * an outage asks again.
 */
export async function lookupOsmWay(
  coords: ReadonlyArray<Coordinate>,
  fetchImpl?: typeof fetch,
): Promise<OsmLookup> {
  if (!Array.isArray(coords) || coords.length === 0) return { status: 'none', way: null };
  const key = cacheKey(coords);
  if (cache.has(key)) {
    const way = cache.get(key)!;
    return way ? { status: 'found', way } : { status: 'none', way: null };
  }
  let elements;
  try {
    elements = await fetchOverpassElements(osmLookupQuery(coords), { timeoutMs: 15000, fetchImpl });
  } catch {
    return { status: 'error', way: null };
  }
  const way = pickDominantWay(coords, elementsToTaggedWays(elements));
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, way);
  return way ? { status: 'found', way } : { status: 'none', way: null };
}

/** The way, or null when there is none or Overpass is down. */
export async function identifyOsmWay(
  coords: ReadonlyArray<Coordinate>,
  fetchImpl?: typeof fetch,
): Promise<TaggedWay | null> {
  return (await lookupOsmWay(coords, fetchImpl)).way;
}

// ---------------------------------------------------------------------------
// The whole road (roadSpans): its OSM ways, by name, in the road's box
// ---------------------------------------------------------------------------

/** Margin around the road's box, degrees (~50 m). */
const ROAD_BOX_PAD_DEG = 0.0005;
const roadCache = new Map<string, TaggedWay[]>();

function overpassString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Ways named (or numbered) like the road inside the road's box. A name
 * filter keeps the answer to the road itself, so this costs about as much
 * as the one-stretch lookup it replaces.
 */
export function roadWaysQuery(names: ReadonlyArray<string>, line: ReadonlyArray<Coordinate>): string | null {
  const wanted = names.slice(0, 3).filter(Boolean);
  if (wanted.length === 0 || line.length < 2) return null;
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const [lng, lat] of line) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
  }
  const bbox = [south - ROAD_BOX_PAD_DEG, west - ROAD_BOX_PAD_DEG, north + ROAD_BOX_PAD_DEG, east + ROAD_BOX_PAD_DEG]
    .map((v) => v.toFixed(5))
    .join(',');
  const terms = wanted
    .flatMap((n) => [`way[highway]["name"="${overpassString(n)}"](${bbox});`, `way[highway]["ref"="${overpassString(n)}"](${bbox});`])
    .join('');
  return `[out:json][timeout:15];(${terms});out tags geom;`;
}

export type RoadWaysLookup =
  | { status: 'found'; ways: TaggedWay[] }
  | { status: 'none'; ways: [] }
  | { status: 'error'; ways: [] };

/** The OSM ways of a named road along `line`. Answers are cached; never throws. */
export async function lookupRoadWays(
  names: ReadonlyArray<string>,
  line: ReadonlyArray<Coordinate>,
  fetchImpl?: typeof fetch,
): Promise<RoadWaysLookup> {
  const query = roadWaysQuery(names, line);
  if (!query) return { status: 'none', ways: [] };
  const hit = roadCache.get(query);
  if (hit) return hit.length > 0 ? { status: 'found', ways: hit } : { status: 'none', ways: [] };
  let elements;
  try {
    elements = await fetchOverpassElements(query, { timeoutMs: 15000, fetchImpl });
  } catch {
    return { status: 'error', ways: [] };
  }
  const ways = elementsToTaggedWays(elements);
  if (roadCache.size >= CACHE_MAX) roadCache.delete(roadCache.keys().next().value as string);
  roadCache.set(query, ways);
  return ways.length > 0 ? { status: 'found', ways } : { status: 'none', ways: [] };
}

export function clearOsmWayLookupCache(): void {
  cache.clear();
  roadCache.clear();
}
