import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trackRouteBuilder = vi.fn();
vi.mock('../routeBuilderTelemetry', () => ({
  trackRouteBuilder: (...a: unknown[]) => trackRouteBuilder(...a),
}));

vi.mock('../stadiaMapsRouter', () => ({
  getStadiaMapsRoute: vi.fn(),
  isStadiaMapsAvailable: vi.fn(() => true),
}));

vi.mock('../brouter', () => ({
  getBRouterDirections: vi.fn(),
  selectBRouterProfile: vi.fn(() => 'trekking'),
  BROUTER_PROFILES: {
    TREKKING: 'trekking',
    FASTBIKE: 'fastbike',
    SAFETY: 'safety',
    GRAVEL: 'gravel',
    MTB: 'mtb',
  },
}));

const gatherCandidates = vi.fn();
const pickCalmest = vi.fn();
vi.mock('../routeAlternates', () => ({
  gatherCandidates: (...a: unknown[]) => gatherCandidates(...a),
  pickCalmest: (...a: unknown[]) => pickCalmest(...a),
}));

import {
  getSmartCyclingRoute as getSmartCyclingRouteRaw,
  clearSmartRouteCache,
  brouterPrimaryRoadEnabled,
} from '../smartCyclingRouter';
import { getBRouterDirections } from '../brouter';
import { getStadiaMapsRoute } from '../stadiaMapsRouter';

const getSmartCyclingRoute = getSmartCyclingRouteRaw as unknown as (
  waypoints: [number, number][],
  options?: {
    profile?: string;
    trainingGoal?: string;
    alternates?: boolean;
    preferences?: unknown;
    useHills?: number | null;
    mapboxToken?: string | null;
  },
) => Promise<{
  coordinates: [number, number][];
  source?: string;
  confidence?: number;
}>;

const mockBRouter = vi.mocked(getBRouterDirections);
const mockStadia = vi.mocked(getStadiaMapsRoute);

const WAYPOINTS: [number, number][] = [
  [-105.27, 40.01],
  [-105.3, 40.05],
];

function fakeRoute() {
  return {
    coordinates: Array.from({ length: 20 }, (_, i) => [-105.27 - i * 0.001, 40.01 + i * 0.001]),
    distance_m: 5000,
    duration_s: 900,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearSmartRouteCache();
  vi.stubEnv('VITE_BROUTER_PRIMARY_ROAD', 'false');
  mockBRouter.mockResolvedValue(fakeRoute() as never);
  mockStadia.mockResolvedValue(fakeRoute() as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('smartCyclingRouter — Phase 3c BRouter primary road', () => {
  it('defaults to Stadia primary when VITE_BROUTER_PRIMARY_ROAD is unset/false', async () => {
    expect(brouterPrimaryRoadEnabled()).toBe(false);
    const route = await getSmartCyclingRoute(WAYPOINTS, { profile: 'road' });
    expect(mockStadia).toHaveBeenCalledTimes(1);
    expect(mockBRouter).not.toHaveBeenCalled();
    expect(route.source).toBe('stadia_maps');
  });

  it('uses BRouter with explicit Tribos Comfort 1–5 + avoid + hills params as primary when enabled', async () => {
    vi.stubEnv('VITE_BROUTER_PRIMARY_ROAD', 'true');
    expect(brouterPrimaryRoadEnabled()).toBe(true);

    const route = await getSmartCyclingRoute(WAYPOINTS, {
      profile: 'road',
      trainingGoal: 'intervals',
      alternates: true,
      useHills: 0.1,
      preferences: {
        comfortLevel: 1,
        trafficTolerance: 'low',
        avoid: { mainRoads: true, unpaved: true },
      },
    });

    expect(mockBRouter).toHaveBeenCalledTimes(1);
    expect(mockStadia).not.toHaveBeenCalled();
    expect(gatherCandidates).not.toHaveBeenCalled();
    expect(route.source).toBe('brouter_road');
    expect(route.confidence).toBe(1.0);

    const [, brouterOpts] = mockBRouter.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(brouterOpts).toMatchObject({
      profile: 'trekking',
      comfortLevel: 1,
      avoidMainRoads: true,
      avoidUnpaved: true,
      useHills: 0.1,
      forceTribos: true,
      tribos: {
        template: 'road',
        comfort_level: 1,
        avoid_unsafe: true,
        avoid_unpaved: true,
        consider_elevation: true,
        uphillcost: 128,
        downhillcost: 92,
      },
    });
  });

  it('applies BRouter primary to commuting routes as well', async () => {
    vi.stubEnv('VITE_BROUTER_PRIMARY_ROAD', 'true');
    const route = await getSmartCyclingRoute(WAYPOINTS, {
      profile: 'commuting',
      preferences: { comfortLevel: 2 },
    });
    expect(mockBRouter).toHaveBeenCalledTimes(1);
    expect(mockStadia).not.toHaveBeenCalled();
    expect(route.source).toBe('brouter_road');
  });

  it('falls back to Stadia Maps and records fallback telemetry when BRouter returns null', async () => {
    vi.stubEnv('VITE_BROUTER_PRIMARY_ROAD', 'true');
    mockBRouter.mockResolvedValueOnce(null as never);

    const route = await getSmartCyclingRoute(WAYPOINTS, {
      profile: 'road',
      preferences: { comfortLevel: 3 },
      useHills: 0.8,
    });

    expect(mockBRouter).toHaveBeenCalledTimes(1);
    expect(mockStadia).toHaveBeenCalledTimes(1);
    expect(route.source).toBe('stadia_maps');
    expect(route.confidence).toBe(0.9);
    expect(trackRouteBuilder).toHaveBeenCalledWith(
      'provider_fallback_chain_advanced',
      expect.objectContaining({
        from_provider: 'brouter',
        to_provider: 'stadia',
        failure_reason: 'brouter_no_route',
      }),
    );
  });

  it('separates cache entries between flag off and flag on', async () => {
    vi.stubEnv('VITE_BROUTER_PRIMARY_ROAD', 'false');
    const legacy = await getSmartCyclingRoute(WAYPOINTS, { profile: 'road' });
    expect(legacy.source).toBe('stadia_maps');

    vi.stubEnv('VITE_BROUTER_PRIMARY_ROAD', 'true');
    const primary = await getSmartCyclingRoute(WAYPOINTS, { profile: 'road' });
    expect(primary.source).toBe('brouter_road');
    expect(mockStadia).toHaveBeenCalledTimes(1);
    expect(mockBRouter).toHaveBeenCalledTimes(1);
  });
});
