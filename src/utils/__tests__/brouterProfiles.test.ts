import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  TEMPLATES,
  renderProfile,
  renderTribosProfile,
  tribosParamsFor,
  brouterElevationParams,
  ensureProfileId,
  forgetProfileId,
  clearProfileIdCache,
} from '../brouterProfiles';
import { fnv1a32 } from '../stableHash';

const SERVER = 'https://brouter.example';

function okResponse(profileid: string) {
  return { ok: true, status: 200, json: async () => ({ profileid }) } as unknown as Response;
}

beforeEach(() => {
  clearProfileIdCache();
});

describe('templates', () => {
  it('ship the Tribos parameter lines, the comfort penalty and the tags the scorers want', () => {
    for (const text of Object.values(TEMPLATES)) {
      expect(text).toMatch(/^assign comfort_level = \d\s+# %comfort_level%/m);
      expect(text).toMatch(/^assign\s+consider_elevation\s*=\s*true\s+# %consider_elevation%/m);
      expect(text).toMatch(/^assign\s+uphillcost\s*=\s*\d+\s+# %uphillcost%/m);
      expect(text).toMatch(/^assign\s+downhillcost\s*=\s*\d+\s+# %downhillcost%/m);
      expect(text).toMatch(/add tribos_comfort_penalty/);
      // Closed to bikes is prohibitive, not "walk your bike".
      expect(text).toMatch(/else if or bicycle=no\|private\|use_sidepath .* then 10000/);
      expect(text).not.toMatch(/traffic_tolerance/);
      for (const tag of ['maxspeed=', 'lanes=', 'shoulder=', 'lit=', 'cycleway:right=']) expect(text).toContain(tag);
    }
    expect(TEMPLATES.gravel).toMatch(/^assign gravel_target = [\d.]+\s+# %gravel_target%/m);
    expect(TEMPLATES.road).not.toMatch(/%gravel_target%/);
    expect(TEMPLATES.road).toMatch(/^assign\s+avoid_unpaved\s*=\s*false\s+# %avoid_unpaved%/m);
    expect(TEMPLATES.road).toMatch(/add tribos_unpaved_penalty/);
  });
});

describe('renderProfile', () => {
  it('rewrites only the parameter lines and leaves every other byte alone', () => {
    const out = renderProfile(TEMPLATES.gravel, { comfort_level: 5, gravel_target: 0.8 });
    const before = TEMPLATES.gravel.split('\n');
    const after = out.split('\n');
    expect(after.length).toBe(before.length);
    const changed = before.map((l, i) => (l === after[i] ? null : i)).filter((i) => i !== null);
    expect(changed.length).toBe(2);
    for (const i of changed as number[]) expect(before[i]).toMatch(/# %(comfort_level|gravel_target)%/);
    expect(out).toMatch(/^assign comfort_level = 5\s+# %comfort_level%/m);
    expect(out).toMatch(/^assign gravel_target = 0\.8\s+# %gravel_target%/m);
  });

  it('ignores unknown parameters and keeps the trailing comment intact', () => {
    const tpl = 'assign a = 1 # %a% | doc | number\nassign b = 2\n';
    expect(renderProfile(tpl, { a: 3, zzz: 9 })).toBe('assign a = 3 # %a% | doc | number\nassign b = 2\n');
  });
});

describe('brouterElevationParams', () => {
  it('returns empty object when unset or neutral so default cache keys stay unchanged', () => {
    expect(brouterElevationParams(null)).toEqual({});
    expect(brouterElevationParams(undefined)).toEqual({});
    expect(brouterElevationParams(Number.NaN)).toEqual({});
    expect(brouterElevationParams(0.5)).toEqual({});
    expect(brouterElevationParams(0.45)).toEqual({});
    expect(brouterElevationParams(0.55)).toEqual({});
  });

  it('maps flat preferences (useHills <= 0.4) to positive uphillcost and elevated downhillcost', () => {
    expect(brouterElevationParams(0)).toEqual({
      consider_elevation: true,
      uphillcost: 160,
      downhillcost: 100,
    });
    expect(brouterElevationParams(0.25)).toEqual({
      consider_elevation: true,
      uphillcost: 80,
      downhillcost: 80,
    });
    expect(brouterElevationParams(0.4)).toEqual({
      consider_elevation: true,
      uphillcost: 32,
      downhillcost: 68,
    });
  });

  it('maps hilly preferences (useHills >= 0.6) to consider_elevation=false and zero hill cost', () => {
    expect(brouterElevationParams(0.6)).toEqual({
      consider_elevation: false,
      uphillcost: 0,
      downhillcost: 0,
    });
    expect(brouterElevationParams(1)).toEqual({
      consider_elevation: false,
      uphillcost: 0,
      downhillcost: 0,
    });
  });
});

describe('tribosParamsFor', () => {
  it('maps the legacy setting to Comfort levels (low→2, medium→3, high→4)', () => {
    expect(tribosParamsFor({ trafficTolerance: 'low' }).comfort_level).toBe(2);
    expect(tribosParamsFor({ trafficTolerance: 'medium' }).comfort_level).toBe(3);
    expect(tribosParamsFor({ trafficTolerance: 'high' }).comfort_level).toBe(4);
    expect(tribosParamsFor({}).comfort_level).toBe(3);
  });

  it('a Comfort level wins over the legacy setting', () => {
    expect(tribosParamsFor({ comfortLevel: 1, trafficTolerance: 'high' }).comfort_level).toBe(1);
    expect(tribosParamsFor({ comfortLevel: 9 }).comfort_level).toBe(3);
  });

  it('picks the gravel template for unpaved surfaces with a 0–1 target', () => {
    expect(tribosParamsFor({ surface: 'road', trafficTolerance: 'low' })).toEqual({ template: 'road', comfort_level: 2 });
    expect(tribosParamsFor({ surface: null })).toEqual({ template: 'road', comfort_level: 3 });
    expect(tribosParamsFor({ surface: 'gravel', trafficTolerance: 'high', gravelTargetPct: 70 })).toEqual({
      template: 'gravel',
      comfort_level: 4,
      gravel_target: 0.7,
    });
    expect(tribosParamsFor({ surface: 'mixed' }).gravel_target).toBe(0.5);
    expect(tribosParamsFor({ surface: 'gravel', gravelTargetPct: 250 }).gravel_target).toBe(1);
    expect(tribosParamsFor({ surface: 'gravel', gravelTargetPct: Number.NaN }).gravel_target).toBe(0.5);
  });

  it('wires avoidUnpaved on road only and maps useHills into elevation params', () => {
    const roadFlat = tribosParamsFor({
      surface: 'road',
      comfortLevel: 2,
      avoidMainRoads: true,
      avoidUnpaved: true,
      useHills: 0.1,
    });
    expect(roadFlat).toEqual({
      template: 'road',
      comfort_level: 2,
      avoid_unsafe: true,
      avoid_unpaved: true,
      consider_elevation: true,
      uphillcost: 128,
      downhillcost: 92,
    });

    const rendered = renderTribosProfile(roadFlat);
    expect(rendered).toMatch(/^assign\s+avoid_unsafe\s*=\s*true\s+# %avoid_unsafe%/m);
    expect(rendered).toMatch(/^assign\s+avoid_unpaved\s*=\s*true\s+# %avoid_unpaved%/m);
    expect(rendered).toMatch(/^assign\s+unpavedPenalty\s*=\s*8\s+# %unpavedPenalty%/m);
    expect(rendered).toMatch(/^assign\s+consider_elevation\s*=\s*true\s+# %consider_elevation%/m);
    expect(rendered).toMatch(/^assign\s+uphillcost\s*=\s*128\s+# %uphillcost%/m);
    expect(rendered).toMatch(/^assign\s+downhillcost\s*=\s*92\s+# %downhillcost%/m);
    // Conditional lines below must stay untouched so BRouter evaluates them dynamically.
    expect(rendered).toMatch(/^assign uphillcost\s+=\s+if consider_elevation then uphillcost else 0$/m);

    // Gravel ignores avoidUnpaved, but still receives hill preference.
    const gravelHilly = tribosParamsFor({
      surface: 'gravel',
      comfortLevel: 3,
      avoidUnpaved: true,
      useHills: 0.9,
    });
    expect(gravelHilly.avoid_unpaved).toBeUndefined();
    expect(gravelHilly.consider_elevation).toBe(false);
    expect(gravelHilly.uphillcost).toBe(0);
  });
});


describe('ensureProfileId', () => {
  const params = { template: 'road' as const, comfort_level: 2 as const };

  it('uploads the rendered text once per server and caches the id', async () => {
    const fetchImpl = vi.fn(async () => okResponse('custom_1'));
    expect(await ensureProfileId(SERVER, params, { fetchImpl })).toBe('custom_1');
    expect(await ensureProfileId(SERVER, params, { fetchImpl })).toBe('custom_1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${SERVER}/brouter/profile`);
    expect(init.method).toBe('POST');
    expect(init.body).toBe(renderTribosProfile(params));
    // Another server or other params is another upload.
    await ensureProfileId('https://other.example', params, { fetchImpl });
    await ensureProfileId(SERVER, { ...params, comfort_level: 4 as const }, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('reads an id remembered in localStorage without uploading', async () => {
    const key = `${SERVER}|${fnv1a32(renderTribosProfile(params))}`;
    localStorage.setItem('tribos_brouter_profile_ids', JSON.stringify({ [key]: 'custom_stored' }));
    const fetchImpl = vi.fn(async () => okResponse('custom_new'));
    expect(await ensureProfileId(SERVER, params, { fetchImpl })).toBe('custom_stored');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('persists a fresh id to localStorage and forgets it on request', async () => {
    const fetchImpl = vi.fn(async () => okResponse('custom_2'));
    await ensureProfileId(SERVER, params, { fetchImpl });
    const stored = JSON.parse(localStorage.getItem('tribos_brouter_profile_ids') ?? '{}');
    expect(Object.values(stored)).toContain('custom_2');
    forgetProfileId(SERVER, params);
    expect(Object.values(JSON.parse(localStorage.getItem('tribos_brouter_profile_ids') ?? '{}'))).not.toContain('custom_2');
    await ensureProfileId(SERVER, params, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('throws when the server refuses or answers without an id', async () => {
    const refuse = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as unknown as Response);
    await expect(ensureProfileId(SERVER, params, { fetchImpl: refuse })).rejects.toThrow(/500/);
    const empty = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as unknown as Response);
    await expect(ensureProfileId(SERVER, params, { fetchImpl: empty })).rejects.toThrow(/no id/);
  });
});
