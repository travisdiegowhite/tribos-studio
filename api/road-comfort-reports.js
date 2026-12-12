// Vercel API Route: rider corrections for roads (Phase 3, "Why this road").
//
// POST { action: 'report', osmWayId, kind, value, geometry, routeId? }
//      A signed-in rider says what a road is made of (kind 'surface':
//      paved | gravel | unpaved) or how it felt against what we showed
//      (kind 'comfort': easier | as_shown | harder), or whether it has a
//      rideable shoulder (kind 'shoulder': yes | no, migration 147). One
//      answer per rider, way and kind; re-reporting replaces it.
// POST { action: 'withdraw', osmWayId, kind }
// POST { action: 'for_bbox', bbox: { minLng, minLat, maxLng, maxLat } }
//      Corrections near a route: consensus rows (3+ riders agree) for
//      everyone, plus the caller's own reports when signed in.
// POST { action: 'review_queue' }
//      Admin only: surface and shoulder consensus to check by hand in
//      OpenStreetMap. OSM
//      rules out automated edits, so nothing here writes to OSM.
//
// database/migrations/141_road_comfort_reports.sql. user_id always comes
// from the verified token, never the body.

import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { requireAuth } from './utils/auth.js';
import { rateLimitByUser, rateLimitMiddleware } from './utils/rateLimit.js';
import { setupCors } from './utils/cors.js';

const supabase = getSupabaseAdmin();

export const CONSENSUS_THRESHOLD = 3;
export const VALUES = {
  surface: ['paved', 'gravel', 'unpaved'],
  comfort: ['easier', 'as_shown', 'harder'],
  shoulder: ['yes', 'no'],
};
/** Consensus kinds the admin review lists: the ones OpenStreetMap has a tag for. */
export const REVIEW_KINDS = ['surface', 'shoulder'];
/** The column each kind's value is stored in. */
export const VALUE_COLUMN = { surface: 'surface', comfort: 'felt', shoulder: 'shoulder' };
const isKind = (k) => typeof k === 'string' && Object.hasOwn(VALUES, k);
const MAX_POINTS = 200;
/** A reported way spans at most ~5 km. */
const MAX_WAY_SPAN_DEG = 0.05;
/** A route bbox read spans at most ~50 km. */
const MAX_BBOX_SPAN_DEG = 0.5;
const MAX_ROWS = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'travis@tribos.studio').toLowerCase();

function isLngLat(p) {
  return (
    Array.isArray(p) &&
    p.length >= 2 &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90
  );
}

/** The bbox of a [lng, lat] line. */
export function bboxOf(points) {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of points) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLng, minLat, maxLng, maxLat };
}

/**
 * Validate a report body. Returns { ok: true, value } with the row to store
 * (minus user_id), or { ok: false, error }.
 */
export function validateReport(body) {
  const osmWayId = Number(body?.osmWayId);
  if (!Number.isSafeInteger(osmWayId) || osmWayId <= 0) return { ok: false, error: 'Unknown road.' };
  const kind = body?.kind;
  if (!isKind(kind)) return { ok: false, error: 'Unknown correction type.' };
  const value = body?.value;
  if (!VALUES[kind].includes(value)) return { ok: false, error: 'Unknown correction value.' };
  const geometry = body?.geometry;
  if (!Array.isArray(geometry) || geometry.length < 2 || geometry.length > MAX_POINTS || !geometry.every(isLngLat)) {
    return { ok: false, error: 'Road line missing or too long.' };
  }
  const line = geometry.map((p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]);
  const bbox = bboxOf(line);
  if (bbox.maxLng - bbox.minLng > MAX_WAY_SPAN_DEG || bbox.maxLat - bbox.minLat > MAX_WAY_SPAN_DEG) {
    return { ok: false, error: 'Road line missing or too long.' };
  }
  const routeId = typeof body?.routeId === 'string' && UUID_RE.test(body.routeId) ? body.routeId : null;
  return {
    ok: true,
    value: {
      osm_way_id: osmWayId,
      kind,
      surface: kind === 'surface' ? value : null,
      felt: kind === 'comfort' ? value : null,
      // Only shoulder reports carry the column, so the other kinds still
      // save before migration 147 is applied.
      ...(kind === 'shoulder' ? { shoulder: value } : {}),
      way_geometry: line,
      min_lng: bbox.minLng,
      min_lat: bbox.minLat,
      max_lng: bbox.maxLng,
      max_lat: bbox.maxLat,
      route_id: routeId,
    },
  };
}

/** A read bbox, or null when missing, malformed or too large. */
export function parseBbox(raw) {
  const b = raw ?? {};
  const vals = [b.minLng, b.minLat, b.maxLng, b.maxLat].map(Number);
  if (!vals.every(Number.isFinite)) return null;
  const [minLng, minLat, maxLng, maxLat] = vals;
  if (!isLngLat([minLng, minLat]) || !isLngLat([maxLng, maxLat])) return null;
  if (maxLng < minLng || maxLat < minLat) return null;
  if (maxLng - minLng > MAX_BBOX_SPAN_DEG || maxLat - minLat > MAX_BBOX_SPAN_DEG) return null;
  return { minLng, minLat, maxLng, maxLat };
}

/**
 * True for the errors Postgres gives before migration 147: no `shoulder`
 * column (42703, PostgREST PGRST204) or the old kind check (23514).
 */
export function isMissingShoulderSchema(error) {
  const code = error?.code;
  if (code === '42703' || code === 'PGRST204') return true;
  return code === '23514' && /kind|value_check/i.test(String(error?.message ?? ''));
}

function toClient(row, source) {
  return {
    osmWayId: Number(row.osm_way_id),
    kind: row.kind,
    value: row.value ?? row.surface ?? row.felt ?? row.shoulder,
    reportCount: row.report_count ?? null,
    geometry: row.way_geometry,
    source,
  };
}

/** The signed-in user when a valid Bearer token is sent; null for guests. Sends nothing. */
async function optionalUser(req) {
  const auth = req.headers?.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  try {
    const { data, error } = await supabase.auth.getUser(auth.substring(7));
    return error ? null : (data?.user ?? null);
  } catch {
    return null;
  }
}

function overlapping(query, bbox) {
  return query
    .lte('min_lng', bbox.maxLng)
    .gte('max_lng', bbox.minLng)
    .lte('min_lat', bbox.maxLat)
    .gte('max_lat', bbox.minLat);
}

export default async function handler(req, res) {
  if (setupCors(req, res)) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }
  const body = req.body ?? {};
  switch (body.action) {
    case 'report':
      return report(req, res, body);
    case 'withdraw':
      return withdraw(req, res, body);
    case 'for_bbox':
      return forBbox(req, res, body);
    case 'review_queue':
      return reviewQueue(req, res);
    default:
      return res.status(400).json({ success: false, error: 'Unknown action.' });
  }
}

async function report(req, res, body) {
  const user = await requireAuth(req, res);
  if (!user) return;
  if ((await rateLimitByUser(req, res, 'ROAD_REPORT', user.id, 30, 60)) !== null) return;
  const v = validateReport(body);
  if (!v.ok) return res.status(400).json({ success: false, error: v.error });
  const row = { ...v.value, user_id: user.id, updated_at: new Date().toISOString() };
  try {
    const { error } = await supabase
      .from('road_comfort_reports')
      .upsert(row, { onConflict: 'user_id,osm_way_id,kind' });
    if (error) {
      if (row.kind === 'shoulder' && isMissingShoulderSchema(error)) {
        return res.status(503).json({ success: false, error: 'Shoulder reports aren’t available yet.' });
      }
      throw error;
    }
    const valueCol = VALUE_COLUMN[row.kind];
    const { count, error: countError } = await supabase
      .from('road_comfort_reports')
      .select('id', { count: 'exact', head: true })
      .eq('osm_way_id', row.osm_way_id)
      .eq('kind', row.kind)
      .eq(valueCol, row[valueCol]);
    if (countError) throw countError;
    return res.status(200).json({
      success: true,
      agreeing: count ?? 1,
      threshold: CONSENSUS_THRESHOLD,
    });
  } catch (err) {
    console.error('[road-comfort-reports] report:', err?.message ?? err);
    return res.status(500).json({ success: false, error: "Couldn't save that. Try again in a moment." });
  }
}

async function withdraw(req, res, body) {
  const user = await requireAuth(req, res);
  if (!user) return;
  if ((await rateLimitByUser(req, res, 'ROAD_REPORT', user.id, 30, 60)) !== null) return;
  const osmWayId = Number(body.osmWayId);
  if (!Number.isSafeInteger(osmWayId) || osmWayId <= 0 || !isKind(body.kind)) {
    return res.status(400).json({ success: false, error: 'Unknown road.' });
  }
  try {
    const { error } = await supabase
      .from('road_comfort_reports')
      .delete()
      .eq('user_id', user.id)
      .eq('osm_way_id', osmWayId)
      .eq('kind', body.kind);
    if (error) throw error;
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[road-comfort-reports] withdraw:', err?.message ?? err);
    return res.status(500).json({ success: false, error: "Couldn't undo that. Try again in a moment." });
  }
}

async function forBbox(req, res, body) {
  if ((await rateLimitMiddleware(req, res, 'ROAD_REPORTS_READ', 120, 60)) !== null) return;
  const bbox = parseBbox(body.bbox);
  if (!bbox) return res.status(400).json({ success: false, error: 'Bad area.' });
  const user = await optionalUser(req);
  try {
    const consensusQ = overlapping(
      supabase
        .from('road_comfort_consensus')
        .select('osm_way_id, kind, value, report_count, way_geometry, min_lng, min_lat, max_lng, max_lat'),
      bbox,
    ).limit(MAX_ROWS);
    const ownQ = (columns) =>
      overlapping(
        supabase
          .from('road_comfort_reports')
          .select(`osm_way_id, kind, ${columns}, way_geometry, min_lng, min_lat, max_lng, max_lat`)
          .eq('user_id', user.id),
        bbox,
      ).limit(MAX_ROWS);
    const ownRows = async () => {
      if (!user) return { data: [], error: null };
      const withShoulder = await ownQ('surface, felt, shoulder');
      // Until migration 147 is applied there is no shoulder column.
      if (withShoulder.error && isMissingShoulderSchema(withShoulder.error)) return ownQ('surface, felt');
      return withShoulder;
    };
    const [consensus, own] = await Promise.all([consensusQ, ownRows()]);
    if (consensus.error) throw consensus.error;
    if (own.error) throw own.error;
    return res.status(200).json({
      success: true,
      consensus: (consensus.data ?? []).map((r) => toClient(r, 'consensus')),
      own: (own.data ?? []).map((r) => toClient(r, 'own')),
    });
  } catch (err) {
    console.error('[road-comfort-reports] for_bbox:', err?.message ?? err);
    return res.status(500).json({ success: false, error: "Couldn't load road corrections." });
  }
}

async function reviewQueue(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (!user.email || user.email.toLowerCase() !== ADMIN_EMAIL) {
    return res.status(403).json({ success: false, error: 'Not available on this account' });
  }
  try {
    const { data, error } = await supabase
      .from('road_comfort_consensus')
      .select('osm_way_id, kind, value, report_count, last_reported_at, min_lng, min_lat, max_lng, max_lat')
      // Surfaces and shoulders are things OSM can record; "felt" is ours alone.
      .in('kind', REVIEW_KINDS)
      .order('report_count', { ascending: false })
      .limit(200);
    if (error) throw error;
    return res.status(200).json({
      success: true,
      items: (data ?? []).map((r) => ({
        osmWayId: Number(r.osm_way_id),
        kind: r.kind ?? 'surface',
        value: r.value,
        reportCount: r.report_count,
        lastReportedAt: r.last_reported_at,
        center: [(r.min_lng + r.max_lng) / 2, (r.min_lat + r.max_lat) / 2],
        editUrl: `https://www.openstreetmap.org/edit?way=${Number(r.osm_way_id)}`,
      })),
    });
  } catch (err) {
    console.error('[road-comfort-reports] review_queue:', err?.message ?? err);
    return res.status(500).json({ success: false, error: "Couldn't load the review list." });
  }
}
