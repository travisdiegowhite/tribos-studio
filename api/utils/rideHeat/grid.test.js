import { describe, it, expect } from 'vitest';
import {
  lngLatToCell,
  cellCenter,
  levelForZoom,
  cellRange,
  cellsForLine,
  aggregateActivities,
  noveltyOf,
  isIndoorActivity,
  decodeToLngLat,
} from './grid.js';
import { encodeThumbPolyline } from '../polylineEncode.js';

// ~1 km due north from (-105, 40), a point every ~100 m.
const north = (lng = -105, n = 10) => Array.from({ length: n + 1 }, (_, i) => [lng, 40 + i * 0.0009]);

describe('tile math', () => {
  it('matches known tiles', () => {
    expect(lngLatToCell(0, 0, 1)).toEqual({ x: 1, y: 1 });
    expect(lngLatToCell(-180, 85, 2)).toEqual({ x: 0, y: 0 });
    // Boulder at z=13 (standard slippy-map numbering).
    expect(lngLatToCell(-105.27, 40.015, 13)).toEqual({ x: 1700, y: 3100 });
  });

  it('round-trips a cell center', () => {
    const c = lngLatToCell(-105.27, 40.015, 19);
    const [lng, lat] = cellCenter(c.x, c.y, 19);
    expect(lngLatToCell(lng, lat, 19)).toEqual(c);
  });

  it('picks a level for the map zoom', () => {
    expect([14, 13, 12, 10, 8].map(levelForZoom)).toEqual([19, 19, 17, 15, 13]);
  });

  it('covers a bbox', () => {
    const r = cellRange({ minLng: -105.01, minLat: 40, maxLng: -105, maxLat: 40.01 }, 19);
    expect(r.maxX).toBeGreaterThan(r.minX);
    expect(r.maxY).toBeGreaterThan(r.minY);
  });
});

describe('cellsForLine', () => {
  it('fills every cell along a sparse segment', () => {
    const sparse = cellsForLine([[-105, 40], [-105, 40.009]]); // one 1 km segment
    const dense = cellsForLine(north());
    expect(sparse.size).toBe(dense.size);
    expect(sparse.size).toBeGreaterThanOrEqual(17); // ~1000 m / ~58 m cells
  });

  it('skips a long jump instead of drawing it', () => {
    const jump = cellsForLine([[-105, 40], [-104.9, 40]]); // ~8.5 km
    expect(jump.size).toBe(2);
  });
});

describe('aggregateActivities', () => {
  it('counts each activity once per cell, at every level', () => {
    const loop = [...north(), ...north().reverse()]; // there and back on one road
    const cells = aggregateActivities([
      { sport: 'cycling', coords: loop, start_date: '2026-10-01T08:00:00Z' },
      { sport: 'cycling', polyline: encodeThumbPolyline(north(), 500), start_date: '2026-11-02T08:00:00Z' },
      { sport: 'running', coords: north(), start_date: '2026-11-03T08:00:00Z' },
      { sport: 'other', coords: north() },
    ]);
    const z19 = [...cells.values()].filter((c) => c.z === 19 && c.sport === 'cycling');
    expect(z19.length).toBeGreaterThan(10);
    expect(z19.every((c) => c.rides === 2)).toBe(true);
    expect(z19[0].last_ridden).toBe('2026-11-02');
    const z13 = [...cells.values()].filter((c) => c.z === 13 && c.sport === 'cycling');
    expect(z13).toHaveLength(1);
    expect(z13[0].rides).toBe(2);
    expect([...cells.values()].some((c) => c.sport === 'running')).toBe(true);
    expect([...cells.values()].some((c) => c.sport === 'other')).toBe(false);
  });

  it('decodes to [lng, lat]', () => {
    expect(decodeToLngLat(encodeThumbPolyline([[-105, 40], [-105.1, 40.1]]))[0]).toEqual([-105, 40]);
  });
});

describe('noveltyOf', () => {
  const ridden = cellsForLine(north());

  it('reads a ridden road as not new', () => {
    expect(noveltyOf(north(), ridden)).toMatchObject({ new_pct: 0, new_km: 0 });
  });

  it('reads a road 300 m away as new', () => {
    const parallel = north(-105 + 0.0035); // ~300 m east
    const n = noveltyOf(parallel, ridden);
    expect(n.new_pct).toBe(100);
    expect(n.new_km).toBeCloseTo(1, 1);
  });

  it('counts a neighbouring cell as ridden (GPS offset)', () => {
    const offset = north(-105 + 0.0004); // ~34 m east
    expect(noveltyOf(offset, ridden).new_pct).toBe(0);
  });

  it('splits a half-new route', () => {
    const route = [...north(), [-105.01, 40.009]]; // then ~850 m west on new road
    const n = noveltyOf(route, ridden);
    expect(n.new_pct).toBeGreaterThan(35);
    expect(n.new_pct).toBeLessThan(55);
  });
});

describe('isIndoorActivity', () => {
  it('spots trainers and virtual rides', () => {
    expect(isIndoorActivity({ trainer: true })).toBe(true);
    expect(isIndoorActivity({ type: 'VirtualRide' })).toBe(true);
    expect(isIndoorActivity({ sport_type: 'VirtualRun' })).toBe(true);
    expect(isIndoorActivity({ type: 'Ride', trainer: false })).toBe(false);
  });
});

describe('timing', () => {
  it('aggregates a large page fast enough for the build budget', () => {
    // 200 dense activities of ~1,500 points each (FIT-sized), ~25 km each.
    const rows = Array.from({ length: 200 }, (_, k) => ({
      sport: 'cycling',
      start_date: '2026-01-01',
      coords: Array.from({ length: 1500 }, (_, i) => [-105 + (k % 20) * 0.01 + i * 0.00017, 40 + Math.sin(i / 50) * 0.01]),
    }));
    const t0 = performance.now();
    aggregateActivities(rows);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(4000);
  });
});
