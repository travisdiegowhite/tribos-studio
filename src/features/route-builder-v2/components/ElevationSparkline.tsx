/**
 * ElevationSparkline — the route's elevation as one small silhouette.
 *
 * Drawn under the stats in the mobile peek bar so a rider can see at a glance
 * where the climbing is (early, late, one wall or rolling) without opening
 * the Route sheet, which has the full chart. Distance runs left to right
 * across the whole width, so the shape lines up with the route from start to
 * finish.
 *
 * Plain ink on paper, not the grade colours: at this size bands would be
 * noise, and the full chart is one tap away.
 */

import { Box } from '@mantine/core';
import { RB2 } from './brand';

export interface SparklinePoint {
  distance_km: number;
  elevation_m: number;
}

/** viewBox width; the SVG stretches to its box. */
const VIEW_W = 1000;
/** Drawing at most this many points keeps the path small on long routes. */
const MAX_POINTS = 240;
/**
 * A climb smaller than this never fills the strip, so a flat route draws
 * nearly flat instead of blowing a few metres of noise up into hills.
 */
export const SPARKLINE_MIN_RANGE_M = 60;

export interface SparklinePaths {
  /** The terrain line. */
  line: string;
  /** The same line closed down to the baseline, for the fill. */
  area: string;
}

/**
 * Build the line and area paths for a profile in a `VIEW_W × height` box.
 * Returns null when there is nothing to draw: fewer than two usable points,
 * or no distance.
 */
export function sparklinePaths(
  profile: readonly SparklinePoint[] | null | undefined,
  height: number,
  minRange_m = SPARKLINE_MIN_RANGE_M,
): SparklinePaths | null {
  if (!profile) return null;
  const pts = profile.filter((p) => Number.isFinite(p.distance_km) && Number.isFinite(p.elevation_m));
  if (pts.length < 2) return null;
  const start_km = pts[0].distance_km;
  const span_km = pts[pts.length - 1].distance_km - start_km;
  if (!(span_km > 0)) return null;

  // Even stride, always keeping the last point so the line reaches the end.
  const stride = Math.max(1, Math.ceil(pts.length / MAX_POINTS));
  const sampled = pts.filter((_, i) => i % stride === 0);
  if (sampled[sampled.length - 1] !== pts[pts.length - 1]) sampled.push(pts[pts.length - 1]);

  let min_m = Infinity;
  let max_m = -Infinity;
  for (const p of pts) {
    if (p.elevation_m < min_m) min_m = p.elevation_m;
    if (p.elevation_m > max_m) max_m = p.elevation_m;
  }
  const range_m = Math.max(max_m - min_m, minRange_m);
  // 1 unit of headroom so the line's stroke isn't clipped at the top, and
  // 2 units of floor so the lowest point still shows as a sliver of fill.
  const top = 1;
  const floor = 2;
  const usable = Math.max(height - top - floor, 1);

  const xy = sampled.map((p) => {
    const x = ((p.distance_km - start_km) / span_km) * VIEW_W;
    const y = height - floor - ((p.elevation_m - min_m) / range_m) * usable;
    return `${round(x)},${round(y)}`;
  });
  const line = `M${xy.join('L')}`;
  const area = `${line}L${VIEW_W},${height}L0,${height}Z`;
  return { line, area };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface ElevationSparklineProps {
  profile: readonly SparklinePoint[] | null | undefined;
  /** Strip height in px. */
  height: number;
  onClick?: () => void;
}

export function ElevationSparkline({ profile, height, onClick }: ElevationSparklineProps) {
  const paths = sparklinePaths(profile, height);
  if (!paths) return null;
  return (
    <Box
      data-testid="rb2-elevation-sparkline"
      // Decorative: the button beside it already says "Route details".
      aria-hidden
      onClick={onClick}
      style={{ height, width: '100%', flexShrink: 0, cursor: onClick ? 'pointer' : undefined }}
    >
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${VIEW_W} ${height}`}
        preserveAspectRatio="none"
        style={{ display: 'block' }}
      >
        <path d={paths.area} fill={RB2.border} stroke="none" />
        <path
          d={paths.line}
          fill="none"
          stroke={RB2.textSecondary}
          strokeWidth={1.25}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </Box>
  );
}

export default ElevationSparkline;
