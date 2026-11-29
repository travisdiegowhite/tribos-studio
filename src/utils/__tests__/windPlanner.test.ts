import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../../types/geo';
import {
  WIND_PLANNER_COPY,
  bestWindows,
  isWorthSuggesting,
  rideWind,
  windAdvice,
  windAt,
  type ForecastSlot,
  type PointForecast,
} from '../windPlanner';

const LAT = 40;
const KM_LNG = 1 / (111.32 * Math.cos((LAT * Math.PI) / 180));
const KM_LAT = 1 / 111.32;
const at = (x_km: number, y_km: number): Coordinate => [-105 + x_km * KM_LNG, LAT + y_km * KM_LAT];

/** A leg from a to b in 1 km steps. */
function leg(a: [number, number], b: [number, number]): Coordinate[] {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])));
  return Array.from({ length: n }, (_, i) => at(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n));
}

// East 10 km, north 5, west 10, south 5: the long legs are east (first third)
// and west (from halfway), so the two directions differ under a steady wind.
const LOOP: Coordinate[] = [
  ...leg([0, 0], [10, 0]),
  ...leg([10, 0], [10, 5]),
  ...leg([10, 5], [0, 5]),
  ...leg([0, 5], [0, 0]),
  at(0, 0),
];
const EAST: Coordinate[] = [...leg([0, 0], [20, 0]), at(20, 0)];

const T0 = Date.parse('2026-12-01T00:00:00Z');
function slots(fn: (t_ms: number) => Partial<ForecastSlot>, days = 5): ForecastSlot[] {
  return Array.from({ length: days * 8 }, (_, i) => {
    const t = T0 + i * 3 * 3600_000;
    return { forecastFor: new Date(t).toISOString(), windSpeed: 20, windDegrees: 270, windGust: 30, precipitationChance: 0, ...fn(t) };
  });
}
const steady = (deg: number): PointForecast[] => [{ at: at(0, 0), slots: slots(() => ({ windDegrees: deg })), tzOffsetMinutes: 0 }];
const RIDE_S = 2 * 3600;

describe('windAt', () => {
  const s = slots((t) => ({ windDegrees: t === T0 ? 350 : 10, windSpeed: t === T0 ? 10 : 20 }));
  it('interpolates speed, and direction through north', () => {
    const w = windAt(s, T0 + 1.5 * 3600_000)!;
    expect(w.speed_kmh).toBeCloseTo(15, 5);
    expect(Math.min(w.degrees, 360 - w.degrees)).toBeLessThan(1);
  });
  it('is null outside the forecast', () => {
    expect(windAt(s, T0 - 4 * 3600_000)).toBeNull();
    expect(windAt(s, T0 + 6 * 24 * 3600_000)).toBeNull();
    expect(windAt([], T0)).toBeNull();
  });
});

describe('rideWind', () => {
  it('reads a headwind riding into it and a tailwind with it', () => {
    const into = rideWind(EAST, T0 + 9 * 3600_000, RIDE_S, steady(90))!;
    const withIt = rideWind(EAST, T0 + 9 * 3600_000, RIDE_S, steady(270))!;
    expect(into.avgHead_kmh).toBeCloseTo(20, 0);
    expect(into.headKm).toBeCloseTo(20, 0);
    expect(withIt.avgHead_kmh).toBeCloseTo(-20, 0);
    expect(withIt.tailKm).toBeCloseTo(20, 0);
  });
  it('is null when the ride runs past the forecast', () => {
    expect(rideWind(EAST, T0 + 4.9 * 24 * 3600_000, 6 * 3600, steady(90))).toBeNull();
  });
});

describe('bestWindows', () => {
  const opts = { isLoop: true, now_ms: T0 };

  it('picks the direction that keeps the wind behind you on the way home', () => {
    // Wind from the east: as drawn the first leg is into it and the west leg
    // home is with it, but reversed puts the whole west leg in the last third.
    expect(bestWindows(LOOP, RIDE_S, steady(90), opts)!.best.direction).toBe('reversed');
    // Wind from the west flips it.
    expect(bestWindows(LOOP, RIDE_S, steady(270), opts)!.best.direction).toBe('as_drawn');
  });

  it('never tells a point-to-point route to reverse', () => {
    const plan = bestWindows(EAST, RIDE_S, steady(90), { ...opts, isLoop: false })!;
    expect(plan.best.direction).toBe('as_drawn');
    expect(plan.bestPerDay.every((o) => o.direction === 'as_drawn')).toBe(true);
  });

  it('finds the calm window when the wind drops on one afternoon', () => {
    const fc: PointForecast[] = [{
      at: at(0, 0),
      tzOffsetMinutes: 0,
      slots: slots((t) => {
        const h = (t - T0) / 3600_000;
        return { windDegrees: 90, windSpeed: h >= 36 && h <= 45 ? 2 : 30 };
      }),
    }];
    const plan = bestWindows(EAST, RIDE_S, fc, { ...opts, isLoop: false })!;
    expect(plan.best.dayKey).toBe('2026-12-02');
    expect(plan.best.start_ms).toBeGreaterThanOrEqual(T0 + 36 * 3600_000);
    expect(plan.best.label).toMatch(/^Wed 1[2-9]:00$/);
    expect(plan.gain_kmh!).toBeGreaterThan(20);
    expect(plan.bestPerDay.map((o) => o.dayKey)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  });

  it('ranks likely rain after dry starts', () => {
    const fc: PointForecast[] = [{
      at: at(0, 0),
      tzOffsetMinutes: 0,
      slots: slots((t) => {
        const h = (t - T0) / 3600_000;
        const calm = h >= 36 && h <= 45;
        return { windDegrees: 90, windSpeed: calm ? 2 : 30, precipitationChance: calm ? 90 : 0 };
      }),
    }];
    const plan = bestWindows(EAST, RIDE_S, fc, { ...opts, isLoop: false })!;
    expect(plan.best.rainLikely).toBe(false);
  });

  it('only starts in daylight hours, local to the route', () => {
    const fc: PointForecast[] = [{ ...steady(90)[0], tzOffsetMinutes: -420 }];
    const plan = bestWindows(EAST, RIDE_S, fc, { ...opts, isLoop: false })!;
    for (const o of plan.bestPerDay) {
      const local = new Date(o.start_ms - 420 * 60_000).getUTCHours();
      expect(local).toBeGreaterThanOrEqual(6);
      expect(local).toBeLessThanOrEqual(19);
    }
  });

  it('is null when no start fits the ride in the forecast', () => {
    expect(bestWindows(EAST, 6 * 24 * 3600, steady(90), opts)).toBeNull();
    expect(bestWindows(EAST, RIDE_S, [], opts)).toBeNull();
  });
});

describe('windAdvice', () => {
  it('names the direction, the start and the gain', () => {
    const plan = bestWindows(LOOP, RIDE_S, steady(90), { isLoop: true, now_ms: T0, current_ms: T0 + 9 * 3600_000 })!;
    const text = windAdvice(plan, true)!;
    // A steady wind barely changes the average; the gain is on the way home.
    expect(text).toMatch(/^Ride it the other way round, starting \w{3} \d{1,2}:00: about the same wind overall, but \d+ km\/h less headwind over the last third/);
    expect(isWorthSuggesting(plan)).toBe(true);
  });

  it('states the overall gain when the wind changes', () => {
    const fc: PointForecast[] = [{
      at: at(0, 0),
      tzOffsetMinutes: 0,
      slots: slots((t) => ({ windDegrees: 90, windSpeed: (t - T0) / 3600_000 >= 36 && (t - T0) / 3600_000 <= 45 ? 2 : 30 })),
    }];
    const plan = bestWindows(EAST, RIDE_S, fc, { isLoop: false, now_ms: T0, current_ms: T0 + 9 * 3600_000 })!;
    expect(windAdvice(plan, false)).toMatch(/^Ride it as drawn, starting Wed \d{1,2}:00: about \d+ km\/h less headwind than riding now/);
  });

  it('says so when nothing beats the plan', () => {
    const plan = bestWindows(EAST, RIDE_S, steady(0), { isLoop: false, now_ms: T0, current_ms: T0 + 9 * 3600_000 })!;
    expect(windAdvice(plan)).toMatch(/^Nothing in the forecast beats riding now by much: (little wind|about \d+ km\/h (head|tail)wind) on average\.$/);
    expect(isWorthSuggesting(plan)).toBe(false);
    expect(windAdvice(null)).toBeNull();
  });

  it('has no absolutes', () => {
    const ABSOLUTES = /\b(never|always|guarantee[sd]?|guaranteed)\b/i;
    const plans = [steady(90), steady(270), steady(0)].map((fc) => bestWindows(LOOP, RIDE_S, fc, { isLoop: true, now_ms: T0 }));
    const texts = [...Object.values(WIND_PLANNER_COPY), ...plans.map((p) => windAdvice(p) ?? '')];
    for (const t of texts) expect(t).not.toMatch(ABSOLUTES);
  });
});
