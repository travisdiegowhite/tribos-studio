import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../types/geo';
import type { TaggedWay } from '../../../utils/wayTags';

const fetchCorridorWays = vi.fn();
const identifyOsmWay = vi.fn();
const trackRb2 = vi.fn();
vi.mock('../../../utils/roadAttributes', () => ({ fetchCorridorWays: (...a: unknown[]) => fetchCorridorWays(...a) }));
// identifyOsmWay stands for the lookup: a way → found, null → none, a throw → error.
const lookupRoadWays = vi.fn();
vi.mock('../../../utils/osmWayLookup', async (importOriginal) => ({
  pickDominantWay: (await importOriginal<typeof import('../../../utils/osmWayLookup')>()).pickDominantWay,
  lookupRoadWays: (...a: unknown[]) => lookupRoadWays(...a),
  lookupOsmWay: async (...a: unknown[]) => {
    try {
      const way = await identifyOsmWay(...a);
      return way ? { status: 'found', way } : { status: 'none', way: null };
    } catch {
      return { status: 'error', way: null };
    }
  },
}));
vi.mock('../../../features/route-builder-v2/telemetry/trackRb2', () => ({ trackRb2: (...a: unknown[]) => trackRb2(...a) }));

import { useRoadInspector } from '../useRoadInspector';

const LAT = 40;
const STEP = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const line = (n: number, from = 0): Coordinate[] =>
  Array.from({ length: n + 1 }, (_, i) => [-105 + (from + i) * STEP, LAT] as Coordinate);
const geometry = { coordinates: line(20) };
const bro: TaggedWay = { id: -1, geometry: line(10), tags: { highway: 'residential' } };
const named: TaggedWay = { id: 55, geometry: line(10, 10), tags: { highway: 'residential', name: 'Elm St' } };

beforeEach(() => {
  trackRb2.mockReset();
  fetchCorridorWays.mockReset().mockResolvedValue({ ways: [bro, named], source: 'brouter' });
  identifyOsmWay.mockReset().mockResolvedValue({ id: 777, geometry: line(10), tags: { highway: 'residential', name: 'Oak St' } });
  lookupRoadWays.mockReset().mockResolvedValue({ status: 'none', ways: [] });
});

describe('useRoadInspector', () => {
  it('inspects at a distance and looks up the real OSM way for a BRouter stretch', async () => {
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    act(() => result.current.inspectAtDistance(300, 'chart'));
    await waitFor(() => expect(result.current.selection?.osm.status).toBe('found'));
    expect(result.current.selection?.stretch.index).toBe(0);
    expect(result.current.selection?.osm.way?.id).toBe(777);
    expect(result.current.selection?.line.length).toBeGreaterThanOrEqual(2);
    expect(identifyOsmWay).toHaveBeenCalledTimes(1);
  });

  it('skips the lookup for a named OSM way and reuses the cached model', async () => {
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    act(() => result.current.inspectAtPoint([-105 + 15 * STEP, LAT], 'map'));
    await waitFor(() => expect(result.current.selection?.stretch.name).toBe('Elm St'));
    expect(result.current.selection?.osm).toEqual({ status: 'found', way: named });
    act(() => result.current.inspectAtDistance(1800));
    await waitFor(() => expect(result.current.selection?.source).toBe('chart'));
    expect(fetchCorridorWays).toHaveBeenCalledTimes(1);
    expect(identifyOsmWay).not.toHaveBeenCalled();
  });

  it('ignores clicks far from the route and reports missing road data', async () => {
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    act(() => result.current.inspectAtPoint([-105, LAT + 0.01]));
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.selection).toBeNull();

    fetchCorridorWays.mockResolvedValue(null);
    const other = renderHook(() => useRoadInspector({ coordinates: line(5) }, 2));
    act(() => other.result.current.inspectAtDistance(100));
    await waitFor(() => expect(other.result.current.unavailable).toBe(true));
  });

  it('shows loading, then a failure with a retry that tries again (a failure is not remembered)', async () => {
    let release: (v: unknown) => void = () => {};
    fetchCorridorWays.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    act(() => result.current.inspectAtDistance(300, 'map'));
    await waitFor(() => expect(result.current.status).toEqual({ state: 'loading' }));
    await act(async () => release(null));
    expect(result.current.status).toEqual({ state: 'failed', reason: 'no_data' });
    expect(trackRb2).toHaveBeenCalledWith('road_inspect_failed', { reason: 'no_data', source: 'map' });

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    expect(fetchCorridorWays).toHaveBeenCalledTimes(2);
    expect(result.current.status).toEqual({ state: 'idle' });
  });

  it('accepts a zoomed-out click the map hit on the line, and reports one that is off the route', async () => {
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    // ~555 m north of the line: too far by default, fine with a zoomed-out tolerance.
    act(() => result.current.inspectAtPoint([-105 + 5 * STEP, LAT + 0.005], 'map'));
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.selection).toBeNull();
    expect(trackRb2).toHaveBeenCalledWith('road_inspect_failed', expect.objectContaining({ reason: 'off_route' }));
    act(() => result.current.inspectAtPoint([-105 + 5 * STEP, LAT + 0.005], 'map', 800));
    await waitFor(() => expect(result.current.selection?.stretch.index).toBe(0));
  });

  it('says OpenStreetMap did not answer, and retries the lookup', async () => {
    identifyOsmWay.mockRejectedValueOnce(new Error('down'));
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    act(() => result.current.inspectAtDistance(300));
    await waitFor(() => expect(result.current.selection?.osm.status).toBe('error'));
    act(() => result.current.retryOsm());
    await waitFor(() => expect(result.current.selection?.osm.status).toBe('found'));
    expect(identifyOsmWay).toHaveBeenCalledTimes(2);
  });

  it('looks up a stretch our road data did not match', async () => {
    // Only the second half is covered: the first stretch has no way.
    fetchCorridorWays.mockResolvedValue({ ways: [named], source: 'brouter' });
    const { result } = renderHook(() => useRoadInspector(geometry, 2));
    act(() => result.current.inspectAtDistance(300));
    await waitFor(() => expect(result.current.selection?.osm.status).toBe('found'));
    expect(result.current.selection?.stretch.way).toBeNull();
    expect(identifyOsmWay).toHaveBeenCalledTimes(1);
  });

  it('clears on close and on a new route', async () => {
    const { result, rerender } = renderHook(({ g }) => useRoadInspector(g, 2), { initialProps: { g: geometry } });
    act(() => result.current.inspectAtDistance(1500));
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    rerender({ g: { coordinates: line(12) } });
    expect(result.current.selection).toBeNull();
  });

  describe('the whole road, from the turn cues', () => {
    // Main St changes from 2 to 4 lanes halfway; the cues name it end to end.
    const two: TaggedWay = { id: -1, geometry: line(10), tags: { highway: 'secondary', lanes: '2' } };
    const four: TaggedWay = { id: -2, geometry: line(10, 10), tags: { highway: 'secondary', lanes: '4' } };
    const osmA: TaggedWay = { id: 501, geometry: line(10), tags: { highway: 'secondary', name: 'Main St', maxspeed: '45 mph' } };
    const osmB: TaggedWay = { id: 502, geometry: line(10, 10), tags: { highway: 'secondary', name: 'Main St', maxspeed: '40 mph' } };
    const cues = [{ distance_km: 0, streetNames: ['Main St'], coordinate: line(0)[0] as [number, number] }];

    beforeEach(() => {
      fetchCorridorWays.mockResolvedValue({ ways: [two, four], source: 'brouter' });
    });

    it('opens on the road with its parts, and one query by name gives every part its OSM way', async () => {
      lookupRoadWays.mockResolvedValue({ status: 'found', ways: [osmA, osmB] });
      const { result } = renderHook(() => useRoadInspector(geometry, 3, { cues }));
      act(() => result.current.inspectAtDistance(1500, 'map'));
      await waitFor(() => expect(result.current.selection?.osm.status).toBe('found'));
      const sel = result.current.selection!;
      expect(sel.road?.name).toBe('Main St');
      expect(sel.road?.parts.map((p) => p.lanes)).toEqual([2, 4]);
      expect(sel.road?.focus).toBe(1);
      expect(sel.stretch).toBe(sel.road?.parts[1]);
      expect(sel.osm.way?.id).toBe(502);
      expect(sel.road?.ways.map((w) => w?.id)).toEqual([501, 502]);
      expect(lookupRoadWays).toHaveBeenCalledWith(['Main St'], expect.any(Array));
      expect(identifyOsmWay).not.toHaveBeenCalled();

      act(() => result.current.focusPart(0));
      expect(result.current.selection?.stretch).toBe(sel.road?.parts[0]);
      expect(result.current.selection?.osm).toEqual({ status: 'found', way: osmA });
      expect(identifyOsmWay).not.toHaveBeenCalled();
    });

    it('falls back to the one-part lookup when the road’s ways miss the part in focus', async () => {
      lookupRoadWays.mockResolvedValue({ status: 'found', ways: [osmA] });
      const { result } = renderHook(() => useRoadInspector(geometry, 3, { cues }));
      act(() => result.current.inspectAtDistance(1500, 'map'));
      await waitFor(() => expect(result.current.selection?.osm.status).toBe('found'));
      expect(result.current.selection?.osm.way?.id).toBe(777);
      expect(identifyOsmWay).toHaveBeenCalledTimes(1);
      expect(result.current.selection?.road?.ways.map((w) => w?.id)).toEqual([501, 777]);
    });

    it('is the plain stretch without cues', async () => {
      const { result } = renderHook(() => useRoadInspector(geometry, 3));
      act(() => result.current.inspectAtDistance(1500, 'map'));
      await waitFor(() => expect(result.current.selection?.osm.status).toBe('found'));
      expect(result.current.selection?.road).toBeNull();
      expect(lookupRoadWays).not.toHaveBeenCalled();
    });
  });
});
