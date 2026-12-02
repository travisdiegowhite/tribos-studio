/**
 * The personal heatmap's grid (Phase 3 item 7): a rider's OWN activities
 * binned into slippy-map tile cells, never pooled across riders.
 *
 * Cells are tile indices at fixed levels: 19 (~58 m at 40°N), 17, 15 and 13
 * (~3.7 km). A line is walked in tile space at level 19 in steps of at most
 * half a cell, so Strava's sparse summary lines don't skip cells, and each
 * activity counts at most once per cell. Coarser levels are the level-19
 * cells shifted, so every level agrees.
 *
 * Pure: no Supabase, no I/O. Shared by api/ride-heat.js and the browser.
 */
import { decodePolyline, haversineDistance } from '../polylineDecode.js';

export const BASE_LEVEL = 19;
export const CELL_LEVELS = [19, 17, 15, 13];
/** A gap longer than this between two points is a pause or a jump, not a road. */
export const MAX_SEGMENT_KM = 5;
/** Novelty samples the route this often. */
export const NOVELTY_STEP_M = 25;

/** Fractional tile coordinates of a [lng, lat] point at level z. */
export function lngLatToTile(lng, lat, z) {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clampedLat * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  };
}

/** The cell holding a point. */
export function lngLatToCell(lng, lat, z = BASE_LEVEL) {
  const t = lngLatToTile(lng, lat, z);
  return { x: Math.floor(t.x), y: Math.floor(t.y) };
}

/** The [lng, lat] center of a cell. */
export function cellCenter(x, y, z) {
  const n = 2 ** z;
  const lng = ((x + 0.5) / n) * 360 - 180;
  const yy = Math.PI * (1 - (2 * (y + 0.5)) / n);
  const lat = (Math.atan(Math.sinh(yy)) * 180) / Math.PI;
  return [lng, lat];
}

/** The cell level to read for a map zoom. */
export function levelForZoom(mapZoom) {
  if (!Number.isFinite(mapZoom) || mapZoom >= 13) return 19;
  if (mapZoom >= 11) return 17;
  if (mapZoom >= 9) return 15;
  return 13;
}

/** Cell x/y ranges covering a bbox at level z. */
export function cellRange(bbox, z) {
  const a = lngLatToCell(bbox.minLng, bbox.maxLat, z);
  const b = lngLatToCell(bbox.maxLng, bbox.minLat, z);
  return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
}

const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/**
 * The level-19 cells a [lng, lat] line crosses, as "x|y" keys. Segments
 * longer than MAX_SEGMENT_KM are skipped (a pause with the device on, a
 * car transfer), not filled in.
 */
export function cellsForLine(coords) {
  const out = new Set();
  if (!Array.isArray(coords)) return out;
  let prev = null;
  let prevTile = null;
  for (const p of coords) {
    if (!isPoint(p)) continue;
    const t = lngLatToTile(p[0], p[1], BASE_LEVEL);
    if (!prev) {
      out.add(`${Math.floor(t.x)}|${Math.floor(t.y)}`);
    } else if (haversineDistance(prev[1], prev[0], p[1], p[0]) <= MAX_SEGMENT_KM) {
      const dx = t.x - prevTile.x;
      const dy = t.y - prevTile.y;
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.5));
      for (let i = 1; i <= steps; i++) {
        out.add(`${Math.floor(prevTile.x + (dx * i) / steps)}|${Math.floor(prevTile.y + (dy * i) / steps)}`);
      }
    } else {
      out.add(`${Math.floor(t.x)}|${Math.floor(t.y)}`);
    }
    prev = p;
    prevTile = t;
  }
  return out;
}

/** [lat, lng] pairs from the decoder → [lng, lat]. */
export function decodeToLngLat(encoded) {
  return decodePolyline(encoded).map(([lat, lng]) => [lng, lat]);
}

/**
 * Aggregate activity rows ({ sport, polyline | coords, start_date }) into
 * cells at every level: Map of "sport|z|x|y" → { sport, z, x, y, rides,
 * last_ridden }.
 */
export function aggregateActivities(rows, levels = CELL_LEVELS) {
  const cells = new Map();
  for (const row of rows) {
    if (!row || (row.sport !== 'cycling' && row.sport !== 'running')) continue;
    const coords = row.coords ?? decodeToLngLat(row.polyline);
    if (coords.length < 2) continue;
    const base = cellsForLine(coords);
    const day = typeof row.start_date === 'string' ? row.start_date.slice(0, 10) : null;
    for (const z of levels) {
      const shift = BASE_LEVEL - z;
      const seen = shift === 0 ? base : new Set();
      if (shift > 0) {
        for (const key of base) {
          const [x, y] = key.split('|').map(Number);
          seen.add(`${x >> shift}|${y >> shift}`);
        }
      }
      for (const key of seen) {
        const [x, y] = key.split('|').map(Number);
        const k = `${row.sport}|${z}|${x}|${y}`;
        const cur = cells.get(k);
        if (cur) {
          cur.rides += 1;
          if (day && (!cur.last_ridden || day > cur.last_ridden)) cur.last_ridden = day;
        } else {
          cells.set(k, { sport: row.sport, z, x, y, rides: 1, last_ridden: day });
        }
      }
    }
  }
  return cells;
}

/**
 * How much of a route is new to the rider. `ridden` holds level-19 "x|y"
 * keys with rides; a sample counts as ridden when its cell or one of the 8
 * around it was ridden, which absorbs GPS offset and sparse summary lines.
 */
export function noveltyOf(coords, ridden) {
  let total_m = 0;
  let new_m = 0;
  if (!Array.isArray(coords) || coords.length < 2) return { new_pct: null, new_km: 0, total_km: 0 };
  const isRidden = (lng, lat) => {
    const { x, y } = lngLatToCell(lng, lat);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (ridden.has(`${x + dx}|${y + dy}`)) return true;
    return false;
  };
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    if (!isPoint(a) || !isPoint(b)) continue;
    const seg_m = haversineDistance(a[1], a[0], b[1], b[0]) * 1000;
    if (seg_m === 0) continue;
    const steps = Math.max(1, Math.ceil(seg_m / NOVELTY_STEP_M));
    const part_m = seg_m / steps;
    for (let s = 0; s < steps; s++) {
      const f = (s + 0.5) / steps;
      if (!isRidden(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)) new_m += part_m;
    }
    total_m += seg_m;
  }
  if (total_m === 0) return { new_pct: null, new_km: 0, total_km: 0 };
  return {
    new_pct: Math.round((new_m / total_m) * 100),
    new_km: Math.round(new_m / 100) / 10,
    total_km: Math.round(total_m / 100) / 10,
  };
}

/** True for rides that happened indoors (no real road under them). */
export function isIndoorActivity(row) {
  if (row?.trainer === true) return true;
  return /virtual/i.test(`${row?.type ?? ''} ${row?.sport_type ?? ''}`);
}
