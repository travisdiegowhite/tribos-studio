import { describe, expect, it } from 'vitest';
import { cpBestEfforts, cpModelFor } from './CriticalPowerModel';
import { criticalPowerFromBests } from '../../api/utils/athleteDesignInputs.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();
// A rider with FTP ~262: P = 255 + 13500 / t at each duration.
const curve = (cp, wp) => Object.fromEntries([60, 300, 600, 1200].map((t) => [`${t}s`, Math.round(cp + wp / t)]));

describe('cpModelFor', () => {
  it('fits measured bests, landing near FTP rather than ~80% of it', () => {
    const acts = [{ start_date: daysAgo(20), average_watts: 180, max_watts: 600, moving_time: 5400, power_curve_summary: curve(255, 13500) }];
    const m = cpModelFor(acts, 262, NOW);
    expect(m.model).toBe('calculated');
    expect(m.windowDays).toBe(90);
    expect(Math.abs(m.cp - 255)).toBeLessThanOrEqual(2);
    expect(m.cp / 262).toBeGreaterThan(0.93);
  });

  it('matches the coach designer on the same 90 days of bests', () => {
    const acts = [
      { start_date: daysAgo(10), power_curve_summary: { '60s': 430, '300s': 300 } },
      { start_date: daysAgo(40), power_curve_summary: { '600s': 285, '1200s': 266 } },
    ];
    const m = cpModelFor(acts, 262, NOW);
    const server = criticalPowerFromBests({ p60: 430, p300: 300, p600: 285, p1200: 266 });
    expect({ cp: m.cp, wPrime: m.wPrime }).toEqual(server);
  });

  it('looks back a year when 90 days is too thin, then falls back to FTP', () => {
    const old = [{ start_date: daysAgo(200), power_curve_summary: curve(240, 15000) }];
    expect(cpModelFor(old, 262, NOW).windowDays).toBe(365);
    const none = [{ start_date: daysAgo(10), average_watts: 200, max_watts: 700, moving_time: 7200 }];
    expect(cpModelFor(none, 262, NOW)).toMatchObject({ model: 'estimated', cp: 249 });
  });

  it('ignores rides outside the window', () => {
    const acts = [{ start_date: daysAgo(100), power_curve_summary: { '300s': 999 } }];
    expect(cpBestEfforts(acts, 90, NOW)).toEqual({});
  });
});
