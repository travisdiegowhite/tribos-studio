import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny chainable Supabase stand-in that records every call.
const calls = [];
let results = {};
function chain(table) {
  const rec = { table, ops: [] };
  calls.push(rec);
  const c = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          const r = results[table] ?? { data: [], error: null, count: 0 };
          return (resolve, reject) => Promise.resolve(typeof r === 'function' ? r(rec) : r).then(resolve, reject);
        }
        return (...args) => {
          rec.ops.push([prop, ...args]);
          return c;
        };
      },
    },
  );
  return c;
}
const getUser = vi.fn();
vi.mock('./utils/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({ from: (t) => chain(t), auth: { getUser } }),
}));
const requireAuth = vi.fn();
vi.mock('./utils/auth.js', () => ({ requireAuth: (...a) => requireAuth(...a) }));
vi.mock('./utils/rateLimit.js', () => ({
  rateLimitByUser: vi.fn(async () => null),
  rateLimitMiddleware: vi.fn(async () => null),
}));
vi.mock('./utils/cors.js', () => ({ setupCors: () => false }));

const { default: handler, validateReport, parseBbox, CONSENSUS_THRESHOLD } = await import('./road-comfort-reports.js');

const USER = { id: 'u-1', email: 'rider@example.com' };
const LINE = [[-105.27, 40.01], [-105.26, 40.012], [-105.25, 40.015]];

function call(body, headers = {}) {
  const res = {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  return handler({ method: 'POST', body, headers }, res).then(() => res);
}

beforeEach(() => {
  calls.length = 0;
  results = {};
  requireAuth.mockReset().mockResolvedValue(USER);
  getUser.mockReset().mockResolvedValue({ data: { user: USER }, error: null });
});

describe('validateReport', () => {
  it('accepts a surface report and computes the bbox', () => {
    const v = validateReport({ osmWayId: 123, kind: 'surface', value: 'gravel', geometry: LINE });
    expect(v.ok).toBe(true);
    expect(v.value).toMatchObject({ osm_way_id: 123, kind: 'surface', surface: 'gravel', felt: null, min_lng: -105.27, max_lat: 40.015 });
  });

  it('accepts a shoulder report in its own column, and only shoulder reports carry it', () => {
    const v = validateReport({ osmWayId: 7, kind: 'shoulder', value: 'yes', geometry: LINE });
    expect(v.ok).toBe(true);
    expect(v.value).toMatchObject({ kind: 'shoulder', shoulder: 'yes', surface: null, felt: null });
    expect(validateReport({ osmWayId: 7, kind: 'shoulder', value: 'wide', geometry: LINE }).ok).toBe(false);
    const surface = validateReport({ osmWayId: 7, kind: 'surface', value: 'paved', geometry: LINE });
    expect('shoulder' in surface.value).toBe(false);
  });

  it('rejects bad ids, kinds, values and lines', () => {
    expect(validateReport({ osmWayId: -4, kind: 'surface', value: 'gravel', geometry: LINE }).ok).toBe(false);
    expect(validateReport({ osmWayId: 1, kind: 'speed', value: 'gravel', geometry: LINE }).ok).toBe(false);
    expect(validateReport({ osmWayId: 1, kind: 'comfort', value: 'gravel', geometry: LINE }).ok).toBe(false);
    expect(validateReport({ osmWayId: 1, kind: 'surface', value: 'gravel', geometry: [[0, 0]] }).ok).toBe(false);
    expect(validateReport({ osmWayId: 1, kind: 'surface', value: 'gravel', geometry: [[-105, 40], [-104, 40]] }).ok).toBe(false);
    expect(validateReport({ osmWayId: 1, kind: 'surface', value: 'gravel', geometry: [[-105, 40], [500, 40]] }).ok).toBe(false);
  });

  it('parses only small, well-formed read areas', () => {
    expect(parseBbox({ minLng: -105.3, minLat: 40, maxLng: -105.1, maxLat: 40.2 })).not.toBeNull();
    expect(parseBbox({ minLng: -106, minLat: 40, maxLng: -105, maxLat: 40.2 })).toBeNull();
    expect(parseBbox({ minLng: -105, minLat: 40, maxLng: -105.1, maxLat: 40.2 })).toBeNull();
    expect(parseBbox(null)).toBeNull();
  });
});

describe('report', () => {
  it('upserts with the token user, never a body user_id, and returns the agreement count', async () => {
    results.road_comfort_reports = (rec) =>
      rec.ops.some(([op]) => op === 'select') ? { count: 2, error: null } : { data: null, error: null };
    const res = await call({ action: 'report', osmWayId: 9, kind: 'surface', value: 'gravel', geometry: LINE, user_id: 'attacker' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, agreeing: 2, threshold: CONSENSUS_THRESHOLD });
    const upsert = calls.find((c) => c.ops.some(([op]) => op === 'upsert'));
    const [, row, opts] = upsert.ops.find(([op]) => op === 'upsert');
    expect(row.user_id).toBe('u-1');
    expect(opts).toEqual({ onConflict: 'user_id,osm_way_id,kind' });
  });

  it('requires sign-in', async () => {
    requireAuth.mockImplementation(async (_req, res) => {
      res.status(401).json({ error: 'Authentication required' });
      return null;
    });
    const res = await call({ action: 'report', osmWayId: 9, kind: 'surface', value: 'gravel', geometry: LINE });
    expect(res.statusCode).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('counts shoulder agreement on the shoulder column', async () => {
    results.road_comfort_reports = (rec) =>
      rec.ops.some(([op]) => op === 'select') ? { count: 1, error: null } : { data: null, error: null };
    const res = await call({ action: 'report', osmWayId: 9, kind: 'shoulder', value: 'yes', geometry: LINE });
    expect(res.statusCode).toBe(200);
    const count = calls.find((c) => c.ops.some(([op]) => op === 'select'));
    expect(count.ops).toContainEqual(['eq', 'shoulder', 'yes']);
  });

  it('says shoulder reports are not available yet before migration 147', async () => {
    results.road_comfort_reports = { data: null, error: { code: 'PGRST204', message: "Could not find the 'shoulder' column" } };
    const res = await call({ action: 'report', osmWayId: 9, kind: 'shoulder', value: 'no', geometry: LINE });
    expect(res.statusCode).toBe(503);
  });

  it('400s on a bad report', async () => {
    const res = await call({ action: 'report', osmWayId: 9, kind: 'surface', value: 'lava', geometry: LINE });
    expect(res.statusCode).toBe(400);
  });
});

describe('withdraw', () => {
  it('deletes only the rider’s own row', async () => {
    const res = await call({ action: 'withdraw', osmWayId: 9, kind: 'comfort' });
    expect(res.statusCode).toBe(200);
    const del = calls[0];
    expect(del.ops).toContainEqual(['delete']);
    expect(del.ops).toContainEqual(['eq', 'user_id', 'u-1']);
    expect(del.ops).toContainEqual(['eq', 'osm_way_id', 9]);
  });

  it('withdraws a shoulder report', async () => {
    const res = await call({ action: 'withdraw', osmWayId: 9, kind: 'shoulder' });
    expect(res.statusCode).toBe(200);
    expect(calls[0].ops).toContainEqual(['eq', 'kind', 'shoulder']);
  });
});

describe('for_bbox', () => {
  const bbox = { minLng: -105.3, minLat: 40, maxLng: -105.2, maxLat: 40.1 };

  it('returns consensus to guests, without own rows', async () => {
    results.road_comfort_consensus = {
      data: [{ osm_way_id: 9, kind: 'surface', value: 'gravel', report_count: 3, way_geometry: LINE }],
      error: null,
    };
    const res = await call({ action: 'for_bbox', bbox });
    expect(res.statusCode).toBe(200);
    expect(res.body.consensus).toEqual([
      { osmWayId: 9, kind: 'surface', value: 'gravel', reportCount: 3, geometry: LINE, source: 'consensus' },
    ]);
    expect(res.body.own).toEqual([]);
    expect(calls.map((c) => c.table)).toEqual(['road_comfort_consensus']);
  });

  it('adds the signed-in rider’s own reports', async () => {
    results.road_comfort_reports = {
      data: [{ osm_way_id: 9, kind: 'comfort', surface: null, felt: 'harder', way_geometry: LINE }],
      error: null,
    };
    const res = await call({ action: 'for_bbox', bbox }, { authorization: 'Bearer t' });
    expect(res.body.own[0]).toMatchObject({ osmWayId: 9, kind: 'comfort', value: 'harder', source: 'own' });
    const own = calls.find((c) => c.table === 'road_comfort_reports');
    expect(own.ops).toContainEqual(['eq', 'user_id', 'u-1']);
  });

  it('reads own shoulder reports, and still reads the rest before migration 147', async () => {
    results.road_comfort_reports = (rec) =>
      rec.ops.some(([op, cols]) => op === 'select' && String(cols).includes('shoulder'))
        ? { data: null, error: { code: '42703', message: 'column road_comfort_reports.shoulder does not exist' } }
        : { data: [{ osm_way_id: 9, kind: 'surface', surface: 'gravel', felt: null, way_geometry: LINE }], error: null };
    const res = await call({ action: 'for_bbox', bbox }, { authorization: 'Bearer t' });
    expect(res.statusCode).toBe(200);
    expect(res.body.own[0]).toMatchObject({ kind: 'surface', value: 'gravel' });

    results.road_comfort_reports = {
      data: [{ osm_way_id: 9, kind: 'shoulder', surface: null, felt: null, shoulder: 'yes', way_geometry: LINE }],
      error: null,
    };
    const res2 = await call({ action: 'for_bbox', bbox }, { authorization: 'Bearer t' });
    expect(res2.body.own[0]).toMatchObject({ kind: 'shoulder', value: 'yes' });
  });

  it('400s on a missing or huge area', async () => {
    expect((await call({ action: 'for_bbox' })).statusCode).toBe(400);
    expect((await call({ action: 'for_bbox', bbox: { minLng: -110, minLat: 30, maxLng: -100, maxLat: 40 } })).statusCode).toBe(400);
  });
});

describe('review_queue', () => {
  it('is admin only', async () => {
    const res = await call({ action: 'review_queue' });
    expect(res.statusCode).toBe(403);
  });

  it('lists surface consensus with an OSM edit link', async () => {
    requireAuth.mockResolvedValue({ id: 'admin', email: 'travis@tribos.studio' });
    results.road_comfort_consensus = {
      data: [{ osm_way_id: 9, value: 'gravel', report_count: 4, last_reported_at: '2026-11-28', min_lng: -105.27, max_lng: -105.25, min_lat: 40.01, max_lat: 40.015 }],
      error: null,
    };
    const res = await call({ action: 'review_queue' });
    expect(res.statusCode).toBe(200);
    expect(res.body.items[0]).toMatchObject({ osmWayId: 9, value: 'gravel', reportCount: 4, editUrl: 'https://www.openstreetmap.org/edit?way=9' });
  });

  it('lists shoulder consensus too, never "felt"', async () => {
    requireAuth.mockResolvedValue({ id: 'admin', email: 'travis@tribos.studio' });
    results.road_comfort_consensus = {
      data: [{ osm_way_id: 1106844675, kind: 'shoulder', value: 'yes', report_count: 3, last_reported_at: '2026-12-11', min_lng: -105.153, max_lng: -105.153, min_lat: 40.065, max_lat: 40.071 }],
      error: null,
    };
    const res = await call({ action: 'review_queue' });
    expect(res.body.items[0]).toMatchObject({ osmWayId: 1106844675, kind: 'shoulder', value: 'yes' });
    const q = calls.find((c) => c.table === 'road_comfort_consensus');
    expect(q.ops).toContainEqual(['in', 'kind', ['surface', 'shoulder']]);
  });
});
