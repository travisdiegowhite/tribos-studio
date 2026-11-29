import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../types/geo';

const exportAndDownloadRoute = vi.fn();
vi.mock('../../../utils/routeExport', () => ({ exportAndDownloadRoute: (...a: unknown[]) => exportAndDownloadRoute(...a) }));
vi.mock('../useRoutePersistence', () => ({ withElevations: async (c: number[][]) => c.map(([x, y]) => [x, y, 1500]) }));

import { useStagePlan } from '../useStagePlan';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';

const LAT = 40;
const STEP = 1000 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const coords: Coordinate[] = Array.from({ length: 301 }, (_, i) => [-105 + i * STEP, LAT] as Coordinate);
const geometry = { coordinates: coords };
const profile = Array.from({ length: 301 }, (_, i) => ({ distance_km: i, elevation_m: 1000 }));
const eta = (p: { distance_km: number }[]) => {
  const total = p[p.length - 1].distance_km;
  return { totalSeconds: (total / 20) * 3600, segments: [] };
};

const lodging = (id: string, km: number) => ({
  id, category: 'lodging', name: id, lat: LAT, lon: -105, routeDistanceKm: km, offRouteDistanceM: 200,
});

beforeEach(() => {
  useRouteBuilderStore.setState({ stagePlan: null } as never);
  exportAndDownloadRoute.mockReset();
});

function setup(queryPois = vi.fn().mockResolvedValue([])) {
  return renderHook(() => useStagePlan({ geometry, profile, total_km: 300, eta, routeName: 'Grand Loop', queryPois }));
}

describe('useStagePlan', () => {
  it('is inactive until split, then lays out days with hours each', () => {
    const { result } = setup();
    expect(result.current.active).toBe(false);
    act(() => result.current.split({ mode: 'days', value: 3, overnight: 'either' }));
    expect(result.current.active).toBe(true);
    expect(result.current.days.map((d) => Math.round(d.distance_km))).toEqual([100, 100, 100]);
    expect(result.current.days[0].seconds).toBe(5 * 3600);
    expect(result.current.days[2].isLast).toBe(true);
  });

  it('splits by hours per day from the rider’s ETA', () => {
    const { result } = setup();
    act(() => result.current.split({ mode: 'time', value: 6, overnight: 'either' }));
    expect(result.current.breaks_km.map(Math.round)).toEqual([120, 240]);
  });

  it('finds places near the breaks and ends each day at one', async () => {
    // The query sees a slice starting `window × 2` before the break (window 15 km).
    const query = vi.fn().mockResolvedValueOnce([lodging('Inn A', 33)]).mockResolvedValueOnce([lodging('Inn B', 28)]);
    const { result } = setup(query);
    act(() => result.current.split({ mode: 'days', value: 3, overnight: 'either' }));
    await act(async () => {
      await result.current.findPlaces();
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(result.current.placesStatus).toBe('ready');
    expect(result.current.days[0].place?.name).toBe('Inn A');
    expect(Math.round(result.current.days[0].end_km)).toBe(103);
    expect(Math.round(result.current.days[1].end_km)).toBe(198);
  });

  it('lets the rider move a day’s end', () => {
    const { result } = setup();
    act(() => result.current.split({ mode: 'days', value: 3, overnight: 'either' }));
    act(() => result.current.moveEnd(0, 90));
    expect(Math.round(result.current.days[0].end_km)).toBe(90);
    expect(Math.round(result.current.days[1].distance_km)).toBe(110);
  });

  it('goes stale when the route changes', () => {
    const { result, rerender } = setup();
    act(() => result.current.split({ mode: 'days', value: 2, overnight: 'either' }));
    useRouteBuilderStore.setState({ stagePlan: { ...(useRouteBuilderStore.getState().stagePlan as object), geomKey: 'other' } } as never);
    rerender();
    expect(result.current.active).toBe(false);
    expect(result.current.stale).toBe(true);
  });

  it('exports one day with its elevation and stop', async () => {
    const query = vi.fn().mockResolvedValue([lodging('Inn A', 33)]);
    const { result } = setup(query);
    act(() => result.current.split({ mode: 'days', value: 2, overnight: 'either' }));
    await act(async () => {
      await result.current.findPlaces();
    });
    await act(async () => {
      await result.current.exportDay(0, 'gpx');
    });
    const [data, format] = exportAndDownloadRoute.mock.calls[0];
    expect(format).toBe('gpx');
    expect(data.name).toBe('Grand Loop — Day 1');
    expect(data.coordinates[0]).toHaveLength(3);
    expect(data.waypoints?.[0]).toMatchObject({ name: 'Inn A', type: 'poi' });
  });
});
