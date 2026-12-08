/**
 * elevationGrade — grade (steepness) segmentation for the RB2 elevation chart.
 *
 * Converts an elevation profile into contiguous runs of (quantized) grade
 * so the chart can paint the area under the terrain line as fine colour
 * stripes, the way riders expect from climb profiles.
 *
 * The colours are the map's grade bands (`GRADE_COLORS` in
 * src/utils/routeGradient.js): cyan descents, grey flats, magenta climbs
 * deepening to ink past 12%. One gradient everywhere: the chart used to run
 * its own teal → ochre → orange → red ramp, which put orange and red on the
 * screen and disagreed with the gradient line on the map above it.
 */

import type { ElevationPoint } from '../../../hooks/route-builder';
import { GRADE_COLORS } from '../../../utils/routeGradient';

export interface GradeBand {
  /** Grade in %: the band covers [min, max). */
  min: number;
  max: number;
  color: string;
  label: string;
}

/** The map's grade bands, steepest descent → steepest climb. */
export const GRADE_BANDS: readonly GradeBand[] = GRADE_COLORS as GradeBand[];

/** Grades beyond ± this all take the end colours; runs are clamped here. */
export const GRADE_RAMP_MAX_PCT = 12;

/** Band fill for a grade: the same colour the map's gradient line uses. */
export function gradeToColor(gradePct: number): string {
  for (const band of GRADE_BANDS) {
    if (gradePct >= band.min && gradePct < band.max) return band.color;
  }
  return GRADE_BANDS[GRADE_BANDS.length - 1].color;
}

/**
 * Snap a grade to 0.5% steps (clamped to ±GRADE_RAMP_MAX_PCT) so adjacent
 * segments with near-identical grade merge into one band, giving the
 * fine-striped look without one SVG path per sample.
 */
export function quantizeGradePct(gradePct: number): number {
  const clamped = Math.max(-GRADE_RAMP_MAX_PCT, Math.min(gradePct, GRADE_RAMP_MAX_PCT));
  // `|| 0` turns -0 into 0.
  return Math.round(clamped * 2) / 2 || 0;
}

export interface GradeRun {
  /** First profile index of the run (band spans startIdx → endIdx points). */
  startIdx: number;
  /** Last profile index of the run (inclusive; shared with the next run). */
  endIdx: number;
  /** Quantized grade of the run, in % (±GRADE_RAMP_MAX_PCT). */
  gradePct: number;
}

export interface GradeSegmentation {
  /**
   * Smoothed grade (%) of the segment ending at each point; index 0 mirrors
   * index 1 so lookups by nearest-point index never miss.
   */
  gradesPct: number[];
  runs: GradeRun[];
  /** Steepest smoothed climbing grade along the route, in %. */
  maxPct: number;
}

/**
 * Smoothing window in km: raw per-sample grades on a dense profile are noisy
 * (elevation APIs quantize to ~1m), so each segment's grade is measured over
 * a centered window that scales with route length.
 */
function smoothingWindowKm(totalKm: number): number {
  return Math.min(1, Math.max(0.1, totalKm / 150));
}

export function computeGradeSegmentation(profile: ElevationPoint[]): GradeSegmentation | null {
  const n = profile.length;
  if (n < 2) return null;

  const totalKm = profile[n - 1].distance_km;
  const halfWindowKm = smoothingWindowKm(totalKm) / 2;

  const gradesPct = new Array<number>(n).fill(0);
  // Two-pointer centered window: for the segment ending at point i, measure
  // rise/run between the profile points bracketing [mid−w, mid+w].
  let lo = 0;
  let hi = 0;
  for (let i = 1; i < n; i++) {
    const midKm = (profile[i - 1].distance_km + profile[i].distance_km) / 2;
    while (lo < i - 1 && profile[lo + 1].distance_km <= midKm - halfWindowKm) lo++;
    if (hi < i) hi = i;
    while (hi < n - 1 && profile[hi].distance_km < midKm + halfWindowKm) hi++;
    const runM = (profile[hi].distance_km - profile[lo].distance_km) * 1000;
    gradesPct[i] = runM > 0 ? ((profile[hi].elevation_m - profile[lo].elevation_m) / runM) * 100 : gradesPct[i - 1];
  }
  gradesPct[0] = gradesPct[1];

  let maxPct = 0;
  for (let i = 1; i < n; i++) {
    if (gradesPct[i] > maxPct) maxPct = gradesPct[i];
  }

  const runs: GradeRun[] = [];
  let runStart = 0;
  let runGrade = quantizeGradePct(gradesPct[1]);
  for (let i = 2; i < n; i++) {
    const grade = quantizeGradePct(gradesPct[i]);
    if (grade !== runGrade) {
      runs.push({ startIdx: runStart, endIdx: i - 1, gradePct: runGrade });
      runStart = i - 1;
      runGrade = grade;
    }
  }
  runs.push({ startIdx: runStart, endIdx: n - 1, gradePct: runGrade });

  return { gradesPct, runs, maxPct };
}

/**
 * "Nice" axis ticks strictly inside [min, max], aiming for the requested
 * count. Returns clean steps (1/2/2.5/5 × 10^k) in whatever unit the caller
 * passed in — the chart converts to display units before calling.
 */
export function niceTicks(min: number, max: number, targetCount: number): number[] {
  const span = max - min;
  if (!(span > 0) || targetCount < 1) return [];
  const rawStep = span / (targetCount + 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  let step = 10 * mag;
  for (const m of [1, 2, 2.5, 5]) {
    if (m * mag >= rawStep) {
      step = m * mag;
      break;
    }
  }
  const ticks: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max; t += step) {
    // Snap floating-point drift (0.30000000000000004 → 0.3).
    ticks.push(Math.round(t / step) * step);
  }
  return ticks;
}
