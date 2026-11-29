/**
 * What other riders see of a shared route (Phase 3 item 6, migration 143).
 *
 * Public routes often start at a rider's home, so with `routes.hide_ends`
 * (on by default) everyone but the owner gets the route with its first and
 * last ~300 m cut off: Discover, the /r/ share page, embeds, oEmbed, GPX/FIT
 * downloads and the builder's unsaved copy all read through `publicView`.
 * This is the ONLY place the trim happens; add any new non-owner read of a
 * route's geometry here rather than trimming somewhere else.
 *
 * Pure: no Supabase, no I/O.
 */
import { haversineDistance } from './polylineDecode.js';
import { encodeThumbPolyline } from './polylineEncode.js';

export const HIDE_ENDS_M = 300;
/** Routes shorter than this are left whole. Longer ones lose at most 10% per end. */
export const MIN_TRIM_ROUTE_M = 500;
/** Never cut more than this share of the route from each end. */
const MAX_TRIM_SHARE = 0.1;

const isCoord = (c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]);

/** Straight-line metres between two [lng, lat] points. */
function metersBetween(a, b) {
  return haversineDistance(a[1], a[0], b[1], b[0]) * 1000;
}

function lineLengthMeters(coords) {
  let total_m = 0;
  for (let i = 1; i < coords.length; i++) total_m += metersBetween(coords[i - 1], coords[i]);
  return total_m;
}

/**
 * Index of the first point at least `trim_m` in a straight line from
 * coords[from], walking in `step` direction, but no further than `cap_m`
 * along the line.
 */
function trimIndex(coords, from, step, trim_m, cap_m) {
  const anchor = coords[from];
  let along_m = 0;
  let i = from;
  while (i + step >= 0 && i + step < coords.length) {
    along_m += metersBetween(coords[i], coords[i + step]);
    i += step;
    if (metersBetween(anchor, coords[i]) >= trim_m || along_m >= cap_m) return i;
  }
  return i;
}

/**
 * The route's coordinates with its ends cut off: leading points are dropped
 * until one is `trim_m` from the start in a straight line (so a route that
 * winds around the block still hides the block), and the same at the end.
 * Each cut is capped at 10% of the route's length; routes under 500 m
 * come back whole. Returns the input array when nothing is cut.
 *
 * @param {Array<number[]>} coords [lng, lat(, ele)] points
 * @param {number} [trim_m]
 * @returns {Array<number[]>}
 */
export function trimRouteEnds(coords, trim_m = HIDE_ENDS_M) {
  if (!Array.isArray(coords) || coords.length < 3 || !coords.every(isCoord)) return coords;
  const total_m = lineLengthMeters(coords);
  if (total_m < MIN_TRIM_ROUTE_M) return coords;
  const cap_m = total_m * MAX_TRIM_SHARE;
  const start = trimIndex(coords, 0, 1, trim_m, cap_m);
  const end = trimIndex(coords, coords.length - 1, -1, trim_m, cap_m);
  if (end - start < 1) return coords;
  return coords.slice(start, end + 1);
}

/** A waypoint's [lng, lat], whatever shape it was saved in. */
function waypointCoord(w) {
  if (!w || typeof w !== 'object') return null;
  if (isCoord(w.position)) return w.position;
  if (isCoord(w.coordinates)) return w.coordinates;
  const lng = w.lng ?? w.lon ?? w.longitude;
  const lat = w.lat ?? w.latitude;
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
}

/** True when the route's ends are hidden from this viewer. */
export function endsHiddenFor(route, isOwner) {
  return !isOwner && route?.hide_ends !== false;
}

/**
 * The route as a non-owner may see it. With ends hidden: trimmed geometry,
 * start/end columns moved to the trimmed ends, waypoints near the real ends
 * dropped, and `ends_hidden: true`. Owners get the route unchanged.
 *
 * @param {object} route a routes row (any subset of columns)
 * @param {{ isOwner: boolean }} opts
 */
export function publicView(route, { isOwner }) {
  if (!route) return route;
  const { hide_ends: _hide, ...rest } = route;
  if (!endsHiddenFor(route, isOwner)) return { ...rest, ends_hidden: false };

  const coords = route.geometry?.coordinates;
  const out = { ...rest, ends_hidden: true };
  if (!Array.isArray(coords)) {
    // No geometry in this read: never hand out the exact ends either.
    delete out.start_latitude;
    delete out.start_longitude;
    delete out.end_latitude;
    delete out.end_longitude;
    delete out.waypoints;
    return out;
  }
  const trimmed = trimRouteEnds(coords);
  if (trimmed === coords) return { ...rest, ends_hidden: false };

  const first = coords[0];
  const last = coords[coords.length - 1];
  out.geometry = { ...route.geometry, coordinates: trimmed };
  const [sLng, sLat] = trimmed[0];
  const [eLng, eLat] = trimmed[trimmed.length - 1];
  if ('start_latitude' in route) out.start_latitude = sLat;
  if ('start_longitude' in route) out.start_longitude = sLng;
  if ('end_latitude' in route) out.end_latitude = eLat;
  if ('end_longitude' in route) out.end_longitude = eLng;

  if (Array.isArray(route.waypoints)) {
    // The route builder's start/end waypoints move to the trimmed ends (so an
    // edited copy routes from where the shown line starts); anything else
    // near the real ends is dropped.
    let usedStart = false;
    let usedEnd = false;
    const moved = (w, c) => (isCoord(w.position) ? { ...w, position: c } : null);
    out.waypoints = route.waypoints
      .map((w) => {
        const c = waypointCoord(w);
        if (!c) return null;
        const nearStart = metersBetween(c, first) < HIDE_ENDS_M;
        const nearEnd = metersBetween(c, last) < HIDE_ENDS_M;
        if (!nearStart && !nearEnd) return w;
        if (nearStart && !usedStart) {
          usedStart = true;
          return moved(w, trimmed[0]);
        }
        if (nearEnd && !usedEnd) {
          usedEnd = true;
          return moved(w, trimmed[trimmed.length - 1]);
        }
        return null;
      })
      .filter(Boolean);
  }
  return out;
}

/**
 * The thumbnail other riders see: from trimmed coordinates unless the owner
 * turned hiding off. Stored in routes.thumb_polyline (the owner's library
 * uses the same one; 300 m doesn't show at thumbnail size).
 */
export function publicThumbPolyline(coords, hideEnds = true) {
  if (!Array.isArray(coords)) return null;
  return encodeThumbPolyline(hideEnds ? trimRouteEnds(coords) : coords);
}

const LEVELS = ['1', '2', '3', '4', '5'];

/**
 * The owner's comfort check per level, trimmed to what we store, or null.
 * Shape: { v: 1, levels: { "1": { within_pct, passes }, … }, unknown_pct,
 * computed_at }. Computed in the owner's browser (src/utils/comfortSummary.ts)
 * from the same corridor ways as the comfort strip; a viewer's builder
 * re-checks the route when it's opened.
 */
export function normalizeComfortSummary(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1 || !raw.levels || typeof raw.levels !== 'object') return null;
  const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v * 10) / 10)) : null);
  const levels = {};
  for (const l of LEVELS) {
    const e = raw.levels[l];
    if (!e || typeof e !== 'object') continue;
    const within_pct = pct(e.within_pct);
    if (within_pct == null) continue;
    levels[l] = { within_pct, passes: e.passes === true };
  }
  if (Object.keys(levels).length === 0) return null;
  const computed = typeof raw.computed_at === 'string' && !Number.isNaN(Date.parse(raw.computed_at))
    ? new Date(raw.computed_at).toISOString()
    : new Date().toISOString();
  return { v: 1, levels, unknown_pct: pct(raw.unknown_pct) ?? 0, computed_at: computed };
}
