import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import { clearOsmWayLookupCache, identifyOsmWay, lookupOsmWay, osmLookupQuery, pickDominantWay } from '../osmWayLookup';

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
