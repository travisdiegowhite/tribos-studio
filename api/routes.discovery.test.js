import { describe, it, expect, vi, beforeEach } from 'vitest';

// PostgREST stand-in: records every operation; `rows` answers reads by id.
const ops = [];
let rows = {};

function builder(table) {
  const op = { table, kind: 'select', payload: null, eqs: {}, columns: null };
  ops.push(op);
  const result = () => {
    if (op.kind === 'select') {
      const row = rows[op.eqs.id];
      if (!row || (op.eqs.user_id && row.user_id !== op.eqs.user_id)) {
        return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
      }
      return { data: row, error: null };
    }
    return { data: { id: op.eqs.id ?? 'new', ...op.payload }, error: null };
  };
  const c = {
    select: (cols) => { op.columns = cols ?? op.columns; return c; },
    insert: (p) => { op.kind = 'insert'; op.payload = p; return c; },
    update: (p) => { op.kind = 'update'; op.payload = p; return c; },
    eq: (k, v) => { op.eqs[k] = v; return c; },
    single: () => Promise.resolve(result()),
    then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
  };
  return c;
}

const supabaseStub = {
  auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } }, error: null })) },
  from: (t) => builder(t),
};

vi.mock('./utils/supabaseAdmin.js', () => ({ getSupabaseAdmin: () => supabaseStub }));
vi.mock('./utils/cors.js', () => ({ setupCors: () => false }));
vi.mock('./utils/activation.js', () => ({ completeActivationStep: vi.fn(async () => {}) }));
vi.mock('./utils/rateLimit.js', () => ({ rateLimitMiddleware: vi.fn(async () => false) }));

const { default: handler } = await import('./routes.js');

function call(body) {
  const res = {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  return handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body }, res).then(() => res);
}

const COORDS = Array.from({ length: 200 }, (_, i) => [-105, 40 + i * 0.00045]);
const GEOMETRY = { type: 'LineString', coordinates: COORDS };
const PUBLIC_ROUTE = {
  id: 'r9', user_id: 'someone-else', name: 'Loop', visibility: 'public', is_private: false,
  hide_ends: true, geometry: GEOMETRY, start_latitude: 40, start_longitude: -105,
  end_latitude: COORDS[199][1], end_longitude: -105, waypoints: [], published_at: '2026-11-01', discover_hidden_at: null,
};

beforeEach(() => {
  ops.length = 0;
  rows = {};
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('save_route visibility', () => {
  it('re-saving a route no longer makes it private', async () => {
    const res = await call({ action: 'save_route', userId: 'u1', routeData: { id: 'r1', name: 'x', geometry: GEOMETRY } });
    expect(res.statusCode).toBe(200);
    const update = ops.find((o) => o.kind === 'update');
    expect(update.payload).not.toHaveProperty('visibility');
    expect(update.payload).not.toHaveProperty('is_private');
  });

  it('a new route starts private', async () => {
    await call({ action: 'save_route', userId: 'u1', routeData: { name: 'x', geometry: GEOMETRY } });
    const insert = ops.find((o) => o.kind === 'insert');
    expect(insert.payload.visibility).toBe('private');
    expect(insert.payload.is_private).toBe(true);
  });

  it('stores the comfort summary when sent, and clears it with null', async () => {
    await call({
      action: 'save_route', userId: 'u1',
      routeData: { id: 'r1', name: 'x', geometry: GEOMETRY, comfort_summary: { v: 1, levels: { 3: { within_pct: 90, passes: true } } } },
    });
    expect(ops.find((o) => o.kind === 'update').payload.comfort_summary.levels['3']).toEqual({ within_pct: 90, passes: true });
    ops.length = 0;
    await call({ action: 'save_route', userId: 'u1', routeData: { id: 'r1', name: 'x', geometry: GEOMETRY, comfort_summary: null } });
    expect(ops.find((o) => o.kind === 'update').payload.comfort_summary).toBe(null);
  });
});

describe('non-owner reads hide the ends', () => {
  it('get_route trims for another rider and drops moderation fields', async () => {
    rows.r9 = PUBLIC_ROUTE;
    const res = await call({ action: 'get_route', userId: 'u1', routeId: 'r9' });
    expect(res.statusCode).toBe(200);
    const r = res.body.route;
    expect(r.is_owner).toBe(false);
    expect(r.ends_hidden).toBe(true);
    expect(r.geometry.coordinates.length).toBeLessThan(COORDS.length);
    expect(r.user_id).toBeUndefined();
    expect(r.hide_ends).toBeUndefined();
    expect(r.discover_hidden_at).toBeUndefined();
  });

  it('get_route gives the owner the whole line', async () => {
    rows.r9 = { ...PUBLIC_ROUTE, user_id: 'u1' };
    const res = await call({ action: 'get_route', userId: 'u1', routeId: 'r9' });
    expect(res.body.route.geometry.coordinates).toHaveLength(COORDS.length);
    expect(res.body.route.hide_ends).toBe(true);
  });

  it('get_public_route trims', async () => {
    rows.r9 = PUBLIC_ROUTE;
    const res = await call({ action: 'get_public_route', routeId: 'r9' });
    expect(res.body.route.ends_hidden).toBe(true);
    expect(res.body.route.geometry.coordinates.length).toBeLessThan(COORDS.length);
    expect(res.body.route.start_latitude).toBeGreaterThan(40);
  });
});

describe('set_route_visibility', () => {
  it('stamps published_at the first time, with hide_ends and a trimmed thumbnail', async () => {
    rows.r1 = { id: 'r1', user_id: 'u1', geometry: GEOMETRY, hide_ends: true, published_at: null };
    const res = await call({ action: 'set_route_visibility', userId: 'u1', routeId: 'r1', visibility: 'public', hideEnds: false });
    expect(res.statusCode).toBe(200);
    const update = ops.find((o) => o.kind === 'update');
    expect(update.payload.visibility).toBe('public');
    expect(update.payload.is_private).toBe(false);
    expect(update.payload.hide_ends).toBe(false);
    expect(typeof update.payload.published_at).toBe('string');
    expect(update.payload.thumb_polyline).toBeTruthy();
    expect(update.eqs).toEqual({ id: 'r1', user_id: 'u1' });
    expect(res.body.route.hide_ends).toBe(false);
  });

  it('keeps the first published_at', async () => {
    rows.r1 = { id: 'r1', user_id: 'u1', geometry: GEOMETRY, hide_ends: true, published_at: '2026-01-01' };
    await call({ action: 'set_route_visibility', userId: 'u1', routeId: 'r1', visibility: 'public' });
    expect(ops.find((o) => o.kind === 'update').payload).not.toHaveProperty('published_at');
  });

  it("404s on another rider's route", async () => {
    rows.r9 = PUBLIC_ROUTE;
    const res = await call({ action: 'set_route_visibility', userId: 'u1', routeId: 'r9', visibility: 'private' });
    expect(res.statusCode).toBe(404);
    expect(ops.some((o) => o.kind === 'update')).toBe(false);
  });
});
