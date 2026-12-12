import { describe, expect, it } from 'vitest';
import { bestPowerProfile, classifyRiderType, riderTypeFor } from './riderType';

const act = (pcs: Record<string, number>) => ({ power_curve_summary: pcs });

describe('bestPowerProfile', () => {
  it('takes the best of each duration across activities, reading either key style', () => {
    const p = bestPowerProfile([act({ '5s': 800, '300s': 280 }), act({ '5': 900, '300': 260, '1200s': 250 })], null);
    expect(p).toEqual({ 5: 900, 300: 280, 1200: 250 });
  });

  it('uses the set FTP for 60 min', () => {
    expect(bestPowerProfile([act({ '3600s': 200 })], 262)[3600]).toBe(262);
  });
});

describe('classifyRiderType', () => {
  it('needs weight, a sprint, 5 min and a threshold', () => {
    expect(classifyRiderType({ 5: 900, 300: 300, 3600: 250 }, null)).toBeNull();
    expect(classifyRiderType({ 300: 300, 3600: 250 }, 70)).toBeNull();
    expect(classifyRiderType({ 5: 900, 300: 300 }, 70)).toBeNull();
  });

  it('calls a threshold-led profile a time trialist, not a sprinter', () => {
    // The test athlete that the old curve rule (5s / 5min > 2.2) called a Sprinter.
    expect(classifyRiderType({ 5: 809, 60: 430, 300: 290, 1200: 267, 3600: 262 }, 72)).toBe('timeTrial');
  });

  it('calls the same shape a climber when the rider is light and strong for their weight', () => {
    expect(classifyRiderType({ 5: 650, 60: 360, 300: 290, 1200: 270, 3600: 262 }, 60)).toBe('climber');
  });

  it('finds sprinters and pursuiters from where the rank stands out', () => {
    expect(classifyRiderType({ 5: 1500, 60: 650, 300: 300, 3600: 240 }, 75)).toBe('sprinter');
    expect(classifyRiderType({ 5: 900, 60: 640, 300: 400, 3600: 270 }, 75)).toBe('pursuiter');
  });

  it('calls a flat profile an all-rounder', () => {
    // ~trained level (50th percentile) at every duration.
    expect(classifyRiderType({ 5: 1120, 60: 525, 300: 315, 3600: 245 }, 70)).toBe('allRounder');
  });
});

describe('riderTypeFor', () => {
  it('returns the name and copy for the shared type', () => {
    const t = riderTypeFor([act({ '5s': 809, '60s': 430, '300s': 290, '1200s': 267 })], 262, 72);
    expect(t?.key).toBe('timeTrial');
    expect(t?.name).toBe('Time Trialist');
    expect(t?.strengths.length).toBeGreaterThan(0);
  });
});
