/**
 * buildComfortSnapshot — serialize the active route's ComfortValidation for
 * /api/route-coach's ROAD COMFORT prompt section and avoid_stretch tool.
 *
 * Pure and capped at MAX_FLAGGED_STRETCHES so long routes never bloat the
 * system prompt.
 */
import type { Coordinate } from '../../../types/geo';
import type { ComfortStretch, ComfortValidation } from '../../../utils/comfortValidator';
import { roadNameAt } from '../../../utils/roadInspection';
import type { RouteComfortFlaggedStretch, RouteComfortSnapshot } from './types';

const MAX_FLAGGED_STRETCHES = 6;

function stretchMidpoint(
  coordinates: ReadonlyArray<Coordinate> | null | undefined,
  stretch: ComfortStretch,
): [number, number] | null {
  if (!coordinates || coordinates.length < 2) return null;
  const midIdx = Math.min(
    coordinates.length - 1,
    Math.max(0, Math.floor((stretch.startIdx + stretch.endIdx + 1) / 2)),
  );
  const pt = coordinates[midIdx];
  if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
  return [pt[0], pt[1]];
}

export function buildComfortSnapshot(
  validation: ComfortValidation | null | undefined,
  coordinates: ReadonlyArray<Coordinate> | null | undefined,
  cues?: ReadonlyArray<{ distance_km: number; streetNames?: string[] }> | null,
): RouteComfortSnapshot | null {
  if (!validation) return null;

  const combined: ComfortStretch[] = [
    ...validation.blockedStretches,
    ...validation.flaggedStretches,
  ].sort((a, b) => a.start_m - b.start_m);

  const flagged_stretches: RouteComfortFlaggedStretch[] = combined
    .slice(0, MAX_FLAGGED_STRETCHES)
    .map((s) => {
      const midKm = (s.start_m + s.length_m / 2) / 1000;
      const roadName = cues?.length ? roadNameAt(cues, midKm) : null;
      return {
        start_km: Math.round((s.start_m / 1000) * 100) / 100,
        length_km: Math.round((s.length_m / 1000) * 100) / 100,
        max_class: s.maxCls,
        levels_above: s.levelsAbove,
        reasons: s.reasons.slice(0, 4),
        midpoint: stretchMidpoint(coordinates, s),
        road_name: roadName ?? null,
      };
    });

  return {
    level: validation.level,
    within_pct: Math.round(validation.withinPct * 10) / 10,
    unknown_pct: Math.round(validation.unknownPct * 10) / 10,
    passes: validation.passes,
    flagged_count: validation.flaggedStretches.length,
    blocked_count: validation.blockedStretches.length,
    flagged_stretches,
  };
}
