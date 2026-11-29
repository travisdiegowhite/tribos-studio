import { describe, it, expect, vi, beforeEach } from 'vitest';

// PostgREST stand-in: records inserts and can answer the first with
// "no stages column" (migration 142 unapplied).
const inserts = [];
let missingStagesOnce = false;

function chain(result) {
  const c = {
    select: () => c,
    eq: () => c,
    single: () => Promise.resolve(result()),
    then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
  };
  return c;
}

const supabaseStub = {
  auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } }, error: null })) },
  from: () => ({
    insert: (payload) => {
      inserts.push(payload);
      return chain(() => {
        if (missingStagesOnce && inserts.length === 1) {
          return { data: null, error: { message: "Could not find the 'stages' column of 'routes' in the schema cache" } };
        }
        return { data: { id: 'r1', ...payload }, error: null };
      });
    },
  }),
};

vi.mock('./utils/supabaseAdmin.js', () => ({ getSupabaseAdmin: () => supabaseStub }));
vi.mock('./utils/cors.js', () => ({ setupCors: () => false }));
vi.mock('./utils/activation.js', () => ({ completeActivationStep: vi.fn(async () => {}) }));
vi.mock('./utils/rateLimit.js', () => ({ rateLimitMiddleware: vi.fn(async () => false) }));

const { default: handler, normalizeStages } = await import('./routes.js');

function call(body) {
  const res = {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  return handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body }, res).then(() => res);
}

const GEOMETRY = { type: 'LineString', coordinates: [[-105, 40], [-105.01, 40.01]] };
const PLAN = {
  settings: { mode: 'days', value: 3, overnight: 'lodging' },
  places: [
    { id: 'way/1', name: 'Pine <Lodge>', category: 'lodging', lat: 40, lon: -105, km: 103.25, offRoute_m: 210.4, extra: 'x' },
    { id: 'n2', name: 'Bad', category: 'casino', lat: 40, lon: -105, km: 1, offRoute_m: 1 },
  ],
  failedBreaks: [1, 99, -1],
  overrides: { 0: 98.5, nope: 3 },
  geomKey: 'abc123',
};

beforeEach(() => {
  inserts.length = 0;
  missingStagesOnce = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('normalizeStages', () => {
  it('keeps the valid parts and trims places', () => {
    const s = normalizeStages(PLAN);
    expect(s.settings).toEqual({ mode: 'days', value: 3, overnight: 'lodging' });
    expect(s.places).toHaveLength(1);
    expect(s.places[0]).toEqual({
      id: 'way/1', name: 'Pine <Lodge>', category: 'lodging', lat: 40, lon: -105, km: 103.25, offRoute_m: 210,
      openingHours: null, website: null,
    });
    expect(s.failedBreaks).toEqual([1]);
    expect(s.overrides).toEqual({ 0: 98.5 });
  });

  it('rejects a malformed split', () => {
    expect(normalizeStages(null)).toBeNull();
    expect(normalizeStages({ ...PLAN, settings: { mode: 'weeks', value: 3 } })).toBeNull();
    expect(normalizeStages({ ...PLAN, settings: { mode: 'days', value: -1 } })).toBeNull();
    expect(normalizeStages({ ...PLAN, geomKey: '' })).toBeNull();
  });
});

describe('api/routes save_route — routes.stages (migration 142)', () => {
  it('saves the split with the route', async () => {
    const res = await call({ action: 'save_route', userId: 'u1', routeData: { name: 'Tour', geometry: GEOMETRY, stages: PLAN } });
    expect(res.statusCode).toBe(200);
    expect(inserts[0].stages.places).toHaveLength(1);
  });

  it('clears it with null and leaves it alone when not sent', async () => {
    await call({ action: 'save_route', userId: 'u1', routeData: { name: 'Tour', geometry: GEOMETRY, stages: null } });
    expect(inserts[0].stages).toBeNull();
    await call({ action: 'save_route', userId: 'u1', routeData: { name: 'Tour', geometry: GEOMETRY } });
    expect(inserts[1]).not.toHaveProperty('stages');
  });

  it('still saves where the column is missing', async () => {
    missingStagesOnce = true;
    const res = await call({ action: 'save_route', userId: 'u1', routeData: { name: 'Tour', geometry: GEOMETRY, stages: PLAN } });
    expect(res.statusCode).toBe(200);
    expect(inserts[1]).not.toHaveProperty('stages');
    expect(inserts[1].name).toBe('Tour');
  });
});
