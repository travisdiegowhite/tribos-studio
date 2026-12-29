import { describe, it, expect, vi, beforeEach } from 'vitest';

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

const { default: handler, renderRouteMetaHtml, escapeHtml } = await import('./share-route-page.js');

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

beforeEach(() => {
  row = {
    id: ROUTE_ID,
    name: 'Lefthand Canyon <Quiet> & "Gravel"',
    description: 'Smooth dirt rollers & quiet tarmac',
    distance_km: 52.4,
    elevation_gain_m: 610,
    surface_type: 'gravel',
    visibility: 'public',
    is_private: false,
  };
});

describe('escapeHtml & renderRouteMetaHtml', () => {
  it('escapes HTML special characters safely', () => {
    expect(escapeHtml(`<script>"&'`)).toBe('&lt;script&gt;&quot;&amp;&#39;');
  });

  it('includes OG image, Twitter card, and oEmbed discovery link', () => {
    const html = renderRouteMetaHtml(row);
    expect(html).toContain('property="og:image" content="https://www.tribos.studio/api/og-route?id=0b8f1c2e-1111-4222-8333-944455556666"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('rel="alternate" type="application/json+oembed"');
    expect(html).toContain('/api/oembed?url=https%3A%2F%2Fwww.tribos.studio%2Fr%2F0b8f1c2e-1111-4222-8333-944455556666&amp;format=json');
    expect(html).toContain('Lefthand Canyon &lt;Quiet&gt; &amp; &quot;Gravel&quot;');
    expect(html).not.toContain('<Quiet>');
  });
});

describe('api/share-route-page', () => {
  it('returns 200 text/html with metadata for a shared route', async () => {
    const res = await call({ id: ROUTE_ID });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toContain('s-maxage=300');
    expect(res.body).toContain('property="og:title"');
    expect(res.body).toContain('Free GPX, TCX &amp; FIT download on tribos.studio');
  });

  it('returns 404 for private routes or invalid route IDs', async () => {
    row = { ...row, visibility: 'private', is_private: true };
    expect((await call({ id: ROUTE_ID })).statusCode).toBe(404);
    expect((await call({ id: 'not-a-uuid' })).statusCode).toBe(404);
  });

  it('rejects non-GET/HEAD requests with 405', async () => {
    expect((await call({ id: ROUTE_ID }, 'POST')).statusCode).toBe(405);
  });
});
