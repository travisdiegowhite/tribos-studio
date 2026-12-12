/**
 * Fitness history helpers for the History section: distinct peak periods
 * and annual volume.
 *
 * Distinct peak-fitness periods from weekly fitness snapshots.
 *
 * Taking the five highest weeks listed one peak five times, because
 * fitness stays near its top for weeks in a row. Here a week starts a new
 * period only if fitness fell meaningfully between it and every period
 * already found (a dip of at least `dip`, 10% by default, below the lower
 * peak). That is a peak's prominence, as in topography. Each period then
 * spans the weeks either side of its peak that stayed within `plateau`
 * (95%) of it.
 */

export interface FitnessSnapshotLike {
  snapshot_week: string; // YYYY-MM-DD, the week's Monday
  ctl: number | null;
  weekly_hours?: number | null;
  weekly_ride_count?: number | null;
  weekly_tss?: number | null;
}

export interface PeakPeriod {
  peakWeek: string;
  startWeek: string;
  endWeek: string;
  weeks: number;
  ctl: number;
  hours: number | null;
  rides: number | null;
}

export function peakFitnessPeriods(
  snapshots: FitnessSnapshotLike[] | null | undefined,
  { limit = 5, dip = 0.1, plateau = 0.95 }: { limit?: number; dip?: number; plateau?: number } = {},
): PeakPeriod[] {
  const weeks = (snapshots || [])
    .filter((s) => s && s.snapshot_week && Number(s.ctl) > 0)
    .slice()
    .sort((a, b) => a.snapshot_week.localeCompare(b.snapshot_week));
  if (weeks.length === 0) return [];
  const ctl = weeks.map((s) => Number(s.ctl));

  // Highest first; ties go to the more recent week.
  const order = weeks.map((_, i) => i).sort((a, b) => ctl[b] - ctl[a] || b - a);
  const chosen: number[] = [];

  for (const i of order) {
    if (chosen.length >= limit) break;
    const separate = chosen.every((j) => {
      const [lo, hi] = i < j ? [i, j] : [j, i];
      let valley = Infinity;
      for (let k = lo; k <= hi; k++) valley = Math.min(valley, ctl[k]);
      return valley <= Math.min(ctl[i], ctl[j]) * (1 - dip);
    });
    if (separate) chosen.push(i);
  }

  return chosen.map((i) => {
    const floor = ctl[i] * plateau;
    let start = i;
    let end = i;
    while (start > 0 && ctl[start - 1] >= floor) start--;
    while (end < weeks.length - 1 && ctl[end + 1] >= floor) end++;
    const peak = weeks[i];
    return {
      peakWeek: peak.snapshot_week,
      startWeek: weeks[start].snapshot_week,
      endWeek: weeks[end].snapshot_week,
      weeks: end - start + 1,
      ctl: Math.round(ctl[i]),
      hours: peak.weekly_hours ?? null,
      rides: peak.weekly_ride_count ?? null,
    };
  });
}

function localDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** A snapshot week is its Monday; a period runs to its last week's Sunday. */
export function periodEnd(endWeek: string): Date {
  const d = localDate(endWeek);
  d.setDate(d.getDate() + 6);
  return d;
}

/** "Nov 2026", "Oct – Nov 2026" or "Dec 2025 – Jan 2026". */
export function periodLabel(startWeek: string, endWeek: string): string {
  const start = localDate(startWeek);
  const end = periodEnd(endWeek);
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' });
  if (start.getFullYear() !== end.getFullYear()) {
    return `${month(start)} ${start.getFullYear()} – ${month(end)} ${end.getFullYear()}`;
  }
  if (start.getMonth() !== end.getMonth()) return `${month(start)} – ${month(end)} ${end.getFullYear()}`;
  return `${month(start)} ${end.getFullYear()}`;
}

export interface AnnualVolumeRow {
  year: number;
  totalHours: number;
  totalRides: number;
  weeks: number;
  peakCtl: number;
  avgHoursPerWeek: number;
  /** Fewer weeks tracked than a full year: the total isn't comparable. */
  partial: boolean;
}

/**
 * Hours and peak fitness per calendar year, from weekly snapshots. A week
 * counts toward the year its Monday falls in (read as a local date, not
 * UTC, so a 1 January Monday isn't filed under the year before).
 */
export function annualVolume(snapshots: FitnessSnapshotLike[] | null | undefined): AnnualVolumeRow[] {
  const byYear = new Map<number, AnnualVolumeRow>();
  for (const s of snapshots || []) {
    if (!s?.snapshot_week) continue;
    const year = localDate(s.snapshot_week).getFullYear();
    const row = byYear.get(year) || {
      year, totalHours: 0, totalRides: 0, weeks: 0, peakCtl: 0, avgHoursPerWeek: 0, partial: false,
    };
    row.totalHours += Number(s.weekly_hours) || 0;
    row.totalRides += Number(s.weekly_ride_count) || 0;
    row.weeks += 1;
    row.peakCtl = Math.max(row.peakCtl, Math.round(Number(s.ctl) || 0));
    byYear.set(year, row);
  }
  return [...byYear.values()]
    .sort((a, b) => a.year - b.year)
    .map((r) => ({
      ...r,
      totalHours: Math.round(r.totalHours * 10) / 10,
      avgHoursPerWeek: r.weeks > 0 ? Math.round((r.totalHours / r.weeks) * 10) / 10 : 0,
      partial: r.weeks < 52,
    }));
}
