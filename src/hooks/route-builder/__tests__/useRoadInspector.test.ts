import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../types/geo';
import type { TaggedWay } from '../../../utils/wayTags';

const fetchCorridorWays = vi.fn();
const identifyOsmWay = vi.fn();
vi.mock('../../../utils/roadAttributes', () => ({ fetchCorridorWays: (...a: unknown[]) => fetchCorridorWays(...a) }));
vi.mock('../../../utils/osmWayLookup', () => ({ identifyOsmWay: (...a: unknown[]) => identifyOsmWay(...a) }));

import { useRoadInspector } from '../useRoadInspector';

const LAT = 40;
const STEP = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const line = (n: number, from = 0): Coordinate[] =>
  Array.from({ length: n + 1 }, (_, i) => [-105 + (from + i) * STEP, LAT] as Coordinate);
const geometry = { coordinates: line(20) };
const bro: TaggedWay = { id: -1, geometry: line(10), tags: { highway: 'residential' } };
const named: TaggedWay = { id: 55, geometry: line(10, 10), tags: { highway: 'residential', name: 'Elm St' } };

beforeEach(() => {
  fetchCorridorWays.mockReset().mockResolvedValue({ ways: [bro, named], source: 'brouter' });
  identifyOsmWay.mockReset().mockResolvedValue({ id: 777, geometry: line(10), tags: { highway: 'residential', name: 'Oak St' } });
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

  it('clears on close and on a new route', async () => {
    const { result, rerender } = renderHook(({ g }) => useRoadInspector(g, 2), { initialProps: { g: geometry } });
    act(() => result.current.inspectAtDistance(1500));
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    rerender({ g: { coordinates: line(12) } });
    expect(result.current.selection).toBeNull();
  });
});
