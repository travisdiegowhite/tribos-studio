import { describe, it, expect } from 'vitest';
import { intensitySplit, spreadZoneTimes } from './ProgressSections.jsx';

describe('spreadZoneTimes', () => {
  it('stops at the scale it is given (run HR zones end at Z5)', () => {
    // A zone-6 ride spreads into Z6; on a 5-zone scale that share folds into Z5.
    const { zones, totalTime } = spreadZoneTimes([{ duration: 1000, zone: 6 }], 5);
    expect(zones.map((z) => z.zone)).toEqual([1, 2, 3, 4, 5]);
    expect(totalTime).toBe(1000);
    const total = zones.reduce((s, z) => s + z.time, 0);
    expect(total).toBeCloseTo(1000);
  });

  it('keeps six zones for power by default', () => {
    expect(spreadZoneTimes([{ duration: 600, zone: 2 }]).zones).toHaveLength(6);
  });
});

describe('intensitySplit', () => {
  it('groups Z1–2, Z3 and Z4+', () => {
    const split = intensitySplit([
      { zone: 1, percentage: 10 },
      { zone: 2, percentage: 60 },
      { zone: 3, percentage: 15 },
      { zone: 4, percentage: 10 },
      { zone: 5, percentage: 5 },
    ]);
    expect(split).toEqual({ easy: 70, moderate: 15, hard: 15 });
  });
});
