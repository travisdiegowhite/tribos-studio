import { describe, expect, it } from 'vitest';
import {
  allStageCopy,
  breakWindows,
  daysFromBreaks,
  flatProfile,
  moveBreak,
  planBreaks,
  planBreaksByTime,
  sliceProfile,
  resupplyNear,
  snapBreaks,
  type ProfilePoint,
  type StagePlace,
} from '../stagePlanner';

/** 300 km: flat for 150 km, then a steady climb of 3000 m over the last 150 km. */
const hilly: ProfilePoint[] = Array.from({ length: 301 }, (_, i) => ({
  distance_km: i,
  elevation_m: i <= 150 ? 100 : 100 + (i - 150) * 20,
}));
const flat = flatProfile(300);

const place = (id: string, category: string, km: number, offRoute_m = 200): StagePlace => ({
  id,
  name: id,
  category,
  lat: 40,
  lon: -105,
  km,
  offRoute_m,
});

describe('planBreaks', () => {
  it('splits a flat route into equal days', () => {
    const b = planBreaks(flat, { mode: 'days', value: 3 });
    expect(b.map((x) => Math.round(x))).toEqual([100, 200]);
  });

  it('gives the hilly half shorter days (equal effort)', () => {
    const b = planBreaks(hilly, { mode: 'days', value: 2 });
    // Effort = km + climb/100 = 300 + 30 → half is 165: past the flat 150 km.
    expect(b[0]).toBeGreaterThan(150);
    const days = daysFromBreaks(hilly, b);
    expect(days[1].distance_km).toBeLessThan(days[0].distance_km);
    expect(Math.round(days[0].distance_km + days[1].distance_km)).toBe(300);
  });

  it('per-day distance merges a short remainder', () => {
    expect(planBreaks(flat, { mode: 'distance', value: 100 }).map(Math.round)).toEqual([100, 200]);
    // 300 / 140 → 140, 280; the last 20 km (<25% of 140) joins day 2.
    expect(planBreaks(flat, { mode: 'distance', value: 140 }).map(Math.round)).toEqual([140]);
  });

  it('per-day climbing', () => {
    const b = planBreaks(hilly, { mode: 'climbing', value: 1000 });
    expect(b.map(Math.round)).toEqual([200, 250]);
  });

  it('per-day hours from the rider’s ETA', () => {
    const b = planBreaks(flat, { mode: 'time', value: 4, secondsAtKm: (km) => (km / 25) * 3600 });
    expect(b.map(Math.round)).toEqual([100, 200]);
    expect(planBreaks(flat, { mode: 'time', value: 4 })).toEqual([]);
  });

  it('one day when the route fits', () => {
    expect(planBreaks(flat, { mode: 'distance', value: 400 })).toEqual([]);
    expect(planBreaks(flat, { mode: 'days', value: 1 })).toEqual([]);
  });
});

describe('daysFromBreaks', () => {
  it('reports distance, climbing and descent per day', () => {
    const days = daysFromBreaks(hilly, [150, 225]);
    expect(days.map((d) => Math.round(d.distance_km))).toEqual([150, 75, 75]);
    expect(days.map((d) => Math.round(d.gain_m))).toEqual([0, 1500, 1500]);
    expect(days[0].loss_m).toBe(0);
  });
});

describe('snapBreaks', () => {
  const opts = { total_km: 300, overnight: 'either' as const };

  it('picks the nearest overnight place within the window', () => {
    const places = [place('far', 'lodging', 125), place('near', 'camping', 103), place('shop', 'groceries', 100)];
    const [s] = snapBreaks([100], places, opts);
    expect(s.place?.id).toBe('near');
    expect(s.km).toBe(103);
    expect(s.options.map((p) => p.id)).toEqual(['near']);
    expect(breakWindows([100], 300)).toEqual([15]);
  });

  it('respects the rider’s preference and keeps the ideal km without a place', () => {
    const places = [place('camp', 'camping', 101)];
    const [s] = snapBreaks([100], places, { ...opts, overnight: 'lodging' });
    expect(s.place).toBeNull();
    expect(s.km).toBe(100);
  });

  it('weighs distance off the route', () => {
    // 3 km further but on the route beats 1 km closer and 1.9 km off it (3.8 km there and back).
    const places = [place('on', 'lodging', 103, 100), place('off', 'lodging', 101, 1900)];
    expect(snapBreaks([100], places, opts)[0].place?.id).toBe('on');
  });

  it('keeps breaks in order and at least 10 km apart', () => {
    const places = [place('a', 'lodging', 108), place('b', 'lodging', 132)];
    const s = snapBreaks([100, 140], places, opts);
    expect(s[0].km).toBe(108);
    // b (132) is inside break 2's window but would leave a 24 km day — allowed;
    // anything closer than 10 km to the previous stop is not.
    expect(s[1].km - s[0].km).toBeGreaterThanOrEqual(10);
    const tight = snapBreaks([100, 112], [place('a', 'lodging', 108), place('c', 'lodging', 113)], opts);
    expect(tight[1].km - tight[0].km).toBeGreaterThanOrEqual(10);
  });
});

describe('resupplyNear / moveBreak', () => {
  it('lists groceries and water before the stop', () => {
    const [day] = daysFromBreaks(flat, [100]);
    const out = resupplyNear(day, [place('g1', 'groceries', 50), place('g2', 'groceries', 85), place('w', 'water', 101), place('l', 'lodging', 99)]);
    expect(out.map((p) => p.id)).toEqual(['g2', 'w']);
  });

  it('moves a break within its neighbours', () => {
    expect(moveBreak([100, 200], 0, 150, 300)).toEqual([150, 200]);
    expect(moveBreak([100, 200], 0, 195, 300)).toEqual([190, 200]);
    expect(moveBreak([100, 200], 1, 299, 300)).toEqual([100, 290]);
  });

  it('copy has no absolutes', () => {
    for (const s of allStageCopy()) expect(s).not.toMatch(/\b(never|always|guarantee[sd]?)\b/i);
  });
});

describe('planBreaksByTime / sliceProfile', () => {
  // 20 km/h flat, with a fatigue factor that slows after 100 km of the day.
  const eta = (p: ProfilePoint[]) => {
    let t = 0;
    const segments = [];
    for (let i = 1; i < p.length; i++) {
      const d = p[i].distance_km - p[i - 1].distance_km;
      const speed = p[i].distance_km > 100 ? 15 : 20;
      t += (d / speed) * 3600;
      segments.push({ distanceKm: p[i].distance_km, cumulativeSeconds: t });
    }
    return { totalSeconds: t, segments };
  };
  const long = Array.from({ length: 301 }, (_, i) => ({ distance_km: i, elevation_m: 0 }));

  it('resets fatigue each day', () => {
    // 5 h at 20 km/h = 100 km per day, each day from its own start.
    expect(planBreaksByTime(long, 5, eta).map(Math.round)).toEqual([100, 200]);
  });

  it('merges a short last day and handles no ETA', () => {
    // 7.5 h: 100 km in 5 h, then 37.5 km at 15 km/h; the last 25 km (1.25 h) joins day 2.
    expect(planBreaksByTime(long, 7.5, eta).map(Math.round)).toEqual([138]);
    expect(planBreaksByTime(long, 5, () => null)).toEqual([]);
  });

  it('slices and rebases the profile', () => {
    const s = sliceProfile(hilly, 140.5, 160.5);
    expect(s[0]).toEqual({ distance_km: 0, elevation_m: 100 });
    expect(s[s.length - 1].distance_km).toBeCloseTo(20);
    expect(s[s.length - 1].elevation_m).toBeCloseTo(310);
  });
});
