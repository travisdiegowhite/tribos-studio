// Vercel API Route: Routes Management
// Handles CRUD operations for user cycling routes

import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { setupCors } from './utils/cors.js';
import { completeActivationStep } from './utils/activation.js';
import { rateLimitMiddleware } from './utils/rateLimit.js';
import { optionalColumn } from './utils/optionalColumn.js';
import { normalizeRouteTags } from './utils/routeTags.js';
import { normalizeComfortSummary, publicThumbPolyline, publicView } from './utils/routePrivacy.js';

/** Visibility values a rider can set (migration 140 added 'unlisted'). */
const SHAREABLE_VISIBILITY = new Set(['private', 'unlisted', 'public']);

/**
 * Readable through a share link: public, unlisted (link-only, migration 140),
 * or the legacy is_private = false.
 */
export function isSharedRoute(route) {
  return route?.visibility === 'public' || route?.visibility === 'unlisted' || route?.is_private === false;
}

// Initialize Supabase (server-side with service role)
const supabase = getSupabaseAdmin();

// routes.sport (migration 135) is applied by hand: every read and write of it
// retries without the column if it is missing.
const routesSport = optionalColumn('routes', 'sport');
// routes.stages (migration 142): the multi-day split, same fail-soft rule.
const routesStages = optionalColumn('routes', 'stages');
// Discovery columns (migration 143), one group: if any is missing, all are.
const DISCOVERY_COLUMNS = ['hide_ends', 'comfort_summary', 'published_at', 'discover_hidden_at'];
const routesDiscovery = optionalColumn('routes', DISCOVERY_COLUMNS);

/** A write that tolerates any hand-applied column being missing. */
function writeRoute(record, run) {
  return routesDiscovery.write(record, (d) => routesStages.write(d, (r) => routesSport.write(r, run)));
}

/** A read that tolerates any hand-applied column being missing. */
function readRoute(columns, run) {
  return routesDiscovery.select(columns, (d) => routesStages.select(d, (c) => routesSport.select(c, run)));
}

const STAGE_MODES = new Set(['days', 'distance', 'climbing', 'time']);
const STAGE_OVERNIGHT = new Set(['either', 'lodging', 'camping']);
const STAGE_PLACE_CATEGORIES = new Set(['lodging', 'camping', 'groceries', 'water']);
const MAX_STAGE_PLACES = 400;
const MAX_STAGE_BREAKS = 30;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const shortText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : null);

/**
 * The multi-day split a client sent, trimmed to what we store
 * (migration 142), or null when it's malformed.
 */
export function normalizeStages(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const st = raw.settings;
  if (!st || !STAGE_MODES.has(st.mode) || !finite(st.value) || st.value <= 0 || st.value > 100000) return null;
  const overnight = STAGE_OVERNIGHT.has(st.overnight) ? st.overnight : 'either';
  let places = null;
  if (Array.isArray(raw.places)) {
    places = raw.places
      .filter(
        (p) =>
          p &&
          STAGE_PLACE_CATEGORIES.has(p.category) &&
          finite(p.lat) && Math.abs(p.lat) <= 90 &&
          finite(p.lon) && Math.abs(p.lon) <= 180 &&
          finite(p.km) && p.km >= 0 &&
          finite(p.offRoute_m) && p.offRoute_m >= 0,
      )
      .slice(0, MAX_STAGE_PLACES)
      .map((p) => ({
        id: shortText(String(p.id ?? ''), 64) || '',
        name: shortText(p.name, 120) || '',
        category: p.category,
        lat: p.lat,
        lon: p.lon,
        km: Math.round(p.km * 1000) / 1000,
        offRoute_m: Math.round(p.offRoute_m),
        openingHours: shortText(p.openingHours, 200),
        website: shortText(p.website, 300),
      }));
  }
  const failedBreaks = Array.isArray(raw.failedBreaks)
    ? raw.failedBreaks.filter((i) => Number.isInteger(i) && i >= 0 && i < MAX_STAGE_BREAKS).slice(0, MAX_STAGE_BREAKS)
    : [];
  const overrides = {};
  if (raw.overrides && typeof raw.overrides === 'object') {
    for (const [k, v] of Object.entries(raw.overrides).slice(0, MAX_STAGE_BREAKS)) {
      const i = Number(k);
      if (Number.isInteger(i) && i >= 0 && i < MAX_STAGE_BREAKS && finite(v) && v >= 0) overrides[String(i)] = v;
    }
  }
  const geomKey = shortText(raw.geomKey, 64);
  if (!geomKey) return null;
  return { settings: { mode: st.mode, value: st.value, overnight }, places, failedBreaks, overrides, geomKey };
}

const RUN_SURFACES = new Set(['run', 'trail_run']);

/** 'running' for a run, else 'cycling'. A run profile in surface_type also means a run. */
function sportOfRoute(routeData) {
  if (routeData?.sport === 'running' || routeData?.sport === 'cycling') return routeData.sport;
  return RUN_SURFACES.has(routeData?.surface_type) ? 'running' : 'cycling';
}

/** Rows read without the column still carry a sport. */
function withSport(row) {
  return row ? { ...row, sport: sportOfRoute(row) } : row;
}

/**
 * Extract and validate user from Authorization header
 * Returns user object or null if not authenticated
 */
async function getUserFromAuthHeader(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.substring(7);
  const { data: { user }, error } = await supabase.auth.getUser(token);

  if (error || !user) {
    console.error('Auth token validation failed:', error?.message);
    return null;
  }

  return user;
}

/**
 * Validate that authenticated user matches the requested userId
 * Returns error response if validation fails, null if valid
 */
async function validateUserAccess(req, res, requestedUserId) {
  const authUser = await getUserFromAuthHeader(req);

  if (!authUser) {
    // Authentication required - reject unauthenticated requests
    return res.status(401).json({
      error: 'Authentication required',
      message: 'Please sign in to access routes'
    });
  }

  if (authUser.id !== requestedUserId) {
    console.error(`🚨 User ID mismatch: auth user ${authUser.id} requested data for ${requestedUserId}`);
    return res.status(403).json({
      error: 'Forbidden',
      message: 'You can only access your own data'
    });
  }

  return null; // Validation passed
}

export default async function handler(req, res) {
  // Handle CORS
  if (setupCors(req, res)) {
    return; // Was an OPTIONS request, already handled
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { action, userId, routeId, routeData, visibility, tags, hideEnds, comfortSummary } = req.body;

    // Unauthenticated read of an explicitly shared route (public share
    // links). IP rate-limited since there's no user to scope by.
    if (action === 'get_public_route') {
      const limited = await rateLimitMiddleware(req, res, 'public-route', 60, 1);
      if (limited) return;
      return await getPublicRoute(req, res, routeId);
    }

    if (!userId) {
      return res.status(400).json({ error: 'userId required' });
    }

    // Validate that authenticated user matches requested userId
    const validationError = await validateUserAccess(req, res, userId);
    if (validationError) {
      return; // Response already sent
    }

    switch (action) {
      case 'save_route':
        return await saveRoute(req, res, userId, routeData);

      case 'list_routes':
        return await listRoutes(req, res, userId);

      case 'get_route':
        return await getRoute(req, res, userId, routeId);

      case 'delete_route':
        return await deleteRoute(req, res, userId, routeId);

      case 'set_route_visibility':
        return await setRouteVisibility(req, res, userId, routeId, visibility, { hideEnds, comfortSummary });

      case 'set_route_tags':
        return await setRouteTags(req, res, userId, routeId, tags);

      case 'save_draft':
        return await saveDraft(req, res, userId, routeData);

      case 'get_draft':
        return await getDraft(req, res, userId);

      case 'delete_draft':
        return await deleteDraft(req, res, userId);

      default:
        return res.status(400).json({ error: 'Invalid action' });
    }

  } catch (error) {
    console.error('Routes API error:', error);
    return res.status(500).json({
      error: 'Failed to process request',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
}

/**
 * Save a new route or update existing
 */
async function saveRoute(req, res, userId, routeData) {
  if (!routeData) {
    return res.status(400).json({ error: 'routeData required' });
  }

  if (!routeData.name || !routeData.geometry) {
    return res.status(400).json({ error: 'Route name and geometry are required' });
  }

  try {
    // Extract start/end coordinates from geometry
    const coordinates = routeData.geometry?.coordinates || [];
    const startCoord = coordinates[0];
    const endCoord = coordinates[coordinates.length - 1];

    const routeRecord = {
      user_id: userId,
      name: routeData.name,
      description: routeData.description || null,
      distance_km: routeData.distance_km || null,
      elevation_gain_m: routeData.elevation_gain_m || null,
      elevation_loss_m: routeData.elevation_loss_m || null,
      estimated_duration_minutes: routeData.estimated_duration_minutes || null,
      geometry: routeData.geometry,
      waypoints: routeData.waypoints || null,
      start_latitude: startCoord ? startCoord[1] : null,
      start_longitude: startCoord ? startCoord[0] : null,
      end_latitude: endCoord ? endCoord[1] : null,
      end_longitude: endCoord ? endCoord[0] : null,
      route_type: routeData.route_type || 'loop',
      difficulty_rating: routeData.difficulty_rating || null,
      training_goal: routeData.training_goal || null,
      surface_type: routeData.surface_type || null,
      sport: sportOfRoute(routeData),
      generated_by: routeData.generated_by || 'manual',
      ai_prompt: routeData.ai_prompt || null,
      ai_suggestions: routeData.ai_suggestions || null,
      thumb_polyline: publicThumbPolyline(coordinates, routeData.hide_ends !== false),
      updated_at: new Date().toISOString()
    };
    // Visibility only when the caller sends it. Writing the defaults here
    // made every re-save of a shared route private again (the builder never
    // sends visibility). A new route starts private.
    if (routeData.visibility !== undefined && SHAREABLE_VISIBILITY.has(routeData.visibility)) {
      routeRecord.visibility = routeData.visibility;
      routeRecord.is_private = routeData.visibility !== 'public';
    } else if (routeData.is_private !== undefined) {
      routeRecord.is_private = routeData.is_private !== false;
    } else if (!routeData.id) {
      routeRecord.visibility = 'private';
      routeRecord.is_private = true;
    }
    if (typeof routeData.hide_ends === 'boolean') routeRecord.hide_ends = routeData.hide_ends;
    // The owner's comfort check (migration 143), when the caller sends one.
    // The route builder always does (null when it has no road data), so an
    // edit never keeps a check made for the old line.
    if ('comfort_summary' in routeData) {
      routeRecord.comfort_summary = normalizeComfortSummary(routeData.comfort_summary);
    }
    // Tags are written only when the caller sends them. The route builder
    // never does, and writing `routeData.tags || null` here wiped a route's
    // collections on every re-save.
    if (Array.isArray(routeData.tags)) {
      routeRecord.tags = normalizeRouteTags(routeData.tags);
    }
    // The multi-day split, like tags, only when the caller sends it: null
    // clears it; a malformed one is ignored rather than failing the save.
    if (routeData.stages === null) {
      routeRecord.stages = null;
    } else if (routeData.stages !== undefined) {
      const stages = normalizeStages(routeData.stages);
      if (stages) routeRecord.stages = stages;
    }

    let result;

    if (routeData.id) {
      // Update existing route
      const { data, error } = await writeRoute(routeRecord, (record) =>
        supabase
          .from('routes')
          .update(record)
          .eq('id', routeData.id)
          .eq('user_id', userId) // Ensure user owns this route
          .select()
          .single(),
      );

      if (error) throw error;
      result = data;
      console.log(`✅ Updated route: ${result.id}`);
    } else {
      // Insert new route
      const { data, error } = await writeRoute(routeRecord, (record) =>
        supabase
          .from('routes')
          .insert(record)
          .select()
          .single(),
      );

      if (error) throw error;
      result = data;
      console.log(`✅ Created route: ${result.id}`);

      // Track activation step for first route
      await completeActivationStep(supabase, userId, 'first_route').catch(() => {});
    }

    return res.status(200).json({
      success: true,
      route: withSport(result)
    });

  } catch (error) {
    console.error('Save route error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * List user's routes
 */
async function listRoutes(req, res, userId) {
  try {
    const { data: routes, error } = await routesSport.select(
      `id, name, description, distance_km, elevation_gain_m, estimated_duration_minutes,
        route_type, training_goal, surface_type, sport, generated_by, is_private,
        thumb_polyline, created_at, updated_at, start_latitude, start_longitude, tags`,
      (columns) =>
        supabase
          .from('routes')
          .select(columns)
          .eq('user_id', userId)
          .eq('is_draft', false)
          .order('updated_at', { ascending: false }),
    );

    if (error) throw error;

    return res.status(200).json({
      success: true,
      routes: (routes || []).map(withSport),
      count: routes?.length || 0
    });

  } catch (error) {
    console.error('List routes error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Get a single route with full details.
 * Owners can always read their routes; other authenticated users can read
 * a route only when it has been shared (visibility 'public' / not private).
 * Non-shared routes return 404 rather than 403 so route ids can't be probed.
 */
async function getRoute(req, res, userId, routeId) {
  if (!routeId) {
    return res.status(400).json({ error: 'routeId required' });
  }

  try {
    const { data: route, error } = await routesSport.select(
      `id, user_id, name, description,
        distance_km, elevation_gain_m, elevation_loss_m, estimated_duration_minutes,
        geometry, waypoints,
        start_latitude, start_longitude, end_latitude, end_longitude,
        route_type, difficulty_rating, training_goal, surface_type, sport,
        generated_by, is_private, visibility, stages,
        hide_ends, comfort_summary, published_at, discover_hidden_at,
        created_at, updated_at`,
      (columns) => readRoute(columns, (c) => supabase.from('routes').select(c).eq('id', routeId).single()),
    );

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ error: 'Route not found' });
      }
      throw error;
    }

    const isOwner = route.user_id === userId;
    const isShared = isSharedRoute(route);
    if (!isOwner && !isShared) {
      return res.status(404).json({ error: 'Route not found' });
    }

    const { user_id: _ownerId, ...routePayload } = route;
    // Owners keep everything (hide_ends included, for the share control);
    // anyone else gets the trimmed view and none of the moderation fields.
    let payload;
    if (isOwner) {
      payload = { ...routePayload, ends_hidden: false };
    } else {
      const { discover_hidden_at: _h, published_at: _p, ...shown } = publicView(routePayload, { isOwner: false });
      payload = shown;
    }

    return res.status(200).json({
      success: true,
      route: { ...withSport(payload), is_owner: isOwner }
    });

  } catch (error) {
    console.error('Get route error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Unauthenticated read of a shared route. Only routes explicitly marked
 * public are returned; anything else is a 404 so route ids can't be probed.
 * The owner's user_id is never included in the payload.
 */
async function getPublicRoute(req, res, routeId) {
  if (!routeId) {
    return res.status(400).json({ error: 'routeId required' });
  }

  try {
    const { data: route, error } = await routesSport.select(
      `id, name, description,
        distance_km, elevation_gain_m, elevation_loss_m, estimated_duration_minutes,
        geometry,
        start_latitude, start_longitude, end_latitude, end_longitude,
        route_type, difficulty_rating, training_goal, surface_type, sport,
        is_private, visibility, hide_ends, comfort_summary, created_at, updated_at`,
      (columns) => readRoute(columns, (c) => supabase.from('routes').select(c).eq('id', routeId).single()),
    );

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ error: 'Route not found' });
      }
      throw error;
    }

    const isShared = isSharedRoute(route);
    if (!isShared) {
      return res.status(404).json({ error: 'Route not found' });
    }

    return res.status(200).json({ success: true, route: withSport(publicView(route, { isOwner: false })) });

  } catch (error) {
    console.error('Get public route error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Set a route's visibility ('private' | 'unlisted' | 'public'). Owner only:
 * the user_id filter is the security boundary.
 * Dual-writes the legacy is_private flag so both readers stay consistent.
 *
 * Also takes (migration 143) `hide_ends` (hide the first and last 300 m from
 * other riders) and `comfort_summary` (the owner's comfort check, so Discover
 * can rank it), and stamps `published_at` the first time a route goes public.
 */
async function setRouteVisibility(req, res, userId, routeId, visibility, extras = {}) {
  if (!routeId) {
    return res.status(400).json({ error: 'routeId required' });
  }
  if (!SHAREABLE_VISIBILITY.has(visibility)) {
    return res.status(400).json({ error: "visibility must be 'private', 'unlisted' or 'public'" });
  }

  try {
    const { data: current, error: readError } = await readRoute(
      'id, geometry, hide_ends, published_at',
      (c) => supabase.from('routes').select(c).eq('id', routeId).eq('user_id', userId).single(),
    );
    if (readError) {
      if (readError.code === 'PGRST116') {
        return res.status(404).json({ error: 'Route not found' });
      }
      throw readError;
    }

    const update = {
      visibility,
      // Unlisted is readable by link but not public: legacy readers that
      // look only at is_private keep treating it as not public.
      is_private: visibility !== 'public',
      updated_at: new Date().toISOString(),
    };
    const hideEnds = typeof extras.hideEnds === 'boolean' ? extras.hideEnds : current?.hide_ends !== false;
    if (typeof extras.hideEnds === 'boolean') update.hide_ends = extras.hideEnds;
    const coords = current?.geometry?.coordinates;
    if (Array.isArray(coords)) update.thumb_polyline = publicThumbPolyline(coords, hideEnds);
    if (extras.comfortSummary !== undefined) {
      update.comfort_summary = normalizeComfortSummary(extras.comfortSummary);
    }
    if (visibility === 'public' && !current?.published_at) update.published_at = new Date().toISOString();

    const { data: route, error } = await writeRoute(update, (record) =>
      supabase
        .from('routes')
        .update(record)
        .eq('id', routeId)
        .eq('user_id', userId)
        .select('id, visibility, is_private')
        .single(),
    );

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ error: 'Route not found' });
      }
      throw error;
    }

    return res.status(200).json({
      success: true,
      route: { ...route, hide_ends: hideEnds },
    });

  } catch (error) {
    console.error('Set route visibility error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Set a route's tags (its collections in the library). Owner only: the
 * user_id filter is the security boundary, as for visibility.
 */
async function setRouteTags(req, res, userId, routeId, tags) {
  if (!routeId) {
    return res.status(400).json({ error: 'routeId required' });
  }
  if (!Array.isArray(tags)) {
    return res.status(400).json({ error: 'tags must be an array' });
  }

  try {
    const { data: route, error } = await supabase
      .from('routes')
      .update({ tags: normalizeRouteTags(tags), updated_at: new Date().toISOString() })
      .eq('id', routeId)
      .eq('user_id', userId)
      .select('id, tags')
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ error: 'Route not found' });
      }
      throw error;
    }

    return res.status(200).json({ success: true, route });
  } catch (error) {
    console.error('Set route tags error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Autosave the user's single in-progress draft (migration 103). Update-then-
 * insert rather than upsert: the one-draft-per-user constraint is a partial
 * unique index, which PostgREST's on_conflict can't target.
 */
async function saveDraft(req, res, userId, routeData) {
  if (!routeData || !routeData.geometry) {
    return res.status(400).json({ error: 'routeData with geometry required' });
  }

  try {
    const coordinates = routeData.geometry?.coordinates || [];
    const startCoord = coordinates[0];
    const endCoord = coordinates[coordinates.length - 1];

    const draftRecord = {
      user_id: userId,
      name: routeData.name || 'Unsaved draft',
      description: routeData.description || null,
      distance_km: routeData.distance_km || null,
      elevation_gain_m: routeData.elevation_gain_m || null,
      estimated_duration_minutes: routeData.estimated_duration_minutes || null,
      geometry: routeData.geometry,
      waypoints: routeData.waypoints || null,
      start_latitude: startCoord ? startCoord[1] : null,
      start_longitude: startCoord ? startCoord[0] : null,
      end_latitude: endCoord ? endCoord[1] : null,
      end_longitude: endCoord ? endCoord[0] : null,
      route_type: routeData.route_type || 'loop',
      training_goal: routeData.training_goal || null,
      surface_type: routeData.surface_type || null,
      sport: sportOfRoute(routeData),
      generated_by: routeData.generated_by || 'rb2',
      is_draft: true,
      is_private: true,
      visibility: 'private',
      updated_at: new Date().toISOString()
    };

    const { data: updated, error: updateError } = await routesSport.write(draftRecord, (record) =>
      supabase
        .from('routes')
        .update(record)
        .eq('user_id', userId)
        .eq('is_draft', true)
        .select('id, updated_at'),
    );

    if (updateError) throw updateError;

    if (updated && updated.length > 0) {
      return res.status(200).json({ success: true, draft: updated[0] });
    }

    const { data: inserted, error: insertError } = await routesSport.write(draftRecord, (record) =>
      supabase
        .from('routes')
        .insert(record)
        .select('id, updated_at')
        .single(),
    );

    if (insertError) throw insertError;

    return res.status(200).json({ success: true, draft: inserted });

  } catch (error) {
    console.error('Save draft error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Fetch the user's draft, if any. Returns { draft: null } rather than 404 so
 * the client can treat "no draft" as a normal outcome.
 */
async function getDraft(req, res, userId) {
  try {
    const { data: draft, error } = await routesSport.select(
      `id, name, description,
        distance_km, elevation_gain_m, estimated_duration_minutes,
        geometry, waypoints, route_type, training_goal, surface_type, sport,
        generated_by, updated_at`,
      (columns) =>
        supabase
          .from('routes')
          .select(columns)
          .eq('user_id', userId)
          .eq('is_draft', true)
          .maybeSingle(),
    );

    if (error) throw error;

    return res.status(200).json({ success: true, draft: draft ? withSport(draft) : null });

  } catch (error) {
    console.error('Get draft error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Delete the user's draft (after a manual save supersedes it, or on clear).
 */
async function deleteDraft(req, res, userId) {
  try {
    const { error } = await supabase
      .from('routes')
      .delete()
      .eq('user_id', userId)
      .eq('is_draft', true);

    if (error) throw error;

    return res.status(200).json({ success: true });

  } catch (error) {
    console.error('Delete draft error:', error);
    return res.status(500).json({ error: error.message });
  }
}

/**
 * Delete a route
 */
async function deleteRoute(req, res, userId, routeId) {
  if (!routeId) {
    return res.status(400).json({ error: 'routeId required' });
  }

  try {
    const { error } = await supabase
      .from('routes')
      .delete()
      .eq('id', routeId)
      .eq('user_id', userId);

    if (error) throw error;

    console.log(`🗑️ Deleted route: ${routeId}`);

    return res.status(200).json({
      success: true,
      deleted: routeId
    });

  } catch (error) {
    console.error('Delete route error:', error);
    return res.status(500).json({ error: error.message });
  }
}
