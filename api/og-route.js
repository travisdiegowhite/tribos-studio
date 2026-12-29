/**
 * Dynamic Open Graph route preview image — GET /api/og-route?id=<routeId>
 *
 * Returns a 1200×630 PNG map preview showing the shared route's actual
 * geometry rendered in Tribos ultramarine (#2B2BFF) via Mapbox Static Images
 * (keeping MAPBOX_ACCESS_TOKEN server-side).
 *
 * Security & privacy:
 * - Only public/unlisted routes (isSharedRoute) are served; private routes
 *   redirect to the generic site OG card without leaking existence.
 * - Always passes through `publicView(route, { isOwner: false })` so hidden
 *   start/finish ends (~300m) are trimmed BEFORE encoding the polyline.
 */

import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { rateLimitMiddleware } from './utils/rateLimit.js';
import { isSharedRoute } from './routes.js';
import { publicView } from './utils/routePrivacy.js';
import { encodeThumbPolyline } from './utils/polylineEncode.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FALLBACK_OG_URL = 'https://www.tribos.studio/og-image.png';

/**
 * Build a Mapbox Static Images URL for a 1200×630 social preview card.
 * Pure helper exported for unit testing.
 */
export function buildMapboxStaticRouteUrl(polyline, token) {
  if (!polyline || !token) return null;
  const encodedPath = encodeURIComponent(polyline);
  // White casing underneath + Tribos ultramarine (#2B2BFF) foreground stroke
  const casing = `path-7+ffffff-0.95(${encodedPath})`;
  const route = `path-4+2b2bff-0.98(${encodedPath})`;
  return (
    `https://api.mapbox.com/styles/v1/mapbox/outdoors-v12/static/`
    + `${casing},${route}/auto/1200x630?padding=72,72,72,72&attribution=false&logo=false`
    + `&access_token=${encodeURIComponent(token)}`
  );
}

function redirectFallback(res) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Location', FALLBACK_OG_URL);
  return res.status(302).end();
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const limited = await rateLimitMiddleware(req, res, 'og-route', 120, 1);
  if (limited) return;

  const routeId = typeof req.query?.id === 'string' ? req.query.id.trim() : '';
  if (!UUID_RE.test(routeId)) {
    return redirectFallback(res);
  }

  const mapboxToken = process.env.MAPBOX_ACCESS_TOKEN || process.env.VITE_MAPBOX_TOKEN;
  if (!mapboxToken) {
    return redirectFallback(res);
  }

  try {
    const { data: rawRoute, error } = await getSupabaseAdmin()
      .from('routes')
      .select('id, geometry, thumb_polyline, visibility, is_private, hide_ends')
      .eq('id', routeId)
      .maybeSingle();

    if (error || !rawRoute || !isSharedRoute(rawRoute)) {
      return redirectFallback(res);
    }

    // Enforce start/end privacy trimming before encoding the static map path.
    // Always encode from publicView's trimmed geometry first so legacy or stale
    // thumb_polyline rows can never leak hidden start/finish points.
    const safeRoute = publicView(rawRoute, { isOwner: false });
    const coords = safeRoute?.geometry?.coordinates;
    const polyline = (Array.isArray(coords) && coords.length >= 2 ? encodeThumbPolyline(coords, 60) : null)
      || safeRoute?.thumb_polyline
      || null;

    const staticUrl = buildMapboxStaticRouteUrl(polyline, mapboxToken);
    if (!staticUrl) {
      return redirectFallback(res);
    }

    const upstream = await fetch(staticUrl, {
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) {
      console.warn('[og-route] Mapbox static fetch failed:', upstream.status);
      return redirectFallback(res);
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/png');
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).send(buf);
  } catch (err) {
    console.warn('[og-route] Failed generating preview:', err?.message || err);
    return redirectFallback(res);
  }
}
