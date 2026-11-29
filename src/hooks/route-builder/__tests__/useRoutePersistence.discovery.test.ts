import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRoutePersistence, COMFORT_SUMMARY_TIMEOUT_MS } from '../useRoutePersistence';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';
import type { ComfortSummary } from '../../../utils/comfortSummary';

vi.mock('../../../utils/routesService', () => {
  const getRoute = vi.fn();
  return {
    saveRoute: vi.fn(),
    getRoute,
    getRouteForViewer: (id: string) => getRoute(id),
    getPublicRoute: vi.fn(),
    listRoutes: vi.fn().mockResolvedValue([]),
    deleteRoute: vi.fn(),
    setRouteVisibility: vi.fn().mockResolvedValue({ visibility: 'public' }),
  };
});
vi.mock('../../../utils/routeExport', () => ({ exportAndDownloadRoute: vi.fn() }));

import * as routesService from '../../../utils/routesService';

const SUMMARY: ComfortSummary = { v: 1, levels: { 3: { within_pct: 95, passes: true } }, unknown_pct: 2, computed_at: '2026-11-29T00:00:00.000Z' };

function seed() {
  const s = useRouteBuilderStore.getState();
  s.resetAll();
  s.setRouteGeometry({ type: 'LineString', coordinates: [[-105, 40], [-105.1, 40.1]] });
  s.setRouteStats({ distance_km: 20, elevation_gain_m: 150, duration_s: 1800 });
  s.setRouteName('Ride');
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
  (routesService.saveRoute as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'r1' });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => vi.useRealTimers());

describe('comfort summary on save', () => {
  it('sends the summary the page provides', async () => {
    const { result } = renderHook(() => useRoutePersistence({ getComfortSummary: async () => SUMMARY }));
    await act(async () => { await result.current.save(); });
    const body = (routesService.saveRoute as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(body.comfort_summary).toEqual(SUMMARY);
  });

  it('sends null when there is no road data', async () => {
    const { result } = renderHook(() => useRoutePersistence({ getComfortSummary: async () => null }));
    await act(async () => { await result.current.save(); });
    expect((routesService.saveRoute as ReturnType<typeof vi.fn>).mock.calls[0][0].comfort_summary).toBeNull();
  });

  it('leaves the stored one alone with no provider, a failure, or a slow check', async () => {
    const { result: none } = renderHook(() => useRoutePersistence());
    await act(async () => { await none.current.save(); });
    const { result: failing } = renderHook(() => useRoutePersistence({ getComfortSummary: async () => { throw new Error('x'); } }));
    await act(async () => { await failing.current.save(); });
    vi.useFakeTimers();
    const { result: slow } = renderHook(() => useRoutePersistence({ getComfortSummary: () => new Promise(() => {}) }));
    let pending: Promise<unknown> = Promise.resolve();
    act(() => { pending = slow.current.save(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(COMFORT_SUMMARY_TIMEOUT_MS + 10); await pending; });
    const calls = (routesService.saveRoute as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(3);
    for (const [body] of calls) expect(body).not.toHaveProperty('comfort_summary');
  });
});

describe('sharing', () => {
  it('shares public with hide-ends and the comfort check', async () => {
    const { result } = renderHook(() => useRoutePersistence({ getComfortSummary: async () => SUMMARY }));
    await act(async () => { await result.current.save(); });
    await act(async () => { await result.current.shareRoute('public', { hideEnds: false }); });
    expect(routesService.setRouteVisibility).toHaveBeenCalledWith('r1', 'public', { hideEnds: false, comfortSummary: SUMMARY });
    expect(result.current.sharing).toEqual({ visibility: 'public', hideEnds: false, discoverHidden: false });
  });

  it("an unlisted share doesn't compute the check", async () => {
    const provider = vi.fn(async () => SUMMARY);
    const { result } = renderHook(() => useRoutePersistence({ getComfortSummary: provider }));
    await act(async () => { await result.current.save(); });
    provider.mockClear();
    await act(async () => { await result.current.shareRoute('unlisted'); });
    expect(provider).not.toHaveBeenCalled();
    expect(routesService.setRouteVisibility).toHaveBeenCalledWith('r1', 'unlisted', { hideEnds: true });
  });

  it('loads the owner sharing, and private for a copy', async () => {
    const get = routesService.getRoute as ReturnType<typeof vi.fn>;
    get.mockResolvedValueOnce({ id: 'r2', name: 'x', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, visibility: 'public', hide_ends: false, discover_hidden_at: 'then', is_owner: true });
    const { result } = renderHook(() => useRoutePersistence());
    await act(async () => { await result.current.loadRoute('r2'); });
    expect(result.current.sharing).toEqual({ visibility: 'public', hideEnds: false, discoverHidden: true });
    get.mockResolvedValueOnce({ id: 'r3', name: 'y', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, visibility: 'public', is_owner: false });
    await act(async () => { await result.current.loadRoute('r3'); });
    expect(result.current.sharing.visibility).toBe('private');
    expect(result.current.savedRouteId).toBeNull();
  });
});
