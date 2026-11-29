/**
 * forecastList — the browser's read of /api/weather-forecast?mode=list: every
 * 3-hour slot of the 5-day forecast for a point, cached in memory for 30
 * minutes per ~1 km cell. The route builder's planned-start weather and the
 * wind planner share it, so a loop's start and finish (the same cell) cost
 * one call, and planning after checking the weather costs none.
 *
 * Mock data (no API key, upstream down) is treated as no forecast.
 */
import type { PointForecast } from './windPlanner';

export interface ForecastListSlot {
  forecastFor: string;
  temperature: number;
  feelsLike: number;
  windSpeed: number;
  windDirection: string;
  windDegrees: number;
  windGust: number | null;
  description: string;
  conditions: string;
  humidity: number;
  location: string;
  precipitationChance: number | null;
}

export interface ForecastList {
  slots: ForecastListSlot[];
  tzOffsetMinutes: number;
}

export const FORECAST_CACHE_MS = 30 * 60 * 1000;
const cache = new Map<string, { at: number; value: Promise<ForecastList | null> }>();

function cellKey(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

export function fetchForecastList(lat: number, lng: number, fetchImpl: typeof fetch = fetch): Promise<ForecastList | null> {
  const key = cellKey(lat, lng);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FORECAST_CACHE_MS) return hit.value;
  const value = (async (): Promise<ForecastList | null> => {
    try {
      const res = await fetchImpl(`/api/weather-forecast?mode=list&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`);
      if (!res.ok) return null;
      const body = (await res.json()) as { success?: boolean; source?: string; slots?: ForecastListSlot[]; tzOffsetMinutes?: number };
      if (!body?.success || body.source === 'mock' || !Array.isArray(body.slots) || body.slots.length === 0) return null;
      return { slots: body.slots, tzOffsetMinutes: Number(body.tzOffsetMinutes) || 0 };
    } catch {
      return null;
    }
  })();
  cache.set(key, { at: Date.now(), value });
  // A failure isn't cached: the next ask tries again.
  void value.then((v) => {
    if (!v && cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}

export function clearForecastListCache(): void {
  cache.clear();
}

/** The slot nearest `t_ms`, within 3 h before the first slot and 90 min after the last. */
export function nearestSlot<T extends { forecastFor: string }>(slots: ReadonlyArray<T>, t_ms: number): T | null {
  if (!slots.length || !Number.isFinite(t_ms)) return null;
  const first = Date.parse(slots[0].forecastFor);
  const last = Date.parse(slots[slots.length - 1].forecastFor);
  if (t_ms < first - 3 * 3600_000 || t_ms > last + 90 * 60_000) return null;
  let best = slots[0];
  for (const s of slots) {
    if (Math.abs(Date.parse(s.forecastFor) - t_ms) < Math.abs(Date.parse(best.forecastFor) - t_ms)) best = s;
  }
  return best;
}

export function toPointForecast(at: [number, number], list: ForecastList): PointForecast {
  return { at, slots: list.slots, tzOffsetMinutes: list.tzOffsetMinutes };
}
