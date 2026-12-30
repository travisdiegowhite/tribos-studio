/**
 * useRoadInspectionAndComfort — Owns traffic stress, surface, comfort 1–5
 * validation, rider road corrections, "Why this road" inspection, elevation
 * range/climb zoom slices, and one-click Coach comfort/avoid handoffs.
 */

import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { useRouteStress } from '../../../hooks/route-builder/useRouteStress';
import { useRouteSurface } from '../../../hooks/route-builder/useRouteSurface';
import { useRouteComfort } from '../../../hooks/route-builder/useRouteComfort';
import { useRoadCorrections } from '../../../hooks/route-builder/useRoadCorrections';
import { useRoadInspector, type InspectSource } from '../../../hooks/route-builder/useRoadInspector';
import { buildComfortSnapshot, type RouteComfortSnapshot } from '../chat';
import { correctionLine, type CorrectionHooks, type CorrectionKind, type CorrectionValue } from '../../../utils/roadCorrections';
import { sliceLineByDistance } from '../../../utils/lineSlice';
import { formatDistance } from '../../../utils/units';
import { trackRb2 } from '../telemetry/trackRb2';
import type { ComfortLevel } from '../../../utils/comfortLevels';
import type { Coordinate } from '../../../types/geo';
import type { RouteCue as RouteCueType } from '../../../utils/routeCues';

export interface UseRoadInspectionAndComfortParams {
  geometryForLayers: { type: 'LineString'; coordinates: Coordinate[] } | null;
  userId: string | null;
  routeIdFromUrl: string | undefined;
  isRun: boolean;
  isMobile: boolean;
  isImperial: boolean;
  comfortLevel: ComfortLevel;
  routeCues: RouteCueType[] | null;
  viewportZoom: number;
  viewportLat: number;
  fitBounds: (coords: Coordinate[]) => void;
  onOpenCoachPrompt: (prompt: string) => void;
  correctionHooksRef: MutableRefObject<CorrectionHooks | null>;
  comfortSnapshotRef: MutableRefObject<RouteComfortSnapshot | null>;
}

export function useRoadInspectionAndComfort({
  geometryForLayers,
  userId,
  routeIdFromUrl,
  isRun,
  isImperial,
  comfortLevel,
  routeCues,
  viewportZoom,
  viewportLat,
  fitBounds,
  onOpenCoachPrompt,
  correctionHooksRef,
  comfortSnapshotRef,
}: UseRoadInspectionAndComfortParams) {
  // Traffic stress is measured for every bike route (debounced, cached).
  const stress = useRouteStress(isRun ? null : geometryForLayers);
  const stressResult = stress.result;

  // Rider road corrections near the route feed surface, comfort check, and inspector.
  const roadCorrections = useRoadCorrections(geometryForLayers, userId);
  const correctionHooks = roadCorrections.hooks;
  correctionHooksRef.current = correctionHooks;

  const surface = useRouteSurface(
    geometryForLayers,
    null,
    correctionHooks ? { surfaceForWay: correctionHooks.surfaceForWay, key: roadCorrections.key } : null,
  );
  const surfaceSegments = surface.result?.segments ?? null;

  const comfort = useRouteComfort(
    isRun ? null : geometryForLayers,
    comfortLevel,
    null,
    correctionHooks ? { extrasForWay: correctionHooks.extrasForWay, key: roadCorrections.key } : null,
  );

  comfortSnapshotRef.current = useMemo(
    () =>
      isRun
        ? null
        : buildComfortSnapshot(
            comfort.validation,
            geometryForLayers?.coordinates,
            routeCues,
          ),
    [isRun, comfort.validation, geometryForLayers, routeCues],
  );

  const handleAskCoachFixComfort = useCallback(() => {
    trackRb2('comfort_coach_route_around', { source: 'comfort_strip', level: comfortLevel });
    onOpenCoachPrompt(
      `Re-route to keep this within Comfort ${comfortLevel} and route around the flagged stretches.`,
    );
  }, [comfortLevel, onOpenCoachPrompt]);

  const handleAskCoachAvoidRoad = useCallback(
    (roadName: string, start_m: number) => {
      trackRb2('comfort_coach_route_around', { source: 'road_inspector', level: comfortLevel });
      const marker = formatDistance(start_m / 1000, isImperial);
      onOpenCoachPrompt(
        `Route around the flagged stretch on ${roadName} near ${marker} to stay within Comfort ${comfortLevel}.`,
      );
    },
    [comfortLevel, isImperial, onOpenCoachPrompt],
  );

  // Fit the map to a slice of the route (meters from the start).
  const fitRouteSlice = useCallback(
    (start_m: number, end_m: number) => {
      const coords = geometryForLayers?.coordinates;
      if (!coords) return;
      const part = sliceLineByDistance(coords, start_m, end_m);
      if (part.length >= 2) fitBounds(part);
    },
    [geometryForLayers, fitBounds],
  );

  const roadInspector = useRoadInspector(geometryForLayers, comfortLevel, {
    extrasForWay: correctionHooks?.extrasForWay,
    surfaceForWay: correctionHooks?.surfaceForWay,
    optionsKey: roadCorrections.key,
    cues: routeCues,
  });

  const [correctSignupOpen, setCorrectSignupOpen] = useState(false);
  const reportCorrection = roadCorrections.report;
  const withdrawCorrection = roadCorrections.withdraw;

  const handleReportCorrection = useCallback(
    async (kind: CorrectionKind, value: CorrectionValue) => {
      const sel = roadInspector.selection;
      const way = sel?.osm.way;
      if (!sel || !way || way.id <= 0) throw new Error('Unknown road');
      const result = await reportCorrection({
        osmWayId: way.id,
        kind,
        value,
        geometry: correctionLine(sel.line),
        routeId: routeIdFromUrl ?? null,
      });
      trackRb2('road_corrected', { kind, value, agreeing: result.agreeing });
      return result;
    },
    [roadInspector.selection, reportCorrection, routeIdFromUrl],
  );

  const handleWithdrawCorrection = useCallback(
    async (kind: CorrectionKind) => {
      const way = roadInspector.selection?.osm.way;
      if (!way || way.id <= 0) return;
      await withdrawCorrection(way.id, kind);
      trackRb2('road_correction_withdrawn', { kind });
    },
    [roadInspector.selection, withdrawCorrection],
  );

  const inspectedStretch = roadInspector.selection?.stretch ?? null;
  useEffect(() => {
    if (!inspectedStretch) return;
    trackRb2('road_inspected', {
      source: roadInspector.selection?.source,
      tone: inspectedStretch.tone,
      confidence: inspectedStretch.comfort?.confidence ?? 'unmatched',
      road_parts: roadInspector.selection?.road?.parts.length ?? 0,
    });
    // one event per opened stretch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedStretch]);

  const inspectAtPoint = roadInspector.inspectAtPoint;
  const inspectAtDistance = roadInspector.inspectAtDistance;

  const handleInspectLine = useCallback(
    (coord: Coordinate) => {
      const metresPerPx = (156543.03 * Math.cos((viewportLat * Math.PI) / 180)) / Math.pow(2, viewportZoom);
      inspectAtPoint(coord, 'map', 16 * metresPerPx);
    },
    [inspectAtPoint, viewportZoom, viewportLat],
  );

  const handleInspectKm = useCallback((km: number) => inspectAtDistance(km * 1000, 'chart'), [inspectAtDistance]);

  const inspectFrom = useCallback(
    (distance_m: number, source: InspectSource) => inspectAtDistance(distance_m, source),
    [inspectAtDistance],
  );

  const handleComfortStretch = useCallback(
    (start_m: number, end_m: number) => {
      fitRouteSlice(start_m, end_m);
      inspectFrom(start_m + Math.min(5, (end_m - start_m) / 2), 'strip');
      trackRb2('comfort_stretch_shown', { start_m: Math.round(start_m), length_m: Math.round(end_m - start_m) });
    },
    [fitRouteSlice, inspectFrom],
  );

  const handleSelectRange = useCallback(
    (start_km: number, end_km: number) => {
      fitRouteSlice(start_km * 1000, end_km * 1000);
      trackRb2('elevation_section_shown', { length_km: Math.round((end_km - start_km) * 10) / 10 });
    },
    [fitRouteSlice],
  );

  const handleSelectClimb = useCallback(
    (start_km: number, end_km: number) => {
      fitRouteSlice(start_km * 1000, end_km * 1000);
      trackRb2('climb_selected', { start_km, length_km: Math.round((end_km - start_km) * 10) / 10 });
    },
    [fitRouteSlice],
  );

  return {
    stress,
    stressResult,
    roadCorrections,
    correctionHooks,
    surface,
    surfaceSegments,
    comfort,
    roadInspector,
    correctSignupOpen,
    setCorrectSignupOpen,
    handleReportCorrection,
    handleWithdrawCorrection,
    inspectedStretch,
    handleInspectLine,
    handleInspectKm,
    handleComfortStretch,
    handleSelectRange,
    handleSelectClimb,
    fitRouteSlice,
    handleAskCoachFixComfort,
    handleAskCoachAvoidRoad,
  };
}
