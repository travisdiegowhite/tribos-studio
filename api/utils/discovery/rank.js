/**
 * Ranking for public route discovery (Phase 3 item 6).
 *
 * score = 0.5 × comfort + 0.4 × fit + 0.1 × nearness, each 0–1.
 *   comfort   the owner's comfort check at the asking rider's level
 *             (routes.comfort_summary): within_pct, plus a bonus when the
 *             route passes. A route nobody checked scores a neutral 0.5 and
 *             is labelled so, rather than sinking or floating.
 *   fit       what the rider asked for: distance (the same great ≤ 10% /
 *             good ≤ 25% bands as the "Your routes" list), surface, climbing.
 *   nearness  how close the (trimmed) start is to the searched place.
 *
 * Pure: no Supabase, no I/O.
 */
import { haversineDistance } from '../polylineDecode.js';

export const WEIGHTS = { comfort: 0.5, fit: 0.4, nearness: 0.1 };
export const UNCHECKED_COMFORT = 0.5;
/** Climbing bands, metres gained per km. */
export const CLIMB_BANDS = { flat: [0, 5], rolling: [5, 12], hilly: [12, Infinity] };

const UNPAVED = new Set(['gravel', 'mountain', 'trail_run', 'unpaved', 'dirt', 'mtb']);
const PAVED = new Set(['road', 'commuting', 'run', 'paved', 'walking']);

/** 'paved' | 'gravel' | 'mixed' | null, from routes.surface_type. */
export function surfaceOf(surfaceType) {
  if (!surfaceType) return null;
  const s = String(surfaceType).toLowerCase();
  if (UNPAVED.has(s)) return 'gravel';
  if (PAVED.has(s)) return 'paved';
  if (s === 'mixed') return 'mixed';
  return null;
}

/** 'flat' | 'rolling' | 'hilly' | null. */
export function climbOf(distance_km, gain_m) {
  if (!(distance_km > 0) || !Number.isFinite(gain_m)) return null;
  const perKm = gain_m / distance_km;
  for (const [band, [lo, hi]] of Object.entries(CLIMB_BANDS)) if (perKm >= lo && perKm < hi) return band;
  return null;
}

/** Distance band against a target, or null with no target. */
export function distanceFit(distance_km, target_km) {
  if (!(target_km > 0)) return null;
  if (!(distance_km > 0)) return 'far';
  const pct = Math.abs(distance_km - target_km) / target_km;
  return pct <= 0.1 ? 'great' : pct <= 0.25 ? 'good' : 'far';
}

function distanceScore(distance_km, target_km) {
  if (!(target_km > 0)) return 1;
  if (!(distance_km > 0)) return 0;
  const pct = Math.abs(distance_km - target_km) / target_km;
  return Math.max(0, 1 - pct / 0.5);
}

function surfaceScore(surface, asked) {
  if (!asked || asked === 'any') return 1;
  if (!surface) return 0.6;
  if (surface === asked) return 1;
  if (surface === 'mixed') return 0.7;
  return 0.2;
}

function climbScore(climb, asked) {
  if (!asked || asked === 'any') return 1;
  if (!climb) return 0.6;
  if (climb === asked) return 1;
  const order = ['flat', 'rolling', 'hilly'];
  return Math.abs(order.indexOf(climb) - order.indexOf(asked)) === 1 ? 0.4 : 0;
}

/** The comfort check at `level`, or null when the route has none. */
export function comfortAt(summary, level) {
  const e = summary?.levels?.[String(level)];
  if (!e || !Number.isFinite(e.within_pct)) return null;
  return { level, within_pct: e.within_pct, passes: e.passes === true };
}

function comfortScore(comfort) {
  if (!comfort) return UNCHECKED_COMFORT;
  return 0.8 * (comfort.within_pct / 100) + (comfort.passes ? 0.2 : 0);
}

/** km from the search center to the route's shown start. */
export function kmAway(center, start) {
  if (!center || !start) return null;
  return haversineDistance(center[1], center[0], start[1], start[0]);
}

/**
 * Score and order candidates. Each candidate:
 *   { id, distance_km, elevation_gain_m, surface_type, comfort_summary, start: [lng, lat] }
 * Request: { center, radius_km, target_km, surface, climb, comfort_level }.
 * Returns candidates with { comfort, fit, surface, climb, distance_away_km, score }, best first.
 */
export function rankDiscovery(candidates, request) {
  const level = request.comfort_level ?? 3;
  const radius_km = request.radius_km > 0 ? request.radius_km : 25;
  const scored = candidates.map((c) => {
    const surface = surfaceOf(c.surface_type);
    const climb = climbOf(c.distance_km, c.elevation_gain_m);
    const comfort = comfortAt(c.comfort_summary, level);
    const away = kmAway(request.center, c.start);
    const fitScore =
      (distanceScore(c.distance_km, request.target_km) + surfaceScore(surface, request.surface) + climbScore(climb, request.climb)) / 3;
    const nearness = away == null ? 0 : Math.max(0, 1 - away / radius_km);
    const score = WEIGHTS.comfort * comfortScore(comfort) + WEIGHTS.fit * fitScore + WEIGHTS.nearness * nearness;
    return {
      ...c,
      surface,
      climb,
      comfort,
      fit: distanceFit(c.distance_km, request.target_km),
      distance_away_km: away == null ? null : Math.round(away * 10) / 10,
      score: Math.round(score * 1000) / 1000,
    };
  });
  return scored.sort((a, b) => b.score - a.score || (a.distance_away_km ?? 1e9) - (b.distance_away_km ?? 1e9));
}

/** A bounding box around a center, in degrees, for the start-column query. */
export function bboxAround(center, radius_km) {
  const [lng, lat] = center;
  const dLat = radius_km / 111.32;
  const dLng = radius_km / (111.32 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}
