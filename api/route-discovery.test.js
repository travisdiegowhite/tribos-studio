import { describe, it, expect, vi, beforeEach } from 'vitest';

// In-memory PostgREST stand-in that applies eq / is / gte / lte / in filters.
let db;
let users;
const writes = [];

function query(table) {
  const filters = [];
  let kind = 'select';
  let payload = null;
  let head = false;
  let count = false;
  let order = null;
  let limitN = null;
  let upsertConflict = null;
  const matches = (row) => filters.every((f) => f(row));
  const run = () => {
    const rows = db[table] ?? (db[table] = []);
    if (kind === 'insert') {
      const row = { id: `00000000-0000-4000-9000-${String(rows.length + 1).padStart(12, '0')}`, created_at: 'now', updated_at: 'now', ...payload };
      rows.push(row);
      writes.push({ table, kind, payload });
      return { data: row, error: null };
    }
    if (kind === 'upsert') {
      const keys = upsertConflict.split(',');
      const i = rows.findIndex((r) => keys.every((k) => r[k] === payload[k]));
      if (i >= 0) rows[i] = { ...rows[i], ...payload };
      else rows.push({ id: `${table}-${rows.length + 1}`, ...payload });
      writes.push({ table, kind, payload });
      return { data: null, error: null };
    }
    const hit = rows.filter(matches);
    if (kind === 'update') {
      for (const r of hit) Object.assign(r, payload);
      writes.push({ table, kind, payload, n: hit.length });
      return { data: hit[0] ?? null, error: null };
    }
    if (kind === 'delete') {
      db[table] = rows.filter((r) => !matches(r));
      writes.push({ table, kind, n: hit.length });
      return { data: null, error: null };
    }
    let out = [...hit];
    if (order) out.sort((a, b) => ((a[order.col] ?? 0) > (b[order.col] ?? 0) ? 1 : -1) * (order.asc ? 1 : -1));
    if (limitN != null) out = out.slice(0, limitN);
    if (head) return { data: null, count: out.length, error: null };
    return { data: out, count: count ? out.length : null, error: null };
  };
  const c = {
    select: (_cols, opts) => { if (opts?.head) head = true; if (opts?.count) count = true; return c; },
    insert: (p) => { kind = 'insert'; payload = p; return c; },
    update: (p) => { kind = 'update'; payload = p; return c; },
    upsert: (p, o) => { kind = 'upsert'; payload = p; upsertConflict = o.onConflict; return c; },
    delete: () => { kind = 'delete'; return c; },
    eq: (k, v) => { filters.push((r) => r[k] === v); return c; },
    is: (k, v) => { filters.push((r) => (r[k] ?? null) === v); return c; },
    not: (k, _op, v) => { filters.push((r) => (r[k] ?? null) !== v); return c; },
    gte: (k, v) => { filters.push((r) => r[k] >= v); return c; },
    lte: (k, v) => { filters.push((r) => r[k] <= v); return c; },
    in: (k, vs) => { filters.push((r) => vs.includes(r[k])); return c; },
    order: (col, o) => { order = { col, asc: o?.ascending !== false }; return c; },
    limit: (n) => { limitN = n; return c; },
    single: () => Promise.resolve(run()).then((r) => (Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r)),
    maybeSingle: () => Promise.resolve(run()).then((r) => (Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r)),
    then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
  };
  return c;
}

const supabaseStub = {
  auth: {
    getUser: vi.fn(async (token) => (users[token] ? { data: { user: users[token] }, error: null } : { data: null, error: { message: 'bad' } })),
  },
  from: (t) => query(t),
};

vi.mock('./utils/supabaseAdmin.js', () => ({ getSupabaseAdmin: () => supabaseStub }));
vi.mock('./utils/cors.js', () => ({ setupCors: () => false }));
vi.mock('./utils/rateLimit.js', () => ({
  rateLimitMiddleware: vi.fn(async () => null),
  rateLimitByUser: vi.fn(async () => null),
}));

const { default: handler, parseSearch, collectionCenter, parseReport, REPORT_THRESHOLD } = await import('./route-discovery.js');
const { encodeThumbPolyline } = await import('./utils/polylineEncode.js');

function call(body, token) {
  const res = {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(p) { this.body = p; return this; },
    setHeader() {},
  };
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  return handler({ method: 'POST', headers, body }, res).then(() => res);
}

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const thumb = (lng, lat) => encodeThumbPolyline([[lng, lat], [lng, lat + 0.05]]);
function route(n, over = {}) {
  return {
    id: uuid(n), user_id: 'owner', name: `Route ${n}`, distance_km: 40, elevation_gain_m: 300, surface_type: 'road',
    sport: 'cycling', visibility: 'public', is_draft: false, discover_hidden_at: null, published_at: `2026-11-${10 + n}`,
    start_latitude: 40.01, start_longitude: -105, thumb_polyline: thumb(-105, 40.01),
    comfort_summary: { v: 1, levels: { 3: { within_pct: 90, passes: true } } }, geometry: { secret: true }, user_secret: 'x',
    ...over,
  };
}

beforeEach(() => {
  writes.length = 0;
  users = {
    a: { id: 'rider-a', email: 'a@x' },
    b: { id: 'rider-b', email: 'b@x' },
    c: { id: 'rider-c', email: 'c@x' },
    owner: { id: 'owner', email: 'o@x' },
    admin: { id: 'admin', email: 'travis@tribos.studio' },
  };
  db = {
    routes: [
      route(1),
      route(2, { comfort_summary: null }),
      route(3, { visibility: 'unlisted' }),
      route(4, { discover_hidden_at: 'then' }),
      route(5, { start_latitude: 45, thumb_polyline: thumb(-105, 45) }),
      route(6, { sport: 'running' }),
      route(7, { is_draft: true }),
      route(8, { visibility: 'private', user_id: 'rider-a' }),
    ],
    user_profiles: [{ id: 'rider-a', display_name: 'Boulder Bike Shop' }],
    route_collections: [],
    route_collection_items: [],
    content_reports: [],
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('parseSearch', () => {
  it('needs a place and clamps the rest', () => {
    expect(parseSearch({}).error).toBeTruthy();
    const q = parseSearch({ center: [-105, 40], radius_km: 900, comfort_level: 9, surface: 'sand', limit: 999 });
    expect(q.radius_km).toBe(100);
    expect(q.comfort_level).toBe(3);
    expect(q.surface).toBe('any');
    expect(q.limit).toBe(30);
  });
});

describe('search', () => {
  it('lists only public, listed, nearby routes of the sport, ranked, without owner or geometry', async () => {
    const res = await call({ action: 'search', center: [-105, 40], comfort_level: 3 });
    expect(res.statusCode).toBe(200);
    expect(res.body.routes.map((r) => r.id)).toEqual([uuid(1), uuid(2)]);
    const row = res.body.routes[0];
    expect(row.comfort).toEqual({ level: 3, within_pct: 90, passes: true });
    expect(row).not.toHaveProperty('user_id');
    expect(row).not.toHaveProperty('geometry');
    expect(row).not.toHaveProperty('start_latitude');
    expect(res.body.routes[1].comfort).toBe(null);
  });

  it('is open to guests and finds runs for runners', async () => {
    const res = await call({ action: 'search', center: [-105, 40], sport: 'running' });
    expect(res.body.routes.map((r) => r.id)).toEqual([uuid(6)]);
  });
});

describe('collections', () => {
  async function makeCollection(token = 'a', visibility = 'public') {
    const res = await call({ action: 'collection_save', collection: { name: '  Best   gravel ', visibility } }, token);
    return res.body.collection;
  }

  it('creates, adds a public route, and shows it to others with the curator', async () => {
    const c = await makeCollection();
    expect(c.name).toBe('Best gravel');
    const add = await call({ action: 'collection_add', collectionId: c.id, routeId: uuid(1), note: 'Coffee at the top' }, 'a');
    expect(add.statusCode).toBe(200);
    const stored = db.route_collections[0];
    expect(stored.center_lat).toBe(40.01);
    const got = await call({ action: 'collection_get', collectionId: c.id });
    expect(got.body.collection.curator).toBe('Boulder Bike Shop');
    expect(got.body.collection.routes.map((r) => [r.id, r.note])).toEqual([[uuid(1), 'Coffee at the top']]);
    const near = await call({ action: 'collections_near', center: [-105, 40] });
    expect(near.body.collections.map((x) => x.id)).toEqual([c.id]);
  });

  it("won't add another rider's private route, but the curator's own private one is theirs only", async () => {
    const c = await makeCollection();
    db.routes.push(route(9, { visibility: 'private', user_id: 'rider-b' }));
    expect((await call({ action: 'collection_add', collectionId: c.id, routeId: uuid(9) }, 'a')).statusCode).toBe(404);
    expect((await call({ action: 'collection_add', collectionId: c.id, routeId: uuid(8) }, 'a')).statusCode).toBe(200);
    const asGuest = await call({ action: 'collection_get', collectionId: c.id });
    expect(asGuest.body.collection.routes).toHaveLength(0);
    const asOwner = await call({ action: 'collection_get', collectionId: c.id }, 'a');
    expect(asOwner.body.collection.routes.map((r) => [r.id, r.listed])).toEqual([[uuid(8), false]]);
  });

  it('keeps private collections private and edits owner-only', async () => {
    const c = await makeCollection('a', 'private');
    expect((await call({ action: 'collection_get', collectionId: c.id }, 'b')).statusCode).toBe(404);
    expect((await call({ action: 'collection_add', collectionId: c.id, routeId: uuid(1) }, 'b')).statusCode).toBe(404);
    expect((await call({ action: 'collection_delete', collectionId: c.id }, 'b')).statusCode).toBe(404);
    expect((await call({ action: 'collection_delete', collectionId: c.id }, 'a')).statusCode).toBe(200);
    expect(db.route_collections).toHaveLength(0);
  });

  it('reorders', async () => {
    const c = await makeCollection();
    await call({ action: 'collection_add', collectionId: c.id, routeId: uuid(1) }, 'a');
    await call({ action: 'collection_add', collectionId: c.id, routeId: uuid(2) }, 'a');
    await call({ action: 'collection_move', collectionId: c.id, routeId: uuid(2), direction: 'up' }, 'a');
    const got = await call({ action: 'collection_get', collectionId: c.id });
    expect(got.body.collection.routes.map((r) => r.id)).toEqual([uuid(2), uuid(1)]);
  });

  it('needs sign-in to write', async () => {
    expect((await call({ action: 'collection_save', collection: { name: 'x' } })).statusCode).toBe(401);
  });

  it('rounds the center so one route does not give its start away', () => {
    expect(collectionCenter([[-105.12345, 40.01789]])).toEqual({ center_lat: 40.02, center_lng: -105.12 });
    expect(collectionCenter([])).toEqual({ center_lat: null, center_lng: null });
  });
});

describe('reports', () => {
  it('validates', () => {
    expect(parseReport({ targetKind: 'user', targetId: uuid(1), reason: 'spam' }).error).toBeTruthy();
    expect(parseReport({ targetKind: 'route', targetId: uuid(1), reason: 'nope' }).error).toBeTruthy();
    expect(parseReport({ targetKind: 'route', targetId: uuid(1), reason: 'spam', note: 'x'.repeat(400) }).note).toHaveLength(300);
  });

  it(`hides a route after ${REPORT_THRESHOLD} different riders report it`, async () => {
    const body = { action: 'report', targetKind: 'route', targetId: uuid(1), reason: 'unsafe' };
    expect((await call(body, 'a')).body.hidden).toBe(false);
    expect((await call(body, 'a')).body.hidden).toBe(false); // same rider again counts once
    expect((await call(body, 'b')).body.hidden).toBe(false);
    expect((await call(body, 'c')).body.hidden).toBe(true);
    expect(db.routes[0].discover_hidden_at).toBeTruthy();
    expect(db.routes[0].discover_hidden_reason).toBe('reports');
    const res = await call({ action: 'search', center: [-105, 40] });
    expect(res.body.routes.map((r) => r.id)).toEqual([uuid(2)]);
  });

  it("can't report your own route or a private one", async () => {
    expect((await call({ action: 'report', targetKind: 'route', targetId: uuid(1), reason: 'spam' }, 'owner')).statusCode).toBe(404);
    expect((await call({ action: 'report', targetKind: 'route', targetId: uuid(8), reason: 'spam' }, 'b')).statusCode).toBe(404);
  });

  it('admin queue groups reports and restore brings the route back', async () => {
    for (const t of ['a', 'b', 'c']) await call({ action: 'report', targetKind: 'route', targetId: uuid(1), reason: 'spam' }, t);
    expect((await call({ action: 'review_queue' }, 'a')).statusCode).toBe(403);
    const q = await call({ action: 'review_queue' }, 'admin');
    expect(q.body.queue).toHaveLength(1);
    expect(q.body.queue[0]).toMatchObject({ target_kind: 'route', count: 3, name: 'Route 1', hidden: true, reasons: { spam: 3 } });
    await call({ action: 'review_resolve', targetKind: 'route', targetId: uuid(1), decision: 'restore' }, 'admin');
    expect(db.routes[0].discover_hidden_at).toBe(null);
    expect(db.content_reports.every((r) => r.resolution === 'dismissed')).toBe(true);
    expect((await call({ action: 'review_queue' }, 'admin')).body.queue).toHaveLength(0);
  });

  it('admin hide keeps it out of search', async () => {
    await call({ action: 'review_resolve', targetKind: 'route', targetId: uuid(2), decision: 'hide' }, 'admin');
    expect(db.routes[1].discover_hidden_reason).toBe('admin');
  });
});
