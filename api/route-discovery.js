// Public route discovery (Phase 3 item 6, migration 143).
//
// POST { action: 'search', center: [lng, lat], radius_km?, sport?, target_km?,
//        surface?, climb?, comfort_level?, limit? }
//      Public routes starting near a place, ranked by comfort and fit
//      (api/utils/discovery/rank.js). Guests allowed. No geometry: rows carry
//      the trimmed thumbnail only, and no owner.
// POST { action: 'collections_near', center, radius_km? }
// POST { action: 'collection_get', collectionId }
//      Public collections (any rider can curate one), or the owner's own.
// POST { action: 'my_collections', routeId? }
// POST { action: 'collection_save' | 'collection_delete' | 'collection_add' |
//        'collection_remove' | 'collection_move' | 'collection_note', … }
//      Owner only.
// POST { action: 'report', targetKind, targetId, reason, note? }
//      3 reports from different riders hide the target from Discover until
//      an admin reviews it.
// POST { action: 'review_queue' } / { action: 'review_resolve', … }  Admin.
//
// Supabase singleton, service role; user_id always comes from the verified
// token. "public" means listed here; "unlisted" (migration 140) never is.

import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { requireAuth } from './utils/auth.js';
import { rateLimitByUser, rateLimitMiddleware } from './utils/rateLimit.js';
import { setupCors } from './utils/cors.js';
import { decodePolyline } from './utils/polylineDecode.js';
import { bboxAround, rankDiscovery } from './utils/discovery/rank.js';

const supabase = getSupabaseAdmin();

export const REPORT_THRESHOLD = 3;
export const REPORT_REASONS = ['unsafe', 'private_place', 'spam', 'inappropriate', 'wrong_info', 'other'];
export const MAX_COLLECTIONS = 50;
export const MAX_ITEMS = 100;
const MAX_RADIUS_KM = 100;
const DEFAULT_RADIUS_KM = 25;
const MAX_CANDIDATES = 300;
const MAX_RESULTS = 30;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'travis@tribos.studio').toLowerCase();

const ROUTE_ROW_COLUMNS =
  'id, user_id, name, description, distance_km, elevation_gain_m, surface_type, sport, route_type, comfort_summary, thumb_polyline, visibility, is_draft, discover_hidden_at, published_at';

const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
const text = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

function isLngLat(p) {
  return Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
}

/** The search request, cleaned, or { error }. */
export function parseSearch(body) {
  const center = Array.isArray(body?.center) ? body.center.map(Number) : null;
  if (!isLngLat(center)) return { error: 'A place to search near is required.' };
  const radius = Number(body.radius_km);
  const radius_km = Number.isFinite(radius) && radius > 0 ? Math.min(radius, MAX_RADIUS_KM) : DEFAULT_RADIUS_KM;
  const target = Number(body.target_km);
  const level = Number(body.comfort_level);
  const limit = Number(body.limit);
  return {
    center,
    radius_km,
    sport: body.sport === 'running' ? 'running' : 'cycling',
    target_km: Number.isFinite(target) && target > 0 && target < 2000 ? target : null,
    surface: ['paved', 'gravel'].includes(body.surface) ? body.surface : 'any',
    climb: ['flat', 'rolling', 'hilly'].includes(body.climb) ? body.climb : 'any',
    comfort_level: Number.isInteger(level) && level >= 1 && level <= 5 ? level : 3,
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_RESULTS) : 20,
  };
}

/** The shown start of a route: the first point of its (trimmed) thumbnail. */
export function thumbStart(thumb) {
  const pts = decodePolyline(thumb);
  return pts.length ? [pts[0][1], pts[0][0]] : null;
}

/** A route as a discovery row: no owner, no geometry, no exact ends. */
function toRow(r) {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? null,
    distance_km: r.distance_km != null ? Number(r.distance_km) : null,
    elevation_gain_m: r.elevation_gain_m ?? null,
    surface: r.surface ?? null,
    climb: r.climb ?? null,
    sport: r.sport ?? 'cycling',
    route_type: r.route_type ?? null,
    comfort: r.comfort ?? null,
    fit: r.fit ?? null,
    distance_away_km: r.distance_away_km ?? null,
    thumb_polyline: r.thumb_polyline ?? null,
  };
}

/** The signed-in user when a valid Bearer token is sent; null for guests. */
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

const isAdmin = (user) => !!user?.email && user.email.toLowerCase() === ADMIN_EMAIL;

export default async function handler(req, res) {
  if (setupCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  const body = req.body ?? {};
  try {
    switch (body.action) {
      case 'search':
        return await search(req, res, body);
      case 'collections_near':
        return await collectionsNear(req, res, body);
      case 'collection_get':
        return await collectionGet(req, res, body);
      case 'my_collections':
        return await withUser(req, res, (u) => myCollections(res, u, body));
      case 'collection_save':
        return await withUser(req, res, (u) => collectionSave(res, u, body));
      case 'collection_delete':
        return await withUser(req, res, (u) => collectionDelete(res, u, body));
      case 'collection_add':
        return await withUser(req, res, (u) => collectionAdd(res, u, body));
      case 'collection_remove':
        return await withUser(req, res, (u) => collectionRemove(res, u, body));
      case 'collection_move':
        return await withUser(req, res, (u) => collectionMove(res, u, body));
      case 'collection_note':
        return await withUser(req, res, (u) => collectionNote(res, u, body));
      case 'report':
        return await report(req, res, body);
      case 'review_queue':
        return await withUser(req, res, (u) => reviewQueue(res, u));
      case 'review_resolve':
        return await withUser(req, res, (u) => reviewResolve(res, u, body));
      default:
        return res.status(400).json({ success: false, error: 'Unknown action.' });
    }
  } catch (error) {
    console.error('[route-discovery]', body.action, error);
    return res.status(500).json({ success: false, error: 'Discovery is unavailable right now.' });
  }
}

async function withUser(req, res, fn) {
  const user = await requireAuth(req, res);
  if (!user) return;
  if ((await rateLimitByUser(req, res, 'DISCOVERY_WRITE', user.id, 240, 60)) !== null) return;
  return fn(user);
}

// ── search ──────────────────────────────────────────────────────────────

async function search(req, res, body) {
  if ((await rateLimitMiddleware(req, res, 'DISCOVERY_SEARCH', 60, 1)) !== null) return;
  const q = parseSearch(body);
  if (q.error) return res.status(400).json({ success: false, error: q.error });
  const b = bboxAround(q.center, q.radius_km);
  const { data, error } = await supabase
    .from('routes')
    .select(ROUTE_ROW_COLUMNS)
    .eq('visibility', 'public')
    .eq('is_draft', false)
    .is('discover_hidden_at', null)
    .eq('sport', q.sport)
    .gte('start_latitude', b.minLat)
    .lte('start_latitude', b.maxLat)
    .gte('start_longitude', b.minLng)
    .lte('start_longitude', b.maxLng)
    .order('published_at', { ascending: false })
    .limit(MAX_CANDIDATES);
  if (error) throw error;
  const candidates = (data ?? []).map((r) => ({ ...r, start: thumbStart(r.thumb_polyline) }));
  const ranked = rankDiscovery(candidates, q)
    .filter((r) => r.distance_away_km == null || r.distance_away_km <= q.radius_km)
    .slice(0, q.limit);
  return res.status(200).json({
    success: true,
    routes: ranked.map(toRow),
    total: candidates.length,
    comfort_level: q.comfort_level,
  });
}

// ── collections ─────────────────────────────────────────────────────────

/** Curator display names by user id. */
async function curatorNames(userIds) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return {};
  const { data } = await supabase.from('user_profiles').select('id, display_name').in('id', ids);
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.display_name || 'A rider']));
}

async function itemCounts(collectionIds) {
  if (!collectionIds.length) return {};
  const { data } = await supabase.from('route_collection_items').select('collection_id').in('collection_id', collectionIds);
  const counts = {};
  for (const r of data ?? []) counts[r.collection_id] = (counts[r.collection_id] ?? 0) + 1;
  return counts;
}

function toCollection(c, names, counts, viewerId) {
  return {
    id: c.id,
    name: c.name,
    description: c.description ?? null,
    visibility: c.visibility,
    curator: names[c.user_id] ?? 'A rider',
    route_count: counts[c.id] ?? 0,
    is_owner: !!viewerId && c.user_id === viewerId,
    hidden: !!c.discover_hidden_at,
    updated_at: c.updated_at,
  };
}

const COLLECTION_COLUMNS = 'id, user_id, name, description, visibility, center_lat, center_lng, discover_hidden_at, updated_at';

async function collectionsNear(req, res, body) {
  if ((await rateLimitMiddleware(req, res, 'DISCOVERY_SEARCH', 60, 1)) !== null) return;
  const q = parseSearch(body);
  if (q.error) return res.status(400).json({ success: false, error: q.error });
  const viewer = await optionalUser(req);
  const b = bboxAround(q.center, q.radius_km);
  const { data, error } = await supabase
    .from('route_collections')
    .select(COLLECTION_COLUMNS)
    .eq('visibility', 'public')
    .is('discover_hidden_at', null)
    .gte('center_lat', b.minLat)
    .lte('center_lat', b.maxLat)
    .gte('center_lng', b.minLng)
    .lte('center_lng', b.maxLng)
    .order('updated_at', { ascending: false })
    .limit(30);
  if (error) throw error;
  const rows = data ?? [];
  const [names, counts] = await Promise.all([curatorNames(rows.map((c) => c.user_id)), itemCounts(rows.map((c) => c.id))]);
  return res.status(200).json({
    success: true,
    collections: rows.map((c) => toCollection(c, names, counts, viewer?.id)).filter((c) => c.route_count > 0),
  });
}

async function ownedCollection(user, collectionId) {
  if (!isUuid(collectionId)) return null;
  const { data } = await supabase
    .from('route_collections')
    .select(COLLECTION_COLUMNS)
    .eq('id', collectionId)
    .eq('user_id', user.id)
    .maybeSingle();
  return data ?? null;
}

async function collectionGet(req, res, body) {
  if ((await rateLimitMiddleware(req, res, 'DISCOVERY_SEARCH', 60, 1)) !== null) return;
  if (!isUuid(body.collectionId)) return res.status(404).json({ success: false, error: 'Collection not found.' });
  const viewer = await optionalUser(req);
  const { data: c, error } = await supabase
    .from('route_collections')
    .select(COLLECTION_COLUMNS)
    .eq('id', body.collectionId)
    .maybeSingle();
  if (error) throw error;
  const isOwner = !!c && !!viewer && c.user_id === viewer.id;
  if (!c || (!isOwner && (c.visibility !== 'public' || c.discover_hidden_at))) {
    return res.status(404).json({ success: false, error: 'Collection not found.' });
  }
  const { data: items } = await supabase
    .from('route_collection_items')
    .select('route_id, position, note')
    .eq('collection_id', c.id)
    .order('position', { ascending: true });
  const ids = (items ?? []).map((i) => i.route_id);
  let routes = [];
  if (ids.length) {
    const { data } = await supabase.from('routes').select(ROUTE_ROW_COLUMNS).in('id', ids);
    routes = data ?? [];
  }
  const byId = Object.fromEntries(routes.map((r) => [r.id, r]));
  const shown = [];
  for (const item of items ?? []) {
    const r = byId[item.route_id];
    if (!r || r.is_draft) continue;
    const listed = r.visibility === 'public' && !r.discover_hidden_at;
    // Other riders see only listed routes; the curator also sees their own
    // routes that aren't public yet (marked so).
    if (!listed && !(isOwner && r.user_id === viewer.id)) continue;
    shown.push({ ...toRow(rankDiscovery([{ ...r, start: thumbStart(r.thumb_polyline) }], { center: null, comfort_level: Number(body.comfort_level) || 3 })[0]), note: item.note ?? null, listed });
  }
  const names = await curatorNames([c.user_id]);
  return res.status(200).json({
    success: true,
    collection: { ...toCollection(c, names, { [c.id]: shown.length }, viewer?.id), routes: shown },
  });
}

async function myCollections(res, user, body) {
  const { data, error } = await supabase
    .from('route_collections')
    .select(COLLECTION_COLUMNS)
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })
    .limit(MAX_COLLECTIONS);
  if (error) throw error;
  const rows = data ?? [];
  const counts = await itemCounts(rows.map((c) => c.id));
  let containing = [];
  if (isUuid(body.routeId) && rows.length) {
    const { data: hits } = await supabase
      .from('route_collection_items')
      .select('collection_id')
      .eq('route_id', body.routeId)
      .in('collection_id', rows.map((c) => c.id));
    containing = (hits ?? []).map((h) => h.collection_id);
  }
  const names = { [user.id]: 'You' };
  return res.status(200).json({
    success: true,
    collections: rows.map((c) => ({ ...toCollection(c, names, counts, user.id), has_route: containing.includes(c.id) })),
  });
}

/** A collection's name/description/visibility from the client, or { error }. */
export function parseCollection(raw) {
  const name = text(raw?.name, 80);
  if (!name) return { error: 'Give the collection a name.' };
  const description = text(raw?.description, 500) || null;
  const visibility = raw?.visibility === 'public' ? 'public' : 'private';
  return { name, description, visibility };
}

async function collectionSave(res, user, body) {
  const v = parseCollection(body.collection);
  if (v.error) return res.status(400).json({ success: false, error: v.error });
  const now = new Date().toISOString();
  if (body.collection?.id) {
    const owned = await ownedCollection(user, body.collection.id);
    if (!owned) return res.status(404).json({ success: false, error: 'Collection not found.' });
    const { data, error } = await supabase
      .from('route_collections')
      .update({ ...v, updated_at: now })
      .eq('id', owned.id)
      .eq('user_id', user.id)
      .select(COLLECTION_COLUMNS)
      .single();
    if (error) throw error;
    return res.status(200).json({ success: true, collection: toCollection(data, { [user.id]: 'You' }, {}, user.id) });
  }
  const { count } = await supabase
    .from('route_collections')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);
  if ((count ?? 0) >= MAX_COLLECTIONS) {
    return res.status(400).json({ success: false, error: `You can keep up to ${MAX_COLLECTIONS} collections.` });
  }
  const { data, error } = await supabase
    .from('route_collections')
    .insert({ ...v, user_id: user.id })
    .select(COLLECTION_COLUMNS)
    .single();
  if (error) throw error;
  return res.status(200).json({ success: true, collection: toCollection(data, { [user.id]: 'You' }, {}, user.id) });
}

async function collectionDelete(res, user, body) {
  const owned = await ownedCollection(user, body.collectionId);
  if (!owned) return res.status(404).json({ success: false, error: 'Collection not found.' });
  const { error } = await supabase.from('route_collections').delete().eq('id', owned.id).eq('user_id', user.id);
  if (error) throw error;
  return res.status(200).json({ success: true });
}

/**
 * Where a collection is, for "collections near here": the mean of its
 * listed routes' shown starts, rounded to ~1 km so one route's start
 * isn't given away.
 */
export function collectionCenter(starts) {
  const pts = starts.filter(isLngLat);
  if (!pts.length) return { center_lat: null, center_lng: null };
  const lng = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return { center_lat: Math.round(lat * 100) / 100, center_lng: Math.round(lng * 100) / 100 };
}

async function refreshCollection(collectionId) {
  const { data: items } = await supabase.from('route_collection_items').select('route_id').eq('collection_id', collectionId);
  const ids = (items ?? []).map((i) => i.route_id);
  let starts = [];
  if (ids.length) {
    const { data } = await supabase.from('routes').select('id, thumb_polyline, visibility').in('id', ids);
    starts = (data ?? []).filter((r) => r.visibility === 'public').map((r) => thumbStart(r.thumb_polyline));
  }
  await supabase
    .from('route_collections')
    .update({ ...collectionCenter(starts), updated_at: new Date().toISOString() })
    .eq('id', collectionId);
}

async function collectionAdd(res, user, body) {
  const owned = await ownedCollection(user, body.collectionId);
  if (!owned) return res.status(404).json({ success: false, error: 'Collection not found.' });
  if (!isUuid(body.routeId)) return res.status(404).json({ success: false, error: 'Route not found.' });
  const { data: route } = await supabase
    .from('routes')
    .select('id, user_id, visibility, is_draft')
    .eq('id', body.routeId)
    .maybeSingle();
  // A public route, or one of the curator's own (shown to others once public).
  if (!route || route.is_draft || (route.visibility !== 'public' && route.user_id !== user.id)) {
    return res.status(404).json({ success: false, error: 'Route not found.' });
  }
  const { data: items } = await supabase
    .from('route_collection_items')
    .select('route_id, position')
    .eq('collection_id', owned.id);
  if ((items ?? []).some((i) => i.route_id === route.id)) return res.status(200).json({ success: true, already: true });
  if ((items ?? []).length >= MAX_ITEMS) {
    return res.status(400).json({ success: false, error: `A collection holds up to ${MAX_ITEMS} routes.` });
  }
  const position = (items ?? []).reduce((m, i) => Math.max(m, i.position ?? 0), -1) + 1;
  const { error } = await supabase
    .from('route_collection_items')
    .insert({ collection_id: owned.id, route_id: route.id, position, note: text(body.note, 200) || null });
  if (error) throw error;
  await refreshCollection(owned.id);
  return res.status(200).json({ success: true });
}

async function collectionRemove(res, user, body) {
  const owned = await ownedCollection(user, body.collectionId);
  if (!owned) return res.status(404).json({ success: false, error: 'Collection not found.' });
  const { error } = await supabase
    .from('route_collection_items')
    .delete()
    .eq('collection_id', owned.id)
    .eq('route_id', body.routeId);
  if (error) throw error;
  await refreshCollection(owned.id);
  return res.status(200).json({ success: true });
}

async function collectionMove(res, user, body) {
  const owned = await ownedCollection(user, body.collectionId);
  if (!owned) return res.status(404).json({ success: false, error: 'Collection not found.' });
  const { data: items } = await supabase
    .from('route_collection_items')
    .select('route_id, position')
    .eq('collection_id', owned.id)
    .order('position', { ascending: true });
  const list = items ?? [];
  const i = list.findIndex((it) => it.route_id === body.routeId);
  const j = body.direction === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return res.status(200).json({ success: true, moved: false });
  // Renumber in order with the two swapped, so equal positions can't stick.
  const order = list.map((it) => it.route_id);
  [order[i], order[j]] = [order[j], order[i]];
  for (let k = 0; k < order.length; k++) {
    const { error } = await supabase
      .from('route_collection_items')
      .update({ position: k })
      .eq('collection_id', owned.id)
      .eq('route_id', order[k]);
    if (error) throw error;
  }
  return res.status(200).json({ success: true, moved: true });
}

async function collectionNote(res, user, body) {
  const owned = await ownedCollection(user, body.collectionId);
  if (!owned) return res.status(404).json({ success: false, error: 'Collection not found.' });
  const { error } = await supabase
    .from('route_collection_items')
    .update({ note: text(body.note, 200) || null })
    .eq('collection_id', owned.id)
    .eq('route_id', body.routeId);
  if (error) throw error;
  return res.status(200).json({ success: true });
}

// ── reports ─────────────────────────────────────────────────────────────

/** A report from the client, or { error }. */
export function parseReport(body) {
  const target_kind = body?.targetKind;
  if (target_kind !== 'route' && target_kind !== 'collection') return { error: 'Unknown report target.' };
  if (!isUuid(body?.targetId)) return { error: 'Unknown report target.' };
  if (!REPORT_REASONS.includes(body?.reason)) return { error: 'Pick a reason.' };
  return { target_kind, target_id: body.targetId, reason: body.reason, note: text(body.note, 300) || null };
}

const TARGET_TABLE = { route: 'routes', collection: 'route_collections' };

async function report(req, res, body) {
  const user = await requireAuth(req, res);
  if (!user) return;
  if ((await rateLimitByUser(req, res, 'CONTENT_REPORT', user.id, 20, 60)) !== null) return;
  const r = parseReport(body);
  if (r.error) return res.status(400).json({ success: false, error: r.error });
  const { data: target } = await supabase
    .from(TARGET_TABLE[r.target_kind])
    .select('id, user_id, visibility, discover_hidden_at')
    .eq('id', r.target_id)
    .maybeSingle();
  // Only things other riders can see can be reported, and not your own.
  const visible = target && (target.visibility === 'public' || (r.target_kind === 'route' && target.visibility === 'unlisted'));
  if (!visible || target.user_id === user.id) {
    return res.status(404).json({ success: false, error: 'Not found.' });
  }
  const { error } = await supabase
    .from('content_reports')
    .upsert(
      { ...r, reporter_id: user.id, created_at: new Date().toISOString(), resolved_at: null, resolution: null },
      { onConflict: 'reporter_id,target_kind,target_id' },
    );
  if (error) throw error;

  const { data: open } = await supabase
    .from('content_reports')
    .select('reporter_id')
    .eq('target_kind', r.target_kind)
    .eq('target_id', r.target_id)
    .is('resolved_at', null);
  const reporters = new Set((open ?? []).map((o) => o.reporter_id)).size;
  let hidden = !!target.discover_hidden_at;
  if (!hidden && reporters >= REPORT_THRESHOLD) {
    const update = { discover_hidden_at: new Date().toISOString() };
    if (r.target_kind === 'route') update.discover_hidden_reason = 'reports';
    const { error: hideError } = await supabase.from(TARGET_TABLE[r.target_kind]).update(update).eq('id', r.target_id);
    if (hideError) throw hideError;
    hidden = true;
  }
  return res.status(200).json({ success: true, hidden });
}

// ── admin ───────────────────────────────────────────────────────────────

async function reviewQueue(res, user) {
  if (!isAdmin(user)) return res.status(403).json({ success: false, error: 'Not available on this account' });
  const { data: reports, error } = await supabase
    .from('content_reports')
    .select('target_kind, target_id, reason, note, created_at')
    .is('resolved_at', null)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw error;
  const groups = new Map();
  for (const r of reports ?? []) {
    const key = `${r.target_kind}:${r.target_id}`;
    const g = groups.get(key) ?? { target_kind: r.target_kind, target_id: r.target_id, count: 0, reasons: {}, notes: [], last_reported_at: r.created_at };
    g.count += 1;
    g.reasons[r.reason] = (g.reasons[r.reason] ?? 0) + 1;
    if (r.note) g.notes.push(r.note);
    groups.set(key, g);
  }
  const list = [...groups.values()];
  for (const kind of ['route', 'collection']) {
    const ids = list.filter((g) => g.target_kind === kind).map((g) => g.target_id);
    if (!ids.length) continue;
    const { data } = await supabase.from(TARGET_TABLE[kind]).select('id, name, discover_hidden_at').in('id', ids);
    const byId = Object.fromEntries((data ?? []).map((t) => [t.id, t]));
    for (const g of list) {
      if (g.target_kind !== kind) continue;
      g.name = byId[g.target_id]?.name ?? '(deleted)';
      g.hidden = !!byId[g.target_id]?.discover_hidden_at;
    }
  }
  list.sort((a, b) => b.count - a.count);
  return res.status(200).json({ success: true, queue: list });
}

async function reviewResolve(res, user, body) {
  if (!isAdmin(user)) return res.status(403).json({ success: false, error: 'Not available on this account' });
  const kind = body.targetKind;
  if (!TARGET_TABLE[kind] || !isUuid(body.targetId)) return res.status(400).json({ success: false, error: 'Unknown target.' });
  if (!['restore', 'keep_hidden', 'hide'].includes(body.decision)) {
    return res.status(400).json({ success: false, error: 'Unknown decision.' });
  }
  const restore = body.decision === 'restore';
  if (restore) {
    const update = { discover_hidden_at: null };
    if (kind === 'route') update.discover_hidden_reason = null;
    const { error } = await supabase.from(TARGET_TABLE[kind]).update(update).eq('id', body.targetId);
    if (error) throw error;
  } else {
    // Hide it if it isn't already (fewer than 3 reports); keep the first time.
    const update = { discover_hidden_at: new Date().toISOString() };
    if (kind === 'route') update.discover_hidden_reason = 'admin';
    const { error } = await supabase
      .from(TARGET_TABLE[kind])
      .update(update)
      .eq('id', body.targetId)
      .is('discover_hidden_at', null);
    if (error) throw error;
  }
  const { error: resolveError } = await supabase
    .from('content_reports')
    .update({ resolved_at: new Date().toISOString(), resolution: restore ? 'dismissed' : 'hidden' })
    .eq('target_kind', kind)
    .eq('target_id', body.targetId)
    .is('resolved_at', null);
  if (resolveError) throw resolveError;
  return res.status(200).json({ success: true });
}
