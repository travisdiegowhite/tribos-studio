import { describe, it, expect } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import { summarizeComfort, comfortChipText } from '../comfortSummary';

const LAT = 40;
const STEP_DEG = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const line = (n: number): Coordinate[] => Array.from({ length: n + 1 }, (_, i) => [-105 + i * STEP_DEG, LAT] as Coordinate);

describe('summarizeComfort', () => {
  it('checks every level from the same ways', () => {
    const coords = line(20);
    const ways: TaggedWay[] = [
      { id: -1, geometry: coords.slice(0, 11), tags: { highway: 'residential' } },
      { id: -2, geometry: coords.slice(10), tags: { highway: 'secondary', maxspeed: '50 mph' } },
    ];
    const s = summarizeComfort(coords, ways, undefined, new Date('2026-11-29T00:00:00Z'))!;
    expect(s.v).toBe(1);
    expect(Object.keys(s.levels)).toEqual(['1', '2', '3', '4', '5']);
    expect(s.levels['2']!.passes).toBe(false);
    expect(s.levels['5']!.passes).toBe(true);
    expect(s.levels['5']!.within_pct).toBe(100);
    expect(s.levels['1']!.within_pct).toBeCloseTo(50, 0);
    expect(s.computed_at).toBe('2026-11-29T00:00:00.000Z');
  });

  it('fails every level when most of the route matched no road', () => {
    const coords = line(20);
    const ways: TaggedWay[] = [{ id: -1, geometry: coords.slice(0, 5), tags: { highway: 'residential' } }];
    const s = summarizeComfort(coords, ways)!;
    expect(s.levels['5']!.passes).toBe(false);
  });

  it('is null without road data', () => {
    expect(summarizeComfort(line(5), [])).toBeNull();
    expect(summarizeComfort([], [{ id: -1, geometry: line(2), tags: {} }])).toBeNull();
  });
});

describe('comfortChipText', () => {
  it('reads plainly', () => {
    expect(comfortChipText({ level: 3, within_pct: 93.6, passes: true })).toBe('Comfort 3 · 94% fits');
    expect(comfortChipText(null)).toBe('Comfort not checked');
  });
});
