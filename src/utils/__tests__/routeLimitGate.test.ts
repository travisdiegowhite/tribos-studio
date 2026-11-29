import { describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import { gateCandidates, type GateCandidate } from '../routeLimitGate';
import type { RouteLimits } from '../routeLimits';

const LAT = 40;
const STEP = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const line = (n: number): Coordinate[] => Array.from({ length: n + 1 }, (_, i) => [-105 + i * STEP, LAT] as Coordinate);
const coords = line(20);
const way = (tags: Record<string, string>): TaggedWay => ({ id: 1, geometry: coords, tags });
const quiet = way({ highway: 'residential' });
const fast = way({ highway: 'secondary', maxspeed: '50 mph' });
const gravel = way({ highway: 'unclassified', surface: 'gravel' });

const limits: RouteLimits = { distance_km: 2, duration_min: null, tolerance: 0.1, climb: null, minGravelPct: null, comfortLevel: 2 };
const cand = (over: Partial<GateCandidate<string>>): GateCandidate<string> => ({
  coordinates: coords,
  distance_km: 2,
  elevation_gain_m: 20,
  source: 'x',
  ...over,
});
const corridorOf = (w: TaggedWay[] | null) => vi.fn(async () => (w ? { ways: w, source: 'overpass' as const } : null));

describe('gateCandidates', () => {
  it('passes a route within comfort and distance', async () => {
    const [g] = await gateCandidates([cand({ source: 'a' })], limits, { fetchCorridorWays: corridorOf([quiet]) });
    expect(g.limits.passes).toBe(true);
    expect(g.comfort?.passes).toBe(true);
    expect(g.candidate.source).toBe('a');
  });

  it('fails comfort on a fast road, and ranks the passing one first', async () => {
    const fetch = vi.fn(async (c: ReadonlyArray<Coordinate>, o: { taggedWays?: ReadonlyArray<TaggedWay> }) =>
      ({ ways: [...(o.taggedWays ?? [quiet])], source: 'brouter' as const }));
    const out = await gateCandidates([cand({ source: 'fast', taggedWays: [fast] }), cand({ source: 'quiet' })], limits, { fetchCorridorWays: fetch });
    expect(out.map((g) => g.candidate.source)).toEqual(['quiet', 'fast']);
    expect(out[1].limits.checks.find((c) => c.kind === 'comfort')?.ok).toBe(false);
  });

  it('fails comfort when there is no road data or the check times out', async () => {
    const [none] = await gateCandidates([cand({})], limits, { fetchCorridorWays: corridorOf(null) });
    expect(none.limits.passes).toBe(false);
    const slow = vi.fn(() => new Promise<never>(() => {}));
    const [late] = await gateCandidates([cand({})], limits, { fetchCorridorWays: slow, timeoutMs: 20 });
    expect(late.limits.checks.find((c) => c.kind === 'comfort')?.text).toMatch(/Couldn’t check comfort/);
  });

  it('measures gravel from the same ways when a gravel limit is set', async () => {
    const fetch = corridorOf([gravel]);
    const [g] = await gateCandidates([cand({})], { ...limits, minGravelPct: 35 }, { fetchCorridorWays: fetch });
    expect(g.gravelPct).toBe(100);
    expect(g.limits.passes).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never checks or passes a stand-in route, and skips runs’ comfort', async () => {
    const fetch = corridorOf([quiet]);
    const [g] = await gateCandidates([cand({ isFallback: true })], limits, { fetchCorridorWays: fetch });
    expect(g.limits.passes).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    const [run] = await gateCandidates([cand({})], { ...limits, comfortLevel: null }, { fetchCorridorWays: fetch });
    expect(run.limits.passes).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('applies rider corrections through the extras hook', async () => {
    const [g] = await gateCandidates([cand({})], limits, {
      fetchCorridorWays: corridorOf([fast]),
      extrasForWay: () => ({ surface: 'gravel' }),
    });
    expect(g.limits.passes).toBe(true);
  });
});
