/**
 * trainingVolume — the Progress tab's "This year" series: weekly volume by
 * sport, the year's running total against last year's, and year-to-date
 * totals compared at the same calendar date.
 *
 * Everything works on local DATE KEYS (activityDateKey), never Date objects
 * built two ways — the same rule as WeekSummaryGrid. Distances are read the
 * way the old YTD block read them (`distance_meters ?? distance`, both
 * meters), elevation likewise.
 */
import { activityDateKey, weekStartKey } from './dateUtils';
import { getActivitySport } from './sportType';

export type VolumeMetric = 'time' | 'distance' | 'load';
export type VolumeSport = 'cycling' | 'running' | 'other';

export interface VolumeActivity {
  start_date?: string | null;
  start_date_local?: string | null;
  moving_time?: number | null;
  distance?: number | null;
  distance_meters?: number | null;
  total_elevation_gain?: number | null;
  elevation_gain_meters?: number | null;
  [key: string]: unknown;
}

export interface VolumeOptions {
  /** RSS for one activity (the caller's estimateActivityTSS with FTP). */
  loadOf?: (a: VolumeActivity) => number;
  /** Sport bucket; defaults to getActivitySport. */
  sportOf?: (a: VolumeActivity) => string;
}

const distanceMetersOf = (a: VolumeActivity) => Number(a.distance_meters ?? a.distance) || 0;
const elevationMetersOf = (a: VolumeActivity) => Number(a.elevation_gain_meters ?? a.total_elevation_gain) || 0;

/** One activity's contribution: hours, kilometers or RSS. */
export function activityVolume(a: VolumeActivity, metric: VolumeMetric, loadOf?: VolumeOptions['loadOf']): number {
  if (metric === 'time') return (Number(a.moving_time) || 0) / 3600;
  if (metric === 'distance') return distanceMetersOf(a) / 1000;
  return loadOf ? Math.max(0, Number(loadOf(a)) || 0) : 0;
}

function bucketOf(a: VolumeActivity, sportOf?: VolumeOptions['sportOf']): VolumeSport {
  const s = sportOf ? sportOf(a) : getActivitySport(a as never);
  return s === 'cycling' || s === 'running' ? s : 'other';
}

/** Date key + n days, as a date key (UTC arithmetic on the key, no TZ drift). */
export function addDaysToKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 0 for Jan 1. */
export function dayOfYear(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000);
}

export interface WeekVolumeRow {
  /** Monday, YYYY-MM-DD. */
  weekStart: string;
  cycling: number;
  running: number;
  other: number;
  total: number;
  count: number;
}

/** The last `weeks` Monday–Sunday weeks ending with the one holding `todayKey`, oldest first. */
export function weeklyVolume(
  activities: VolumeActivity[],
  { todayKey, weeks = 26, metric = 'time', loadOf, sportOf }: VolumeOptions & { todayKey: string; weeks?: number; metric?: VolumeMetric },
): WeekVolumeRow[] {
  const thisMonday = weekStartKey(todayKey) as string;
  const rows: WeekVolumeRow[] = [];
  const index = new Map<string, WeekVolumeRow>();
  for (let i = weeks - 1; i >= 0; i--) {
    const weekStart = addDaysToKey(thisMonday, -7 * i);
    const row = { weekStart, cycling: 0, running: 0, other: 0, total: 0, count: 0 };
    rows.push(row);
    index.set(weekStart, row);
  }
  for (const a of activities || []) {
    const key = activityDateKey(a);
    if (!key || key > todayKey) continue;
    const row = index.get(weekStartKey(key) as string);
    if (!row) continue;
    const v = activityVolume(a, metric, loadOf);
    row[bucketOf(a, sportOf)] += v;
    row.total += v;
    row.count += 1;
  }
  return rows;
}

export interface CumulativePoint {
  /** 0 = Jan 1. */
  day: number;
  /** Month-day label key of THIS year, for the axis. */
  date: string;
  thisYear: number | null;
  lastYear: number | null;
}

/**
 * The running total through the year for this year (up to today) and last
 * year (the whole year), one point per day of the year.
 */
export function cumulativeYearOverYear(
  activities: VolumeActivity[],
  { todayKey, metric = 'time', loadOf }: VolumeOptions & { todayKey: string; metric?: VolumeMetric },
): CumulativePoint[] {
  const year = Number(todayKey.slice(0, 4));
  const perDay = { [year]: new Array(366).fill(0), [year - 1]: new Array(366).fill(0) } as Record<number, number[]>;
  for (const a of activities || []) {
    const key = activityDateKey(a);
    if (!key || key > todayKey) continue;
    const y = Number(key.slice(0, 4));
    if (!perDay[y]) continue;
    perDay[y][dayOfYear(key)] += activityVolume(a, metric, loadOf);
  }
  const todayDoy = dayOfYear(todayKey);
  const lastYearDays = dayOfYear(`${year - 1}-12-31`);
  const out: CumulativePoint[] = [];
  let a = 0;
  let b = 0;
  const end = Math.max(dayOfYear(`${year}-12-31`), lastYearDays);
  for (let d = 0; d <= end; d++) {
    a += perDay[year][d];
    b += perDay[year - 1][d];
    out.push({
      day: d,
      date: addDaysToKey(`${year}-01-01`, d),
      thisYear: d <= todayDoy ? a : null,
      lastYear: d <= lastYearDays ? b : null,
    });
  }
  return out;
}

export interface VolumeTotals {
  count: number;
  distance_m: number;
  elevation_m: number;
  time_s: number;
}

/** The same calendar date a year earlier (Feb 29 → Feb 28). */
export function sameDateLastYear(todayKey: string): string {
  const y = Number(todayKey.slice(0, 4)) - 1;
  const md = todayKey.slice(5) === '02-29' ? '02-28' : todayKey.slice(5);
  return `${y}-${md}`;
}

/** Year-to-date totals, and last year's totals through the same date. */
export function yearToDateComparison(
  activities: VolumeActivity[],
  { todayKey }: { todayKey: string },
): { thisYear: VolumeTotals; lastYear: VolumeTotals } {
  const year = todayKey.slice(0, 4);
  const lastKey = sameDateLastYear(todayKey);
  const lastYear = lastKey.slice(0, 4);
  const empty = (): VolumeTotals => ({ count: 0, distance_m: 0, elevation_m: 0, time_s: 0 });
  const totals = { thisYear: empty(), lastYear: empty() };
  for (const a of activities || []) {
    const key = activityDateKey(a);
    if (!key) continue;
    let t: VolumeTotals | null = null;
    if (key.startsWith(year) && key <= todayKey) t = totals.thisYear;
    else if (key.startsWith(lastYear) && key <= lastKey) t = totals.lastYear;
    if (!t) continue;
    t.count += 1;
    t.distance_m += distanceMetersOf(a);
    t.elevation_m += elevationMetersOf(a);
    t.time_s += Number(a.moving_time) || 0;
  }
  return totals;
}

/** Percent change, or null when there's nothing to compare against. */
export function pctChange(now: number, before: number): number | null {
  if (!before || before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}
