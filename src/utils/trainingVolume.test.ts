import { describe, it, expect } from 'vitest';
import {
  addDaysToKey,
  cumulativeYearOverYear,
  dayOfYear,
  pctChange,
  sameDateLastYear,
  weeklyVolume,
  yearToDateComparison,
} from './trainingVolume';

const ride = (date: string, hours: number, km = hours * 30, extra = {}) => ({
  type: 'Ride',
  sport_type: 'Ride',
  start_date_local: `${date}T08:00:00`,
  start_date: `${date}T15:00:00Z`,
  moving_time: hours * 3600,
  distance: km * 1000,
  total_elevation_gain: 100,
  ...extra,
});
const run = (date: string, hours: number) => ({
  type: 'Run',
  sport_type: 'Run',
  start_date_local: `${date}T18:00:00`,
  moving_time: hours * 3600,
  distance: hours * 10000,
});

describe('date keys', () => {
  it('adds days across month and year ends', () => {
    expect(addDaysToKey('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysToKey('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('counts the day of the year from 0', () => {
    expect(dayOfYear('2026-01-01')).toBe(0);
    expect(dayOfYear('2026-12-31')).toBe(364);
    expect(dayOfYear('2024-12-31')).toBe(365);
  });
  it('maps Feb 29 to Feb 28 a year back', () => {
    expect(sameDateLastYear('2028-02-29')).toBe('2027-02-28');
    expect(sameDateLastYear('2026-12-12')).toBe('2025-12-12');
  });
});

describe('weeklyVolume', () => {
  it('buckets Monday–Sunday weeks by sport, oldest first, ending this week', () => {
    // 2026-12-12 is a Saturday; its week starts Monday 2026-12-07.
    const rows = weeklyVolume(
      [ride('2026-12-07', 2), run('2026-12-12', 1), ride('2026-12-06', 3), ride('2026-12-13', 9)],
      { todayKey: '2026-12-12', weeks: 2, metric: 'time' },
    );
    expect(rows.map((r) => r.weekStart)).toEqual(['2026-11-30', '2026-12-07']);
    expect(rows[1]).toMatchObject({ cycling: 2, running: 1, total: 3, count: 2 });
    // Sunday Dec 6 belongs to the previous week; Dec 13 (the future) is ignored.
    expect(rows[0]).toMatchObject({ cycling: 3, total: 3, count: 1 });
  });

  it('measures distance in km and load through the caller', () => {
    const acts = [ride('2026-12-08', 2, 50)];
    expect(weeklyVolume(acts, { todayKey: '2026-12-12', weeks: 1, metric: 'distance' })[0].total).toBe(50);
    expect(weeklyVolume(acts, { todayKey: '2026-12-12', weeks: 1, metric: 'load', loadOf: () => 77 })[0].total).toBe(77);
  });
});

describe('cumulativeYearOverYear', () => {
  it('runs this year up to today and last year through Dec 31', () => {
    const pts = cumulativeYearOverYear(
      [ride('2026-01-01', 1), ride('2026-03-01', 2), ride('2025-02-01', 4), ride('2025-12-31', 1), ride('2024-06-01', 50)],
      { todayKey: '2026-03-01', metric: 'time' },
    );
    expect(pts[0]).toMatchObject({ date: '2026-01-01', thisYear: 1, lastYear: 0 });
    const today = pts[dayOfYear('2026-03-01')];
    expect(today).toMatchObject({ thisYear: 3, lastYear: 4 });
    expect(pts[dayOfYear('2026-03-02')].thisYear).toBeNull();
    expect(pts[364].lastYear).toBe(5);
  });
});

describe('yearToDateComparison', () => {
  it('compares this year with last year through the same date', () => {
    const { thisYear, lastYear } = yearToDateComparison(
      [ride('2026-02-01', 1, 20), ride('2025-02-01', 2, 40), ride('2025-11-01', 9, 200)],
      { todayKey: '2026-06-01' },
    );
    expect(thisYear).toMatchObject({ count: 1, distance_m: 20000, time_s: 3600 });
    // Nov 2025 is after "the same date last year", so it doesn't count.
    expect(lastYear).toMatchObject({ count: 1, distance_m: 40000 });
  });

  it('reads canonical distance first', () => {
    const { thisYear } = yearToDateComparison([ride('2026-01-02', 1, 10, { distance_meters: 12345 })], { todayKey: '2026-01-03' });
    expect(thisYear.distance_m).toBe(12345);
  });
});

describe('pctChange', () => {
  it('is null without a baseline', () => {
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(50, 100)).toBe(-50);
  });
});
