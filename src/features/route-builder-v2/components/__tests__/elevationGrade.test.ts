import { describe, it, expect } from 'vitest';
import {
  GRADE_BANDS,
  GRADE_RAMP_MAX_PCT,
  gradeToColor,
  quantizeGradePct,
  computeGradeSegmentation,
  niceTicks,
} from '../elevationGrade';
import type { ElevationPoint } from '../../../../hooks/route-builder';
import { GRADE_COLORS } from '../../../../utils/routeGradient';

/** Profile sampled every 100m: 1km flat, 1km at 5%, 1km at 12%. */
function threeSectionProfile(): ElevationPoint[] {
  const points: ElevationPoint[] = [];
  let elev = 100;
  for (let i = 0; i <= 30; i++) {
    const km = i / 10;
    if (i > 0) {
      if (km <= 1) elev += 0;
      else if (km <= 2) elev += 5; // 5% over 100m
      else elev += 12; // 12% over 100m
    }
    points.push({ distance_km: km, elevation_m: elev });
  }
  return points;
}

describe('gradeToColor', () => {
  it('uses the map gradient line\'s colours, band for band', () => {
    for (const band of GRADE_COLORS) {
      const inside = Number.isFinite(band.min) ? band.min + 0.1 : band.max - 0.1;
      expect(gradeToColor(inside)).toBe(band.color);
    }
  });

  it('colours descents cyan, flats grey and steep climbs ink', () => {
    expect(gradeToColor(-10)).toBe('#006DA8');
    expect(gradeToColor(-5)).toBe('#00C2FF');
    expect(gradeToColor(0)).toBe('#9C9CAA');
    expect(gradeToColor(7)).toBe('#FF3DB8');
    expect(gradeToColor(GRADE_RAMP_MAX_PCT + 10)).toBe('#0A0A14');
  });

  it('has no orange or red in it', () => {
    for (const band of GRADE_BANDS) {
      const n = parseInt(band.color.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
      // Orange and red: red well above both blue and green.
      expect(r > b + 40 && r > g + 40 && b < 120).toBe(false);
    }
  });
});

describe('quantizeGradePct', () => {
  it('snaps to 0.5% steps and clamps to ± the ramp top', () => {
    expect(quantizeGradePct(-4)).toBe(-4);
    expect(quantizeGradePct(-0.2)).toBe(0);
    expect(quantizeGradePct(0.2)).toBe(0);
    expect(quantizeGradePct(2.3)).toBe(2.5);
    expect(quantizeGradePct(7.74)).toBe(7.5);
    expect(quantizeGradePct(25)).toBe(GRADE_RAMP_MAX_PCT);
    expect(quantizeGradePct(-25)).toBe(-GRADE_RAMP_MAX_PCT);
  });
});

describe('computeGradeSegmentation', () => {
  it('returns null for fewer than two points', () => {
    expect(computeGradeSegmentation([])).toBeNull();
    expect(computeGradeSegmentation([{ distance_km: 0, elevation_m: 0 }])).toBeNull();
  });

  it('produces a single flat run for a gentle constant climb', () => {
    const profile: ElevationPoint[] = [];
    for (let i = 0; i <= 10; i++) {
      profile.push({ distance_km: i, elevation_m: i * 10 }); // 1%
    }
    const seg = computeGradeSegmentation(profile);
    expect(seg).not.toBeNull();
    expect(seg!.runs).toHaveLength(1);
    expect(seg!.runs[0]).toEqual({ startIdx: 0, endIdx: 10, gradePct: 1 });
    expect(seg!.maxPct).toBeCloseTo(1, 1);
  });

  it('segments a flat/5%/12% profile into ordered runs that tile the profile', () => {
    const profile = threeSectionProfile();
    const seg = computeGradeSegmentation(profile)!;

    const grades = seg.runs.map((r) => r.gradePct);
    // Flat → 5% → 12%; smoothing may add short transition runs at the
    // section boundaries, but the sequence must be monotone increasing.
    expect(grades[0]).toBe(0);
    expect(grades[grades.length - 1]).toBe(12);
    expect(grades).toContain(5);
    for (let i = 1; i < grades.length; i++) {
      expect(grades[i]).toBeGreaterThan(grades[i - 1]);
    }

    // Runs share boundary points and cover the whole profile.
    expect(seg.runs[0].startIdx).toBe(0);
    expect(seg.runs[seg.runs.length - 1].endIdx).toBe(profile.length - 1);
    for (let i = 1; i < seg.runs.length; i++) {
      expect(seg.runs[i].startIdx).toBe(seg.runs[i - 1].endIdx);
    }

    expect(seg.maxPct).toBeCloseTo(12, 0);
    expect(seg.gradesPct).toHaveLength(profile.length);
  });
});

describe('niceTicks', () => {
  it('returns clean steps inside the range', () => {
    expect(niceTicks(0, 100, 3)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(113, 387, 3)).toEqual([200, 300]);
  });

  it('returns nothing for an empty or invalid range', () => {
    expect(niceTicks(5, 5, 3)).toEqual([]);
    expect(niceTicks(10, 0, 3)).toEqual([]);
  });
});
