import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../types/geo';

const fetchForecastList = vi.fn();
vi.mock('../../../utils/forecastList', async (orig) => ({
  ...(await orig<typeof import('../../../utils/forecastList')>()),
  fetchForecastList: (...a: unknown[]) => fetchForecastList(...a),
}));

import { useWindPlanner } from '../useWindPlanner';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';

const LAT = 40;
const KM_LNG = 1 / (111.32 * Math.cos((LAT * Math.PI) / 180));
const KM_LAT = 1 / 111.32;
const at = (x: number, y: number): Coordinate => [-105 + x * KM_LNG, LAT + y * KM_LAT];
function leg(a: [number, number], b: [number, number]): Coordinate[] {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])));
  return Array.from({ length: n }, (_, i) => at(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n));
}
const LOOP = { coordinates: [...leg([0, 0], [10, 0]), ...leg([10, 0], [10, 5]), ...leg([10, 5], [0, 5]), ...leg([0, 5], [0, 0]), at(0, 0.05)] };
const LINE = { coordinates: [...leg([0, 0], [20, 0]), at(20, 0)] };

function list(deg: number) {
  const base = Math.floor(Date.now() / 3600_000) * 3600_000;
  return {
    tzOffsetMinutes: 0,
    slots: Array.from({ length: 40 }, (_, i) => ({
      forecastFor: new Date(base + i * 3 * 3600_000).toISOString(),
      windSpeed: 25,
      windDegrees: deg,
      windGust: 35,
      precipitationChance: 0,
    })),
  };
}

beforeEach(() => {
  fetchForecastList.mockReset();
  useRouteBuilderStore.setState({ rideStartAt: null });
});

describe('useWindPlanner', () => {
  it('stays idle until asked, then finds a plan', async () => {
    fetchForecastList.mockResolvedValue(list(90));
    const onReverse = vi.fn();
    const { result } = renderHook(() => useWindPlanner(LOOP, 2 * 3600, onReverse));
    expect(result.current.status).toBe('idle');
    expect(fetchForecastList).not.toHaveBeenCalled();
    expect(result.current.isLoop).toBe(true);
    await act(async () => {
      await result.current.find();
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.plan?.best.direction).toBe('reversed');
    expect(result.current.advice).toMatch(/other way round/);
    expect(fetchForecastList).toHaveBeenCalledTimes(1);
  });

  it('applies a start time and reverses the loop when the option says so', async () => {
    fetchForecastList.mockResolvedValue(list(90));
    const onReverse = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useWindPlanner(LOOP, 2 * 3600, onReverse));
    await act(async () => {
      await result.current.find();
    });
    const best = result.current.plan!.best;
    await act(async () => {
      await result.current.apply(best);
    });
    expect(useRouteBuilderStore.getState().rideStartAt).toBe(new Date(best.start_ms).toISOString());
    expect(onReverse).toHaveBeenCalledTimes(1);
  });

  it('does not offer a point-to-point route the other direction', async () => {
    fetchForecastList.mockResolvedValue(list(90));
    const { result } = renderHook(() => useWindPlanner(LINE, 2 * 3600, vi.fn()));
    expect(result.current.isLoop).toBe(false);
    await act(async () => {
      await result.current.find();
    });
    expect(result.current.plan?.bestPerDay.every((o) => o.direction === 'as_drawn')).toBe(true);
  });

  it('reports an unavailable forecast, and a ride too long for it', async () => {
    fetchForecastList.mockResolvedValue(null);
    const a = renderHook(() => useWindPlanner(LINE, 2 * 3600, vi.fn()));
    await act(async () => {
      await a.result.current.find();
    });
    expect(a.result.current.status).toBe('unavailable');

    fetchForecastList.mockResolvedValue(list(90));
    const b = renderHook(() => useWindPlanner(LINE, 6 * 24 * 3600, vi.fn()));
    await act(async () => {
      await b.result.current.find();
    });
    await waitFor(() => expect(b.result.current.status).toBe('too_far'));
  });

  it('also reads the far point on a long route', async () => {
    fetchForecastList.mockResolvedValue(list(90));
    const long = { coordinates: [...leg([0, 0], [60, 0]), at(60, 0)] };
    const { result } = renderHook(() => useWindPlanner(long, 3 * 3600, vi.fn()));
    await act(async () => {
      await result.current.find();
    });
    expect(fetchForecastList).toHaveBeenCalledTimes(2);
  });

  it('estimates the ride time from distance when nothing else knows it', async () => {
    fetchForecastList.mockResolvedValue(list(90));
    const { result } = renderHook(() => useWindPlanner(LINE, null, vi.fn()));
    await act(async () => {
      await result.current.find();
    });
    expect(result.current.status).toBe('ready');
  });
});
