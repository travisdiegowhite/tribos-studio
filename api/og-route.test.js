import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ROUTE_ID = '0b8f1c2e-1111-4222-8333-944455556666';
let row = null;

vi.mock('./utils/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    from: () => {
      const c = {
        select: () => c,
        eq: () => c,
        maybeSingle: async () => ({ data: row, error: null }),
        single: async () => ({ data: row, error: null }),
      };
      return c;
    },
    auth: { getUser: vi.fn() },
  }),
}));
vi.mock('./utils/rateLimit.js', () => ({ rateLimitMiddleware: vi.fn(async () => null) }));
vi.mock('./utils/cors.js', () => ({ setupCors: () => false }));
vi.mock('./utils/activation.js', () => ({ completeActivationStep: vi.fn() }));

const { default: handler, buildMapboxStaticRouteUrl } = await import('./og-route.js');

function call(query, method = 'GET') {
  const res = {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    end() { return this; },
  };
  return handler({ method, query, headers: {} }, res).then(() => res);
}

describe('buildMapboxStaticRouteUrl', () => {
  it('builds a 1200x630 outdoors-v12 Mapbox Static URL with Tribos ultramarine stroke', () => {
    const url = buildMapboxStaticRouteUrl('_p~iF~ps|U_ulLnnqC', 'pk.test_token');
    expect(url).toContain('https://api.mapbox.com/styles/v1/mapbox/outdoors-v12/static/');
    expect(url).toContain('path-7+ffffff-0.95(');
    expect(url).toContain('path-4+2b2bff-0.98(');
    expect(url).toContain('/auto/1200x630?padding=72,72,72,72');
    expect(url).toContain('access_token=pk.test_token');
  });

  it('returns null when polyline or token is missing', () => {
    expect(buildMapboxStaticRouteUrl('', 'pk.test')).toBeNull();
    expect(buildMapboxStaticRouteUrl('_p~iF', '')).toBeNull();
  });
});

describe('api/og-route', () => {
  const originalToken = process.env.MAPBOX_ACCESS_TOKEN;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.MAPBOX_ACCESS_TOKEN = 'pk.test_mapbox';
    row = {
      id: ROUTE_ID,
      visibility: 'public',
      is_private: false,
      hide_ends: false,
      thumb_polyline: '_p~iF~ps|U_ulLnnqC',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-105.27, 40.01],
          [-105.28, 40.02],
          [-105.29, 40.03],
        ],
      },
    };
    global.fetch = vi.fn(async () => ({
      ok: true,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
    }));
  });

  afterEach(() => {
    if (originalToken === undefined) delete process.env.MAPBOX_ACCESS_TOKEN;
    else process.env.MAPBOX_ACCESS_TOKEN = originalToken;
    global.fetch = originalFetch;
  });

  it('proxies a 1200x630 PNG with long CDN cache headers for a shared route', async () => {
    const res = await call({ id: ROUTE_ID });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toContain('s-maxage=86400');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const fetchedUrl = global.fetch.mock.calls[0][0];
    expect(fetchedUrl).toContain('access_token=pk.test_mapbox');
    expect(fetchedUrl).toContain('2b2bff');
  });

  it('trims hidden start/end coordinates before building the Mapbox polyline', async () => {
    // Long ~2km straight line where trimming ~300m off each end changes the polyline
    const coords = [];
    for (let i = 0; i <= 20; i += 1) {
      coords.push([-105.27 + i * 0.001, 40.01]);
    }
    row = {
      id: ROUTE_ID,
      visibility: 'unlisted',
      is_private: true,
      hide_ends: true,
      thumb_polyline: 'UNTRIMMED_ORIGINAL_POLYLINE',
      geometry: { type: 'LineString', coordinates: coords },
    };

    const res = await call({ id: ROUTE_ID });
    expect(res.statusCode).toBe(200);
    const fetchedUrl = global.fetch.mock.calls[0][0];
    expect(fetchedUrl).not.toContain('UNTRIMMED_ORIGINAL_POLYLINE');
  });

  it('redirects to fallback OG image for private routes or invalid IDs without calling Mapbox', async () => {
    row = { ...row, visibility: 'private', is_private: true };
    const privateRes = await call({ id: ROUTE_ID });
    expect(privateRes.statusCode).toBe(302);
    expect(privateRes.headers.location).toBe('https://www.tribos.studio/og-image.png');

    const badIdRes = await call({ id: 'not-a-uuid' });
    expect(badIdRes.statusCode).toBe(302);
    expect(badIdRes.headers.location).toBe('https://www.tribos.studio/og-image.png');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects non-GET/HEAD methods with 405', async () => {
    const res = await call({ id: ROUTE_ID }, 'POST');
    expect(res.statusCode).toBe(405);
  });
});
