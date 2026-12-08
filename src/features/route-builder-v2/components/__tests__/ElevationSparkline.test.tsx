import { describe, it, expect } from 'vitest';
import { sparklinePaths, SPARKLINE_MIN_RANGE_M } from '../ElevationSparkline';

const H = 16;

/** Parse "Mx,yLx,y..." back into points. */
function points(line: string): Array<[number, number]> {
  return line
    .slice(1)
    .split('L')
    .map((xy) => xy.split(',').map(Number) as [number, number]);
}

describe('sparklinePaths', () => {
  it('draws nothing without a usable profile', () => {
    expect(sparklinePaths(null, H)).toBeNull();
    expect(sparklinePaths([], H)).toBeNull();
    expect(sparklinePaths([{ distance_km: 0, elevation_m: 100 }], H)).toBeNull();
    // Two samples at the same spot: no distance to spread them over.
    expect(
      sparklinePaths(
        [
          { distance_km: 3, elevation_m: 100 },
          { distance_km: 3, elevation_m: 120 },
        ],
        H,
      ),
    ).toBeNull();
    expect(
      sparklinePaths(
        [
          { distance_km: 0, elevation_m: NaN },
          { distance_km: 5, elevation_m: 100 },
        ],
        H,
      ),
    ).toBeNull();
  });

  it('runs start to finish across the full width, low on the left for a climb', () => {
    const paths = sparklinePaths(
      [
        { distance_km: 0, elevation_m: 1600 },
        { distance_km: 10, elevation_m: 1800 },
        { distance_km: 20, elevation_m: 2000 },
      ],
      H,
    )!;
    const pts = points(paths.line);
    expect(pts[0][0]).toBe(0);
    expect(pts[pts.length - 1][0]).toBe(1000);
    expect(pts[1][0]).toBe(500);
    // SVG y grows downward: the summit is the smallest y, near the top.
    expect(pts[2][1]).toBeLessThan(pts[0][1]);
    expect(pts[2][1]).toBe(1);
    expect(pts[0][1]).toBe(H - 2);
  });

  it('keeps a flat route flat instead of stretching a few metres to fill the strip', () => {
    const paths = sparklinePaths(
      [
        { distance_km: 0, elevation_m: 1600 },
        { distance_km: 5, elevation_m: 1606 },
        { distance_km: 10, elevation_m: 1600 },
      ],
      H,
    )!;
    const ys = points(paths.line).map(([, y]) => y);
    const rise = Math.max(...ys) - Math.min(...ys);
    // 6 m of a 60 m minimum range over 13 usable units ≈ 1.3.
    expect(rise).toBeLessThan(2);
    expect(SPARKLINE_MIN_RANGE_M).toBe(60);
  });

  it('closes the area down to the baseline', () => {
    const paths = sparklinePaths(
      [
        { distance_km: 0, elevation_m: 0 },
        { distance_km: 1, elevation_m: 100 },
      ],
      H,
    )!;
    expect(paths.area.startsWith(paths.line)).toBe(true);
    expect(paths.area.endsWith(`L1000,${H}L0,${H}Z`)).toBe(true);
  });

  it('thins a long profile but still reaches the finish', () => {
    const profile = Array.from({ length: 1001 }, (_, i) => ({
      distance_km: i * 0.1,
      elevation_m: 1500 + 100 * Math.sin(i / 50),
    }));
    const pts = points(sparklinePaths(profile, H)!.line);
    expect(pts.length).toBeLessThanOrEqual(242);
    expect(pts[pts.length - 1][0]).toBe(1000);
  });
});
