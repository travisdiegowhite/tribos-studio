import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../utils/weather.js', () => ({
  getWeatherData: vi.fn(async () => ({ temperature: 5, windSpeed: 10, windDegrees: 90, windDirection: 'E' })),
  analyzeWindForRoute: vi.fn(() => ({ overall: { type: 'head', description: 'Mostly headwind' }, percentages: { headwind: 60, tailwind: 20, crosswind: 20, neutral: 0 } })),
}));

import { useRouteWeather, midpointIndexByDistance } from '../useRouteWeather';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';
import { getWeatherData, analyzeWindForRoute } from '../../../utils/weather.js';
import { clearForecastListCache } from '../../../utils/forecastList';

const COORDS = [
  [-105.27, 40.01],
  [-105.25, 40.02],
  [-105.23, 40.03],
];
const HOUR = 3600 * 1000;

function seed(startOffsetMs: number | null) {
  useRouteBuilderStore.setState({
    routeGeometry: { type: 'LineString', coordinates: COORDS },
    routeStats: { distance_km: 20, elevation_gain_m: 100, duration_s: 2 * 3600 },
    rideStartAt: startOffsetMs == null ? null : new Date(Date.now() + startOffsetMs).toISOString(),
  });
}

let fetchMock: ReturnType<typeof vi.fn>;
// Hourly slots from now, each with its hours-out as the temperature.
function listBody() {
  const base = Math.floor(Date.now() / HOUR) * HOUR;
  return {
    success: true,
    source: 'openweathermap',
    tzOffsetMinutes: 0,
    slots: Array.from({ length: 120 }, (_, i) => ({
      forecastFor: new Date(base + i * HOUR).toISOString(),
      temperature: Math.round((base + i * HOUR - Date.now()) / HOUR),
      windSpeed: 20,
      windDegrees: 270,
      windDirection: 'W',
      location: 'Boulder',
    })),
  };
}
beforeEach(() => {
  clearForecastListCache();
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => listBody() }));
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(getWeatherData).mockClear();
  vi.mocked(analyzeWindForRoute).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('useRouteWeather — planned start', () => {
  it('forecasts start, midway and finish at their arrival times; wind from midway', async () => {
    seed(24 * HOUR);
    const { result } = renderHook(() => useRouteWeather());
    await act(async () => {
      await result.current.refresh();
    });
    // One list read per ~1 km cell: these three points are ~2 km apart.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0][0])).toContain('mode=list');
    const temps = result.current.timeline!.map((p) => p.weather?.temperature);
    // 2 h ride from +24 h: start +24, midway +25, finish +26.
    expect(temps).toEqual([24, 25, 26]);
    expect(result.current.weather?.temperature).toBe(24);
    expect(analyzeWindForRoute).toHaveBeenCalledWith(COORDS, 270, 20);
    expect(getWeatherData).not.toHaveBeenCalled();
  });

  it('says the forecast is too far out beyond five days, without fetching', async () => {
    seed(6 * 24 * HOUR);
    const { result } = renderHook(() => useRouteWeather());
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.forecastNote).toBe('too_far');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses current conditions when no start is planned', async () => {
    seed(null);
    const { result } = renderHook(() => useRouteWeather());
    await act(async () => {
      await result.current.refresh();
    });
    expect(getWeatherData).toHaveBeenCalledTimes(1);
    expect(result.current.timeline).toBeNull();
  });

  it('times the points with the rider’s ETA when the page has one', async () => {
    seed(24 * HOUR);
    const { result } = renderHook(() => useRouteWeather(() => 4 * 3600));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.timeline!.map((p) => p.weather?.temperature)).toEqual([24, 26, 28]);
  });

  it('reads one forecast for a loop’s start and finish', async () => {
    useRouteBuilderStore.setState({
      routeGeometry: { type: 'LineString', coordinates: [[-105.27, 40.01], [-105.2, 40.05], [-105.27, 40.0101]] },
      routeStats: { distance_km: 20, elevation_gain_m: 100, duration_s: 2 * 3600 },
      rideStartAt: new Date(Date.now() + 24 * HOUR).toISOString(),
    });
    const { result } = renderHook(() => useRouteWeather());
    await act(async () => {
      await result.current.refresh();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats mock forecast data as unavailable', async () => {
    fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ success: true, source: 'mock', slots: [] }) }));
    seed(24 * HOUR);
    const { result } = renderHook(() => useRouteWeather());
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.status).toBe('error');
  });
});

describe('midpointIndexByDistance', () => {
  it('picks the middle by distance, not by point count', () => {
    // Dense points at the start, one far point at the end.
    const c = [[0, 0], [0.0001, 0], [0.0002, 0], [0.0003, 0], [1, 0]];
    expect(midpointIndexByDistance(c)).toBe(4);
  });
});
