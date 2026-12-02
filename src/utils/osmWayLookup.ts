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

/** The way most of the stretch matches, by segment count. Pure. */
export function pickDominantWay(
  coords: ReadonlyArray<Coordinate>,
  ways: ReadonlyArray<TaggedWay>,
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

export function clearOsmWayLookupCache(): void {
  cache.clear();
}
