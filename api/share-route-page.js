/**
 * Server-rendered Open Graph + oEmbed discovery page for shared routes.
 *
 * Wired in vercel.json via a User-Agent conditional rewrite on `/r/:routeId`
 * so social link crawlers (Threads, X, iMessage, Slack, Discord, Facebook,
 * Reddit, LinkedIn) and oEmbed discovery parsers get route-specific Open Graph
 * metadata, dynamic 1200×630 map previews (`/api/og-route?id=...`), and the
 * `<link rel="alternate" type="application/json+oembed">` discovery tag — while
 * normal human browsers load the Vite SPA directly.
 */

import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { rateLimitMiddleware } from './utils/rateLimit.js';
import { isSharedRoute } from './routes.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORIGIN = 'https://www.tribos.studio';

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

export function buildRouteMetaDescription(route) {
  const parts = [];
  if (Number.isFinite(Number(route?.distance_km)) && Number(route.distance_km) > 0) {
    const km = Number(route.distance_km);
    const mi = km * 0.621371;
    parts.push(`${mi.toFixed(1)} mi (${km.toFixed(1)} km)`);
  }
  if (Number.isFinite(Number(route?.elevation_gain_m)) && Number(route.elevation_gain_m) > 0) {
    const m = Math.round(Number(route.elevation_gain_m));
    const ft = Math.round(m * 3.28084);
    parts.push(`↑ ${ft.toLocaleString('en-US')} ft (${m} m)`);
  }
  if (route?.surface_type) {
    parts.push(String(route.surface_type));
  }
  const summary = parts.length > 0 ? `${parts.join(' · ')} — ` : '';
  return `${summary}Free GPX, TCX & FIT download on tribos.studio. Routes on roads you'd actually ride.`;
}

export function renderRouteMetaHtml(route, origin = ORIGIN) {
  const title = route?.name ? `${route.name} — tribos.studio` : 'Shared Route — tribos.studio';
  const description = route?.description
    ? `${route.description.slice(0, 140)} · ${buildRouteMetaDescription(route)}`
    : buildRouteMetaDescription(route);
  const canonicalUrl = `${origin}/r/${route.id}`;
  const ogImageUrl = `${origin}/api/og-route?id=${encodeURIComponent(route.id)}`;
  const oembedUrl = `${origin}/api/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <link rel="alternate" type="application/json+oembed" href="${escapeHtml(oembedUrl)}" title="${escapeHtml(title)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="tribos.studio" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${escapeHtml(route?.name || 'Shared route map on tribos.studio')}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
</head>
<body>
  <main>
    <h1>${escapeHtml(route?.name || 'Shared Route')}</h1>
    <p>${escapeHtml(description)}</p>
    <p><a href="${escapeHtml(canonicalUrl)}">Open route on tribos.studio</a></p>
  </main>
</body>
</html>`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const limited = await rateLimitMiddleware(req, res, 'share-route-page', 120, 1);
  if (limited) return;

  const routeId = typeof req.query?.id === 'string' ? req.query.id.trim() : '';
  if (!UUID_RE.test(routeId)) {
    return res.status(404).send('Route not found');
  }

  try {
    const { data: route, error } = await getSupabaseAdmin()
      .from('routes')
      .select('id, name, description, distance_km, elevation_gain_m, surface_type, visibility, is_private')
      .eq('id', routeId)
      .maybeSingle();

    if (error || !route || !isSharedRoute(route)) {
      return res.status(404).send('Route not found');
    }

    const html = renderRouteMetaHtml(route, ORIGIN);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    return res.status(200).send(html);
  } catch (err) {
    console.warn('[share-route-page] Error:', err?.message || err);
    return res.status(500).send('Could not load route metadata');
  }
}
