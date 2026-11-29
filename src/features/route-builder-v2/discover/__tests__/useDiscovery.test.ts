import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDiscovery, DISCOVERY_DEBOUNCE_MS } from '../useDiscovery';
import { useCollections } from '../useCollections';

vi.mock('../../telemetry/trackRb2', () => ({ trackRb2: vi.fn() }));

const ROW = { id: 'r1', name: 'Loop', comfort: null, fit: null } as never;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useDiscovery', () => {
  it('waits until open, then searches once per place and filter', async () => {
    const search = vi.fn().mockResolvedValue({ routes: [ROW], total: 1, comfort_level: 3 });
    const { result, rerender } = renderHook((p: { enabled: boolean; center: [number, number] }) =>
      useDiscovery({ ...p, sport: 'cycling', comfortLevel: 3, defaultTargetKm: 41.6, search }),
      { initialProps: { enabled: false, center: [-105, 40] } },
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(DISCOVERY_DEBOUNCE_MS * 2); });
    expect(search).not.toHaveBeenCalled();

    rerender({ enabled: true, center: [-105, 40] });
    await act(async () => { await vi.advanceTimersByTimeAsync(DISCOVERY_DEBOUNCE_MS + 5); });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toMatchObject({ center: [-105, 40], target_km: 42, comfort_level: 3, surface: 'any' });
    expect(result.current.routes).toEqual([ROW]);
    expect(result.current.status).toBe('ready');

    // A few metres of panning is the same place.
    rerender({ enabled: true, center: [-105.0001, 40.0001] });
    await act(async () => { await vi.advanceTimersByTimeAsync(DISCOVERY_DEBOUNCE_MS + 5); });
    expect(search).toHaveBeenCalledTimes(1);

    act(() => result.current.setFilters({ surface: 'gravel' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(DISCOVERY_DEBOUNCE_MS + 5); });
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1][0].surface).toBe('gravel');
  });

  it('keeps the newest answer and reports errors', async () => {
    let resolveOld: (v: unknown) => void = () => {};
    const search = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r; }))
      .mockRejectedValueOnce(new Error('down'));
    const { result, rerender } = renderHook((p: { center: [number, number] }) =>
      useDiscovery({ enabled: true, center: p.center, sport: 'cycling', comfortLevel: 3, search }),
      { initialProps: { center: [-105, 40] } },
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(DISCOVERY_DEBOUNCE_MS + 5); });
    rerender({ center: [-104, 39] });
    await act(async () => { await vi.advanceTimersByTimeAsync(DISCOVERY_DEBOUNCE_MS + 5); });
    await act(async () => { resolveOld({ routes: [ROW], total: 1 }); });
    expect(result.current.routes).toEqual([]);
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('down');
  });
});

describe('useCollections', () => {
  function client() {
    return {
      collectionsNear: vi.fn().mockResolvedValue([{ id: 'c1', name: 'Near' }]),
      myCollections: vi.fn().mockResolvedValue([{ id: 'c2', name: 'Mine' }]),
      getCollection: vi.fn().mockResolvedValue({ id: 'c2', name: 'Mine', routes: [] }),
      saveCollection: vi.fn().mockResolvedValue({ id: 'c3', name: 'New' }),
      deleteCollection: vi.fn().mockResolvedValue(undefined),
      addToCollection: vi.fn().mockRejectedValue(new Error('A collection holds up to 100 routes.')),
      removeFromCollection: vi.fn().mockResolvedValue(undefined),
      moveInCollection: vi.fn().mockResolvedValue(undefined),
      setCollectionNote: vi.fn().mockResolvedValue(undefined),
    };
  }

  it('loads near and mine, and reports a failed write', async () => {
    vi.useRealTimers();
    const c = client();
    const { result } = renderHook(() =>
      useCollections({ enabled: true, center: [-105, 40], signedIn: true, comfortLevel: 3, client: c as never }),
    );
    await act(async () => {});
    expect(result.current.near.map((x) => x.id)).toEqual(['c1']);
    expect(result.current.mine.map((x) => x.id)).toEqual(['c2']);
    let ok = true;
    await act(async () => { ok = await result.current.addRoute('c2', 'r1'); });
    expect(ok).toBe(false);
    expect(result.current.error).toMatch(/100 routes/);
    await act(async () => { await result.current.openCollection('c2'); });
    expect(result.current.open?.id).toBe('c2');
    await act(async () => { await result.current.remove('c2'); });
    expect(c.deleteCollection).toHaveBeenCalledWith('c2');
    expect(result.current.open).toBeNull();
  });

  it("doesn't ask for your collections signed out", async () => {
    vi.useRealTimers();
    const c = client();
    renderHook(() => useCollections({ enabled: true, center: [-105, 40], signedIn: false, comfortLevel: 3, client: c as never }));
    await act(async () => {});
    expect(c.myCollections).not.toHaveBeenCalled();
    expect(c.collectionsNear).toHaveBeenCalled();
  });
});
