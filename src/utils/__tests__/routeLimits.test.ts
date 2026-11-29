import { describe, expect, it } from 'vitest';
import type { ComfortValidation } from '../comfortValidator';
import {
  ROUTE_LIMITS_COPY,
  checkRouteLimits,
  climbOk,
  limitsFromChat,
  limitsFromForm,
  missSummary,
  parseClimbAsk,
  rankByLimits,
  type RouteLimits,
} from '../routeLimits';

const seg = (confidence: string) => ({ length_m: 100, confidence });
const v = (o: object) => ({ total_m: 1000, segments: Array.from({ length: 10 }, () => seg('tagged')), ...o }) as unknown as ComfortValidation;
const comfortOk = v({ passes: true, flaggedStretches: [], blockedStretches: [] });
const comfortFlagged = v({ passes: false, flaggedStretches: [{}, {}], blockedStretches: [] });
const comfortBlocked = v({ passes: false, flaggedStretches: [], blockedStretches: [{}] });

const base: RouteLimits = { distance_km: 60, duration_min: null, tolerance: 0.1, climb: null, minGravelPct: null, comfortLevel: 2 };

describe('limitsFromForm', () => {
  it('distance mode with climbing and comfort', () => {
    expect(limitsFromForm({ target_mode: 'distance', distance_km: 60, elevation_gain_m: 800, route_profile: 'road' }, 2)).toMatchObject({
      distance_km: 60,
      duration_min: null,
      climb: { target_m: 800, mode: 'about' },
      comfortLevel: 2,
    });
  });
  it('time mode, gravel mix, and no comfort for runs', () => {
    const l = limitsFromForm({ duration_minutes: 120, route_profile: 'gravel', surface_mix: { gravel: 0.5 } }, 3);
    expect(l).toMatchObject({ distance_km: null, duration_min: 120, minGravelPct: 35 });
    expect(limitsFromForm({ target_mode: 'distance', distance_km: 10, route_profile: 'run' }, 3).comfortLevel).toBeNull();
  });
});

describe('parseClimbAsk', () => {
  it.each([
    ['60 km loop with about 800 m of climbing', { target_m: 800, mode: 'about' }],
    ['under 2,000 ft of elevation please', { target_m: 610, mode: 'max' }],
    ['at least 1000m climbing', { target_m: 1000, mode: 'min' }],
    ['1.5k m of vert', { target_m: 1500, mode: 'about' }],
    ['no more than 500 meters of gain', { target_m: 500, mode: 'max' }],
  ])('%s', (text, expected) => {
    expect(parseClimbAsk(text)).toEqual(expected);
  });
  it('reads "flat" as at most 5 m per km', () => {
    expect(parseClimbAsk('a flat 40 km spin', 40)).toEqual({ target_m: 200, mode: 'max' });
    expect(parseClimbAsk('a flat spin')).toBeNull();
    expect(parseClimbAsk('a 60 km gravel loop')).toBeNull();
  });
  it('the rider’s words win over Claude’s reading', () => {
    const l = limitsFromChat('loop under 500 m of climbing', { distance_km: 50, climb_m: 900, climbMode: 'about', gravelTargetPct: 40 }, 2);
    expect(l.climb).toEqual({ target_m: 500, mode: 'max' });
    expect(l.minGravelPct).toBe(28);
    expect(limitsFromChat('a loop', { distance_km: 50, climb_m: 900 }, 2).climb).toEqual({ target_m: 900, mode: 'about' });
    expect(limitsFromChat('a loop', { distance_km: 50, gravelTargetPct: 10 }, 2).minGravelPct).toBeNull();
  });
});

describe('checkRouteLimits', () => {
  it('passes within ±10% and comfort', () => {
    const r = checkRouteLimits({ distance_km: 65.9, elevation_gain_m: 700, gravelPct: null, comfort: comfortOk }, base);
    expect(r.passes).toBe(true);
    expect(r.checks.map((c) => c.text)).toEqual(['66 km (asked 60 km)', 'Within Comfort 2']);
  });

  it('fails distance just past 10%, and no comfort data', () => {
    const r = checkRouteLimits({ distance_km: 66.2, elevation_gain_m: 0, gravelPct: null, comfort: null }, base);
    expect(r.passes).toBe(false);
    expect(r.checks.filter((c) => !c.ok).map((c) => c.kind)).toEqual(['distance', 'comfort']);
    expect(r.checks[1].text).toMatch(/Couldn’t check comfort/);
  });

  it('checks climbing modes', () => {
    expect(climbOk(1000, { target_m: 800, mode: 'about' })).toBe(true); // ±200
    expect(climbOk(1001, { target_m: 800, mode: 'about' })).toBe(false);
    expect(climbOk(150, { target_m: 200, mode: 'about' })).toBe(true); // ±100 floor
    expect(climbOk(501, { target_m: 500, mode: 'max' })).toBe(false);
    expect(climbOk(999, { target_m: 1000, mode: 'min' })).toBe(false);
    const r = checkRouteLimits({ distance_km: 60, elevation_gain_m: 820, gravelPct: null, comfort: comfortOk }, { ...base, climb: { target_m: 800, mode: 'about' } });
    expect(r.checks[1].text).toBe('820 m climbing (asked about 800 m)');
  });

  it('checks gravel, failing an unmeasured surface', () => {
    const l = { ...base, minGravelPct: 35 };
    expect(checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: 38, comfort: comfortOk }, l).passes).toBe(true);
    expect(checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: 20, comfort: comfortOk }, l).passes).toBe(false);
    const unknown = checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: null, comfort: comfortOk }, l);
    expect(unknown.passes).toBe(false);
    expect(unknown.checks[1].text).toMatch(/Surface not confirmed/);
  });

  it('words comfort misses and time mode, in imperial too', () => {
    expect(checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: null, comfort: comfortFlagged }, base).checks[1].text).toBe('2 stretches above Comfort 2');
    expect(checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: null, comfort: comfortBlocked }, base).checks[1].text).toMatch(/well above Comfort 2/);
    const t = checkRouteLimits(
      { distance_km: 50, elevation_gain_m: 300, duration_min: 125, gravelPct: null, comfort: comfortOk },
      { ...base, distance_km: null, duration_min: 120 },
      { imperial: true },
    );
    expect(t.passes).toBe(true);
    expect(t.checks[0].text).toBe('2h 05m (asked 2h 00m)');
    expect(checkRouteLimits({ distance_km: 96.6, elevation_gain_m: 0, gravelPct: null, comfort: comfortOk }, base, { imperial: true }).checks[0].text).toMatch(/mi \(asked 37 mi\)/);
  });

  it('fails comfort when too much of the route matched no mapped road', () => {
    const mostlyUnmatched = v({
      passes: true,
      flaggedStretches: [],
      blockedStretches: [],
      segments: [...Array.from({ length: 7 }, () => seg('tagged')), ...Array.from({ length: 3 }, () => seg('unmatched'))],
    });
    const r = checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: null, comfort: mostlyUnmatched }, base);
    expect(r.passes).toBe(false);
    expect(r.checks[1].text).toBe('Couldn’t check comfort for 30% of the route');
    const unmapped = v({ passes: true, flaggedStretches: [], blockedStretches: [], segments: Array.from({ length: 10 }, () => seg('unknown')) });
    expect(checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: null, comfort: unmapped }, base).passes).toBe(true);
  });

  it('never passes a stand-in route', () => {
    const r = checkRouteLimits({ distance_km: 60, elevation_gain_m: 0, gravelPct: null, comfort: comfortOk, isFallback: true }, base);
    expect(r.passes).toBe(false);
    expect(r.checks[0].kind).toBe('source');
  });
});

describe('rankByLimits / missSummary', () => {
  it('ranks passing first, then fewest misses, then distance', () => {
    const mk = (id: string, distance_km: number, comfort: ComfortValidation | null) => ({
      id,
      limits: checkRouteLimits({ distance_km, elevation_gain_m: 0, gravelPct: null, comfort }, base),
    });
    const ranked = rankByLimits([mk('far+nodata', 80, null), mk('close+flagged', 62, comfortFlagged), mk('ok', 58, comfortOk), mk('far', 75, comfortOk)]);
    expect(ranked.map((r) => r.id)).toEqual(['ok', 'close+flagged', 'far', 'far+nodata']);
    expect(missSummary(ranked[1].limits)).toBe('Closest: 2 stretches above Comfort 2.');
  });

  it('copy has no absolutes', () => {
    const ABSOLUTES = /\b(never|always|guarantee[sd]?|guaranteed)\b/i;
    for (const s of Object.values(ROUTE_LIMITS_COPY)) expect(s).not.toMatch(ABSOLUTES);
  });
});
