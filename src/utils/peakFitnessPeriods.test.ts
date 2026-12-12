import { describe, expect, it } from 'vitest';
import { peakFitnessPeriods, periodLabel } from './peakFitnessPeriods';

// Consecutive Mondays from 2026-01-05.
const series = (ctls: number[]) =>
  ctls.map((ctl, i) => {
    const d = new Date(2026, 0, 5 + i * 7);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { snapshot_week: key, ctl, weekly_hours: 8, weekly_ride_count: 4 };
  });

describe('peakFitnessPeriods', () => {
  it('lists one long high stretch once, not once per week', () => {
    const p = peakFitnessPeriods(series([40, 50, 60, 66, 67, 68, 67, 66, 60, 50]));
    expect(p).toHaveLength(1);
    expect(p[0].ctl).toBe(68);
    // 66, 67, 68, 67, 66 are all within 5% of 68.
    expect(p[0].weeks).toBe(5);
    expect(p[0].startWeek).toBe(series([0, 0, 0, 0])[3].snapshot_week);
  });

  it('keeps two peaks with a real dip between them, highest first', () => {
    const p = peakFitnessPeriods(series([50, 60, 62, 55, 45, 50, 58, 70, 64, 50]));
    expect(p.map((x) => x.ctl)).toEqual([70, 62]);
  });

  it('treats a shallow dip as the same peak', () => {
    // 62 → 59 is under a 10% dip.
    const p = peakFitnessPeriods(series([50, 62, 59, 61, 50]));
    expect(p).toHaveLength(1);
  });

  it('reads unsorted (newest-first) snapshots and skips empty weeks', () => {
    const rows = series([40, 60, 40, 0, 55, 40]).reverse();
    expect(peakFitnessPeriods(rows).map((x) => x.ctl)).toEqual([60, 55]);
    expect(peakFitnessPeriods([])).toEqual([]);
  });

  it('stops at the limit', () => {
    const p = peakFitnessPeriods(series([30, 60, 30, 59, 30, 58, 30, 57, 30, 56, 30, 55]), { limit: 5 });
    expect(p).toHaveLength(5);
  });
});

describe('periodLabel', () => {
  it('names one month, two months, or across a year end', () => {
    expect(periodLabel('2026-11-02', '2026-11-16')).toBe('Nov 2026');
    expect(periodLabel('2026-10-19', '2026-11-09')).toBe('Oct – Nov 2026');
    expect(periodLabel('2025-12-15', '2026-01-05')).toBe('Dec 2025 – Jan 2026');
  });
});
