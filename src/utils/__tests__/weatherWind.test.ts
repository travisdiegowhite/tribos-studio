import { describe, expect, it } from 'vitest';
import { analyzeWindForBearing, analyzeWindForRoute } from '../weather.js';

describe('analyzeWindForBearing', () => {
  it('counts a wind from due north (0°)', () => {
    // Riding north into a north wind is a headwind, not "light wind".
    expect(analyzeWindForBearing(0, 0, 20).type).toBe('headwind');
    expect(analyzeWindForBearing(180, 0, 20).type).toBe('tailwind');
  });

  it('still treats light or missing wind as neutral', () => {
    expect(analyzeWindForBearing(0, 0, 3).type).toBe('neutral');
    expect(analyzeWindForBearing(0, null, 20).type).toBe('neutral');
  });

  it('feeds the route breakdown', () => {
    const north = [[-105, 40], [-105, 40.01], [-105, 40.02]];
    expect(analyzeWindForRoute(north, 0, 20).percentages!.headwind).toBe(100);
  });
});
