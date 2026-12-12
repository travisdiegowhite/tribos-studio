import { describe, it, expect } from 'vitest';
import { bestPowerCurve, hasMeasuredCurve, measuredBest } from './PowerDurationCurve.jsx';

const D = [5, 10, 30, 60, 300, 1200, 3600];

describe('bestPowerCurve', () => {
  it('uses measured bests only, and leaves unmeasured durations empty', () => {
    const rides = [
      { average_watts: 200, moving_time: 5400, power_curve_summary: { '5s': 900, '30s': 600, '300s': 330, '1200s': 280 } },
      { average_watts: 180, moving_time: 3600, power_curve_summary: { '5s': 950, '60s': 450, '3600s': 240 } },
    ];
    const b = bestPowerCurve(rides, D, { realOnly: true });
    expect(b[5]).toBe(950);
    expect(b[60]).toBe(450);
    expect(b[10]).toBe(0); // nobody measured 10s; no estimate fills it in
  });

  it('never rises with duration: a longer best is a floor under shorter ones', () => {
    const rides = [
      { power_curve_summary: { '30s': 400, '60s': 520, '300s': 300 } },
    ];
    const b = bestPowerCurve(rides, D, { realOnly: true });
    expect(b[30]).toBe(520);
    expect(b[60]).toBe(520);
    expect(b[300]).toBe(300);
    const shown = D.map((d) => b[d]).filter((w) => w > 0);
    for (let i = 1; i < shown.length; i++) expect(shown[i]).toBeLessThanOrEqual(shown[i - 1]);
  });

  it('estimates from average and max power when nothing is measured', () => {
    const b = bestPowerCurve([{ average_watts: 200, max_watts: 800, moving_time: 3600 }], D);
    expect(b[5]).toBeGreaterThan(b[3600]);
    expect(b[3600]).toBeGreaterThanOrEqual(200);
  });
});

describe('measured curve keys', () => {
  it("reads '300s' and bare '300'", () => {
    expect(measuredBest({ power_curve_summary: { '300s': 310 } }, 300)).toBe(310);
    expect(measuredBest({ power_curve_summary: { 300: 305 } }, 300)).toBe(305);
    expect(measuredBest({}, 300)).toBeNull();
    expect(hasMeasuredCurve([{ power_curve_summary: {} }, {}])).toBe(false);
  });
});
