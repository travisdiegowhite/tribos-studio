import { describe, it, expect } from 'vitest';
import { rankDiscovery, surfaceOf, climbOf, distanceFit, comfortAt, bboxAround } from './rank.js';

const summary = (pct, passes) => ({ v: 1, levels: { 3: { within_pct: pct, passes } } });
const base = { center: [-105, 40], radius_km: 25, comfort_level: 3 };

describe('helpers', () => {
  it('maps surfaces and climbing', () => {
    expect(surfaceOf('gravel')).toBe('gravel');
    expect(surfaceOf('trail_run')).toBe('gravel');
    expect(surfaceOf('road')).toBe('paved');
    expect(surfaceOf('weird')).toBe(null);
    expect(climbOf(50, 100)).toBe('flat');
    expect(climbOf(50, 400)).toBe('rolling');
    expect(climbOf(50, 900)).toBe('hilly');
    expect(climbOf(0, 900)).toBe(null);
  });

  it('uses the same distance bands as the library', () => {
    expect(distanceFit(44, 40)).toBe('great');
    expect(distanceFit(49, 40)).toBe('good');
    expect(distanceFit(60, 40)).toBe('far');
    expect(distanceFit(60, null)).toBe(null);
  });

  it('reads comfort at the asked level only', () => {
    expect(comfortAt(summary(90, true), 3)).toEqual({ level: 3, within_pct: 90, passes: true });
    expect(comfortAt(summary(90, true), 2)).toBe(null);
  });

  it('builds a bbox of the right size', () => {
    const b = bboxAround([-105, 40], 11.132);
    expect(b.maxLat - b.minLat).toBeCloseTo(0.2, 5);
    expect(b.maxLng - b.minLng).toBeGreaterThan(0.2);
  });
});

describe('rankDiscovery', () => {
  it('puts a comfortable route first', () => {
    const out = rankDiscovery(
      [
        { id: 'busy', distance_km: 40, elevation_gain_m: 200, comfort_summary: summary(60, false), start: [-105, 40] },
        { id: 'quiet', distance_km: 40, elevation_gain_m: 200, comfort_summary: summary(98, true), start: [-105, 40.1] },
      ],
      base,
    );
    expect(out.map((r) => r.id)).toEqual(['quiet', 'busy']);
    expect(out[0].comfort.passes).toBe(true);
  });

  it('ranks an unchecked route between good and bad checks', () => {
    const out = rankDiscovery(
      [
        { id: 'bad', distance_km: 40, comfort_summary: summary(30, false), start: [-105, 40] },
        { id: 'none', distance_km: 40, comfort_summary: null, start: [-105, 40] },
        { id: 'good', distance_km: 40, comfort_summary: summary(95, true), start: [-105, 40] },
      ],
      base,
    );
    expect(out.map((r) => r.id)).toEqual(['good', 'none', 'bad']);
    expect(out[1].comfort).toBe(null);
  });

  it('weighs fit: distance, surface and climbing', () => {
    const out = rankDiscovery(
      [
        { id: 'long-road', distance_km: 90, elevation_gain_m: 300, surface_type: 'road', comfort_summary: summary(90, true), start: [-105, 40] },
        { id: 'gravel-40', distance_km: 41, elevation_gain_m: 300, surface_type: 'gravel', comfort_summary: summary(90, true), start: [-105, 40] },
      ],
      { ...base, target_km: 40, surface: 'gravel', climb: 'rolling' },
    );
    expect(out[0].id).toBe('gravel-40');
    expect(out[0].fit).toBe('great');
    expect(out[1].fit).toBe('far');
  });

  it('breaks ties by nearness and reports distance away', () => {
    const out = rankDiscovery(
      [
        { id: 'far', distance_km: 40, start: [-105, 40.15] },
        { id: 'near', distance_km: 40, start: [-105, 40.01] },
      ],
      base,
    );
    expect(out[0].id).toBe('near');
    expect(out[0].distance_away_km).toBeCloseTo(1.1, 1);
  });
});
