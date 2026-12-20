import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAIGeneration } from '../useAIGeneration';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';

vi.mock('../../../utils/aiRouteGenerator.js', () => ({
  generateAIRoutes: vi.fn(),
}));

const planLandingRoute = vi.fn();
vi.mock('../../../features/routing-landing/landingEngine', () => ({
  planLandingRoute: (...a: unknown[]) => planLandingRoute(...a),
}));

vi.mock('../useSpeedProfile', () => ({
  loadSpeedProfile: vi.fn().mockResolvedValue({ road_speed: 28, average_speed: 27 }),
}));

vi.mock('../elevationEnrichment', () => ({
  enrichRouteElevation: vi.fn(async (snap) => snap),
}));

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'test-user' } } }),
    },
  },
}));

import { generateAIRoutes } from '../../../utils/aiRouteGenerator.js';

const mockGenerate = generateAIRoutes as unknown as ReturnType<typeof vi.fn>;

function makeRb1Route(distance = 30, elevationGain = 200) {
  return {
    name: 'Test Route',
    distance,
    elevationGain,
    elevationLoss: elevationGain,
    coordinates: [
      [-105, 40],
      [-105.05, 40.05],
      [-105.1, 40.1],
    ],
  };
}

describe('useAIGeneration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRouteBuilderStore.getState().resetAll();
  });

  it('has expected initial state', () => {
    const { result } = renderHook(() => useAIGeneration());
    expect(result.current.isGenerating).toBe(false);
    expect(result.current.lastError).toBeNull();
    expect(result.current.suggestions).toEqual([]);
  });

  it('sets suggestions and clears error on success', async () => {
    mockGenerate.mockResolvedValue([makeRb1Route(25, 300)]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
        route_profile: 'road',
        route_shape: 'loop',
      });
    });

    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(result.current.suggestions.length).toBe(1);
    expect(result.current.suggestions[0].stats.distance_km).toBe(25);
    expect(result.current.suggestions[0].stats.elevation_gain_m).toBe(300);
    expect(result.current.lastError).toBeNull();
  });

  it('sets lastError when v1 throws', async () => {
    mockGenerate.mockRejectedValue(new Error('routing engine offline'));
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
      });
    });

    expect(result.current.lastError).toMatch(/routing engine offline/);
    expect(result.current.suggestions).toEqual([]);
  });

  it('sets a helpful error when v1 returns zero routes', async () => {
    mockGenerate.mockResolvedValue([]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
      });
    });

    expect(result.current.lastError).toMatch(/no routes generated/i);
  });

  it('refuses to generate without start_coord', async () => {
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
      });
    });

    expect(mockGenerate).not.toHaveBeenCalled();
    expect(result.current.lastError).toMatch(/start_coord/i);
  });

  it('selectSuggestion writes geometry, stats, and waypoints to the store', async () => {
    mockGenerate.mockResolvedValue([makeRb1Route(40, 500)]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        target_mode: 'distance',
        distance_km: 40,
        start_coord: [-105, 40],
      });
    });

    act(() => {
      result.current.selectSuggestion(0);
    });

    const state = useRouteBuilderStore.getState();
    expect(state.routeGeometry).toBeTruthy();
    expect(state.routeStats?.distance_km).toBe(40);
    expect(state.routeStats?.elevation_gain_m).toBe(500);
    expect(state.waypoints.length).toBeGreaterThanOrEqual(2);
    // Generated routes seed control points sampled from the geometry so they're
    // drag-editable — every position is a 2-element [lng, lat] (no elevation).
    for (const wp of state.waypoints) {
      expect(wp.position).toHaveLength(2);
    }
  });

  it('keeps every route that meets the limits, without padding', async () => {
    mockGenerate.mockResolvedValue([makeRb1Route(20, 100), makeRb1Route(21, 110), makeRb1Route(35, 110)]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate(
        {
          goal: 'endurance',
          target_mode: 'distance',
          distance_km: 20,
          start_coord: [-105, 40],
        },
        3,
      );
    });

    expect(result.current.suggestions.map((s) => s.stats.distance_km)).toEqual([20, 21]);
    expect(result.current.suggestions.every((s) => s.limits?.passes)).toBe(true);
  });

  it('clearSuggestions empties the list and resets the error', async () => {
    mockGenerate.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
      });
    });
    expect(result.current.lastError).not.toBeNull();

    act(() => {
      result.current.clearSuggestions();
    });

    expect(result.current.lastError).toBeNull();
    expect(result.current.suggestions).toEqual([]);
  });
});

describe('route shape', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRouteBuilderStore.getState().resetAll();
  });

  it('passes out_back through to the generator unchanged', async () => {
    // The bug this locks down: RB2 used to send 'out_and_back', which no
    // generator branch matched, so every out-and-back request built a loop.
    mockGenerate.mockResolvedValue([{ ...makeRb1Route(), routeType: 'out_back' }]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
        route_shape: 'out_back',
      });
    });

    expect(mockGenerate.mock.calls[0][0].routeType).toBe('out_back');
    expect(useRouteBuilderStore.getState().routeType).toBe('out_back');
  });

  it('defaults to a round trip when no shape is given', async () => {
    mockGenerate.mockResolvedValue([makeRb1Route()]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
      });
    });

    expect(mockGenerate.mock.calls[0][0].routeType).toBe('round_trip');
  });

  it('stores the concrete shape the generator built for a round trip', async () => {
    mockGenerate.mockResolvedValue([{ ...makeRb1Route(), routeType: 'out_back' }]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
        route_shape: 'round_trip',
      });
    });

    // `routes.route_type` is CHECK-constrained — persisting 'round_trip'
    // would fail the save outright.
    expect(useRouteBuilderStore.getState().routeType).toBe('out_back');
  });

  it('falls back to a loop when the generator reports no shape', async () => {
    mockGenerate.mockResolvedValue([makeRb1Route()]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
        route_shape: 'round_trip',
      });
    });

    expect(useRouteBuilderStore.getState().routeType).toBe('loop');
  });

  it('passes the rider speed profile into generation', async () => {
    // Was hardcoded to null, leaving the learned-speed branch of
    // calculateTargetDistance dead for every RB2 rider.
    mockGenerate.mockResolvedValue([makeRb1Route()]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'endurance',
        duration_minutes: 60,
        start_coord: [-105, 40],
      });
    });

    expect(mockGenerate.mock.calls[0][0].speedProfile).toEqual({
      road_speed: 28,
      average_speed: 27,
    });
  });
});

describe('selecting a suggestion commits its own shape', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRouteBuilderStore.getState().resetAll();
  });

  it('persists the shape of the picked suggestion, not the first one', async () => {
    // A round-trip request can come back as a mix, so the shape that lands in
    // routes.route_type must be the one the rider actually chose.
    mockGenerate.mockResolvedValue([
      { ...makeRb1Route(20), routeType: 'loop' },
      { ...makeRb1Route(22), routeType: 'out_back' },
    ]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate(
        {
          goal: 'endurance',
          target_mode: 'distance',
          distance_km: 21,
          start_coord: [-105, 40],
          route_shape: 'round_trip',
        },
        3,
      );
    });

    expect(useRouteBuilderStore.getState().routeType).toBe('loop');

    act(() => {
      result.current.selectSuggestion(1);
    });

    expect(useRouteBuilderStore.getState().routeType).toBe('out_back');
  });
});

describe('store sync for the displayed ETA', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRouteBuilderStore.getState().resetAll();
  });

  it('writes the requested goal to the store', async () => {
    // RouteBuilder2 feeds the store's goal to personalizedETA. Without this
    // write it stays 'endurance', so a tempo route is priced at the endurance
    // pace on screen while generation targeted tempo.
    mockGenerate.mockResolvedValue([makeRb1Route()]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        goal: 'tempo',
        duration_minutes: 90,
        start_coord: [-105, 40],
      });
    });

    expect(useRouteBuilderStore.getState().trainingGoal).toBe('tempo');
  });

  it('falls back to endurance when no goal is given', async () => {
    mockGenerate.mockResolvedValue([makeRb1Route()]);
    const { result } = renderHook(() => useAIGeneration());

    await act(async () => {
      await result.current.generate({
        duration_minutes: 60,
        start_coord: [-105, 40],
      });
    });

    expect(useRouteBuilderStore.getState().trainingGoal).toBe('endurance');
  });
});

describe('hard limits', () => {
  // Dense enough (≈100 m spacing) for the way matcher.
  const dense: [number, number][] = Array.from({ length: 60 }, (_, i) => [-105 + i * 0.001, 40]);
  const routeOf = (distance: number) => ({ ...makeRb1Route(distance, 300), coordinates: dense });
  beforeEach(() => {
    vi.clearAllMocks();
    useRouteBuilderStore.setState({ aiSuggestions: [], aiLimitCheck: null } as never);
  });

  const quiet = vi.fn(async (coords: ReadonlyArray<readonly [number, number]>) => ({
    ways: [{ id: 1, geometry: coords as [number, number][], tags: { highway: 'residential' } }],
    source: 'overpass' as const,
  }));
  const busy = vi.fn(async (coords: ReadonlyArray<readonly [number, number]>) => ({
    ways: [{ id: 1, geometry: coords as [number, number][], tags: { highway: 'primary', maxspeed: '55 mph' } }],
    source: 'overpass' as const,
  }));
  const ask = { goal: 'endurance', target_mode: 'distance' as const, distance_km: 40, start_coord: [-105, 40] as [number, number], route_profile: 'road' as const, route_shape: 'loop' as const, comfort_level: 2 as const, traffic_tolerance: 'low' as const };

  it('checks comfort before offering a route and records the check when applied', async () => {
    mockGenerate.mockResolvedValue([routeOf(41)]);
    const { result } = renderHook(() => useAIGeneration({ gateDeps: { fetchCorridorWays: quiet } }));
    await act(async () => {
      await result.current.generate(ask);
    });
    expect(result.current.suggestions).toHaveLength(1);
    act(() => {
      result.current.selectSuggestion(0);
    });
    const check = useRouteBuilderStore.getState().aiLimitCheck as { result: { passes: boolean }; offLimits: boolean };
    expect(check.result.passes).toBe(true);
    expect(check.offLimits).toBe(false);
  });

  it('shows the closest when no route meets the limits, then asks about it', async () => {
    mockGenerate.mockResolvedValue([routeOf(60), routeOf(43)]);
    const { result } = renderHook(() => useAIGeneration({ gateDeps: { fetchCorridorWays: busy } }));
    await act(async () => {
      await result.current.generate(ask);
    });
    // Built and shown: the closest is the one suggestion, labelled off-limits.
    expect(result.current.suggestions).toHaveLength(1);
    expect(result.current.suggestions[0].stats.distance_km).toBe(43);
    expect(result.current.limitMiss?.shown).toBe(true);
    expect(result.current.limitMiss?.comfortLevel).toBe(2);
    expect(result.current.limitMiss?.closest.stats.distance_km).toBe(43);
    expect(result.current.limitMiss?.summary).toMatch(/Comfort 2/);
    expect(result.current.limitMiss?.comfortLoopEligible).toBe(true);
    act(() => {
      result.current.selectSuggestion(0);
    });
    expect((useRouteBuilderStore.getState().aiLimitCheck as { offLimits: boolean }).offLimits).toBe(true);
    // "Keep this route" settles the ask and leaves the route.
    act(() => {
      result.current.dismissLimitMiss();
    });
    expect(result.current.limitMiss).toBeNull();
    expect(result.current.suggestions).toHaveLength(1);
  });

  it('never offers a stand-in route', async () => {
    mockGenerate.mockResolvedValue([{ ...routeOf(40), isFallback: true, fallbackTier: 3 }]);
    const { result } = renderHook(() => useAIGeneration({ gateDeps: { fetchCorridorWays: quiet } }));
    await act(async () => {
      await result.current.generate(ask);
    });
    expect(result.current.suggestions).toEqual([]);
    expect(result.current.limitMiss?.summary).toMatch(/stand-in/);
    // Held back, so the card offers it rather than asking about it.
    expect(result.current.limitMiss?.shown).toBe(false);
  });

  it('tries a non-AI comfort loop when nothing met the limits', async () => {
    mockGenerate.mockResolvedValue([routeOf(60)]);
    const validation = { level: 2, passes: true, total_m: 40000, flaggedStretches: [], blockedStretches: [], segments: [] };
    planLandingRoute.mockResolvedValue({
      outcome: 'ok',
      level: 2,
      route: { level: 2, coordinates: dense, waypoints: [dense[0], dense[30]], distance_m: 41000, validation },
      alternatives: [],
      refusal: null,
    });
    const { result } = renderHook(() => useAIGeneration({ gateDeps: { fetchCorridorWays: busy } }));
    await act(async () => {
      await result.current.generate(ask);
    });
    expect(result.current.limitMiss?.comfortLoopEligible).toBe(true);
    await act(async () => {
      await result.current.tryComfortLoop();
    });
    expect(planLandingRoute.mock.calls[0][0]).toMatchObject({ start: [-105, 40], surface: 'road', comfortLevel: 2 });
    expect(result.current.suggestions).toHaveLength(1);
    expect(result.current.suggestions[0].nonAi).toBe(true);
    expect(result.current.limitMiss).toBeNull();
    act(() => {
      result.current.selectSuggestion(0);
    });
    expect(useRouteBuilderStore.getState().routeOrigin).toBeNull();
  });

  it('says so when the comfort loop does not fit either', async () => {
    mockGenerate.mockResolvedValue([routeOf(60)]);
    planLandingRoute.mockResolvedValue({ outcome: 'refused', level: 2, route: null, alternatives: [], refusal: { message: 'x' } });
    const { result } = renderHook(() => useAIGeneration({ gateDeps: { fetchCorridorWays: busy } }));
    await act(async () => {
      await result.current.generate(ask);
    });
    let outcome: Awaited<ReturnType<typeof result.current.tryComfortLoop>> | null = null;
    await act(async () => {
      outcome = await result.current.tryComfortLoop();
    });
    expect(outcome).toEqual({ ok: false });
    expect(result.current.comfortLoopStatus).toBe('none');
    // The shown route stays on the map.
    expect(result.current.suggestions).toHaveLength(1);
    expect(result.current.suggestions[0].nonAi).toBeFalsy();
  });
});
