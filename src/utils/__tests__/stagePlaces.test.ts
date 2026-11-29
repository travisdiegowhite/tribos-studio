import { describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../types/geo';
import { findPlacesNearBreaks } from '../stagePlaces';

const LAT = 40;
const STEP = 1000 / (111_320 * Math.cos((LAT * Math.PI) / 180)); // 1 km
const line: Coordinate[] = Array.from({ length: 301 }, (_, i) => [-105 + i * STEP, LAT] as Coordinate);

describe('findPlacesNearBreaks', () => {
  it('queries around each break and maps km back to the whole route', async () => {
    const query = vi.fn(async (slice: number[][], _categories: string[]) => [
      { id: 7, category: 'lodging', name: 'Pine Lodge', lat: LAT, lon: slice[5][0], routeDistanceKm: 25, offRouteDistanceM: 300 },
      { id: 8, category: 'water', name: '', lat: LAT, lon: slice[1][0], routeDistanceKm: 3, offRouteDistanceM: 20 },
    ]);
    const out = await findPlacesNearBreaks(line, [100, 200], [10, 10], query);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][1]).toEqual(['lodging', 'camping', 'groceries', 'water']);
    // Window ±10, with twice that before the break for resupply: 80–110 km.
    expect(out[0].places[0]).toMatchObject({ id: '7', name: 'Pine Lodge', km: 105, offRoute_m: 300 });
    expect(out[0].places[1].name).toBe('Water');
    expect(out[1].places[0].km).toBe(205);
  });

  it('reports a failed window and carries on', async () => {
    const query = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce([]);
    const out = await findPlacesNearBreaks(line, [100, 200], [10, 10], query);
    expect(out.map((b) => b.failed)).toEqual([true, false]);
  });
});
