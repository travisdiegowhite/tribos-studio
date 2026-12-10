import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import {
  clearOsmWayLookupCache,
  identifyOsmWay,
  lookupOsmWay,
  lookupRoadWays,
  osmLookupQuery,
  pickDominantWay,
  roadWaysQuery,
} from '../osmWayLookup';

const STEP = 0.0012;
const stretch: Coordinate[] = Array.from({ length: 11 }, (_, i) => [-105 + i * STEP, 40] as Coordinate);
const along: TaggedWay = { id: 101, geometry: stretch, tags: { highway: 'tertiary', name: 'Lee Hill Dr' } };
const crossing: TaggedWay = {
  id: 202,
  geometry: [[-105 + 5 * STEP, 39.99], [-105 + 5 * STEP, 40.01]],
  tags: { highway: 'residential', name: 'Cross St' },
};

beforeEach(() => clearOsmWayLookupCache());

describe('osmWayLookup', () => {
  it('queries around up to three points of the stretch', () => {
    const q = osmLookupQuery(stretch);
    expect(q.match(/way\(around:20,/g)).toHaveLength(3);
    expect(q).toContain('out tags geom');
  });

  it('picks the way most of the stretch runs along', () => {
    expect(pickDominantWay(stretch, [crossing, along])?.id).toBe(101);
    expect(pickDominantWay(stretch, [])).toBeNull();
    // A way along only the first fifth doesn't count when half is asked for.
    const short: TaggedWay = { id: 303, geometry: stretch.slice(0, 3), tags: { highway: 'tertiary' } };
    expect(pickDominantWay(stretch, [short])?.id).toBe(303);
    expect(pickDominantWay(stretch, [short], 0.5)).toBeNull();
  });

  it('identifies the way from Overpass and caches it', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        elements: [
          { type: 'way', id: 101, tags: along.tags, geometry: stretch.map(([lon, lat]) => ({ lat, lon })) },
          { type: 'way', id: 202, tags: crossing.tags, geometry: crossing.geometry.map(([lon, lat]) => ({ lat, lon })) },
        ],
      }),
    });
    const way = await identifyOsmWay(stretch, fetchImpl as unknown as typeof fetch);
    expect(way?.id).toBe(101);
    expect(way?.tags.name).toBe('Lee Hill Dr');
    await identifyOsmWay(stretch, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('is null when Overpass fails', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('down'));
    expect(await identifyOsmWay(stretch, fetchImpl as unknown as typeof fetch)).toBeNull();
  });

  it('tells an outage apart from no road, and only caches answers', async () => {
    const down = vi.fn().mockRejectedValue(new Error('down'));
    expect(await lookupOsmWay(stretch, down as unknown as typeof fetch)).toEqual({ status: 'error', way: null });
    const empty = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ elements: [] }) });
    expect(await lookupOsmWay(stretch, empty as unknown as typeof fetch)).toEqual({ status: 'none', way: null });
    expect(empty).toHaveBeenCalled();
    // The empty answer is cached; the outage was not.
    expect(await lookupOsmWay(stretch, down as unknown as typeof fetch)).toEqual({ status: 'none', way: null });
  });
});

describe('road ways by name', () => {
  it('asks for ways named or numbered like the road, inside its box, quotes escaped', () => {
    const q = roadWaysQuery(['North 95th Street', 'CR "9"'], stretch)!;
    expect(q).toContain('way[highway]["name"="North 95th Street"](39.99950,-105.00050,40.00050,');
    expect(q).toContain('way[highway]["ref"="CR \\"9\\""]');
    expect(q).toContain('out tags geom');
    expect(roadWaysQuery([], stretch)).toBeNull();
    expect(roadWaysQuery(['A'], [stretch[0]])).toBeNull();
  });

  it('returns the road’s ways, caches answers and tells an outage apart', async () => {
    const down = vi.fn().mockRejectedValue(new Error('down'));
    expect(await lookupRoadWays(['Lee Hill Dr'], stretch, down as unknown as typeof fetch)).toEqual({ status: 'error', ways: [] });
    const ok = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ elements: [{ type: 'way', id: 101, tags: along.tags, geometry: stretch.map(([lon, lat]) => ({ lat, lon })) }] }),
    });
    const found = await lookupRoadWays(['Lee Hill Dr'], stretch, ok as unknown as typeof fetch);
    expect(found.status).toBe('found');
    expect(found.ways.map((w) => w.id)).toEqual([101]);
    expect((await lookupRoadWays(['Lee Hill Dr'], stretch, down as unknown as typeof fetch)).status).toBe('found');
  });
});
