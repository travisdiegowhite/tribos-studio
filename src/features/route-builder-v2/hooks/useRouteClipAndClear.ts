/**
 * useRouteClipAndClear — Owns the tangent-clipping edit tool (clip mode,
 * pending selection, reroute confirm) and the Start-over clear + 8-second
 * Undo toast lifecycle for RouteBuilder2.
 */

import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';
import { removeSegmentAndReroute } from '../../../utils/routeEditor';
import { polylineLengthKm } from '../../../utils/gravelRouteBuilder';
import { detectClipSelection, type ClipSelection } from '../clip/detectClipSelection';
import { clearCheckpoints } from '../chat';
import { trackRb2 } from '../telemetry/trackRb2';
import {
  CLEARED_TOAST_MS,
  CLEAR_RESTORE_KEYS,
  type ClearedRouteSnapshot,
} from '../components/RouteBuilderHints';
import type { Coordinate } from '../../../types/geo';

export interface UseRouteClipAndClearParams {
  routeGeometry: { coordinates?: unknown[] } | null;
  waypoints: unknown;
  routeProfile: string;
  setRouteGeometryInStore: (geom: { type: 'LineString'; coordinates: Coordinate[] }) => void;
  setRouteStatsInStore: (updater: (prev: Record<string, unknown>) => Record<string, unknown>) => void;
  clearRouteInStore: () => void;
  clearSuggestions: () => void;
  discardDraft: () => void;
  undoHistory: () => void;
  lastAppliedRef: MutableRefObject<unknown>;
  chatCandidatesRef: MutableRefObject<unknown[]>;
  savedGeometryRef: MutableRefObject<unknown>;
  clearPendingEditReview: () => void;
  setOverlayError: (updater: string | null | ((prev: string | null) => string | null)) => void;
}

export function useRouteClipAndClear({
  routeGeometry,
  waypoints,
  routeProfile,
  setRouteGeometryInStore,
  setRouteStatsInStore,
  clearRouteInStore,
  clearSuggestions,
  discardDraft,
  undoHistory,
  lastAppliedRef,
  chatCandidatesRef,
  savedGeometryRef,
  clearPendingEditReview,
  setOverlayError,
}: UseRouteClipAndClearParams) {
  const [clipMode, setClipMode] = useState(false);
  const [pendingClip, setPendingClip] = useState<ClipSelection | null>(null);
  const [clipBusy, setClipBusy] = useState(false);

  const handleToggleClipMode = useCallback(() => {
    setClipMode((on) => {
      const next = !on;
      if (!next) setPendingClip(null); // leaving clip mode clears the selection
      trackRb2('clip_mode_toggled', { enabled: next });
      return next;
    });
  }, []);

  // Map routes clicks here while in clip mode (instead of appending a waypoint).
  const handleClipClick = useCallback(
    (coord: Coordinate) => {
      const coords = routeGeometry?.coordinates as Coordinate[] | undefined;
      if (!coords) return;
      const selection = detectClipSelection(coords, coord);
      setPendingClip(selection);
      if (selection) {
        trackRb2('clip_segment_detected', {
          points_removed: selection.stats.pointsRemoved,
          saved_m: Math.round(selection.stats.distanceSaved),
        });
      }
    },
    [routeGeometry],
  );

  const handleCancelClip = useCallback(() => setPendingClip(null), []);

  const handleConfirmClip = useCallback(async () => {
    if (!pendingClip || !routeGeometry) return;
    const coords = routeGeometry.coordinates as Array<[number, number]>;
    setClipBusy(true);
    try {
      const newCoords = (await removeSegmentAndReroute(
        coords,
        pendingClip.startIndex,
        pendingClip.endIndex,
        { profile: routeProfile, mapboxToken: import.meta.env.VITE_MAPBOX_TOKEN },
      )) as Array<[number, number]> | null;
      if (Array.isArray(newCoords) && newCoords.length >= 2) {
        setRouteGeometryInStore({ type: 'LineString', coordinates: newCoords as Coordinate[] });
        // Distance recomputed exactly; the elevation chart re-derives from the
        // new geometry via useRouteAnalysis's geometry-keyed effect.
        const distance_km = parseFloat(polylineLengthKm(newCoords as Coordinate[]).toFixed(1));
        setRouteStatsInStore((prev: Record<string, unknown>) => ({ ...prev, distance_km }));
        setOverlayError((prev) => (prev === 'clip_failed' ? null : prev));
        trackRb2('clip_applied', { points_removed: pendingClip.stats.pointsRemoved });
      } else {
        setOverlayError('clip_failed');
      }
    } catch (e) {
      // Keep the original route on a reroute error, but tell the user —
      // otherwise "confirm clip" appears to do nothing.
      console.warn('[clip] reroute failed, keeping original route', e);
      setOverlayError('clip_failed');
    } finally {
      setClipBusy(false);
      setPendingClip(null); // stay in clip mode for further clips
    }
  }, [pendingClip, routeGeometry, routeProfile, setRouteGeometryInStore, setRouteStatsInStore, setOverlayError]);

  // Start over is one click on the edit bar, so it offers Undo for a few
  // seconds. The history stack brings back the line, the waypoints and the
  // name; this snapshot brings back what it doesn't track (cues, the
  // multi-day split, the target, the attached workout and race).
  const [clearedRoute, setClearedRoute] = useState<ClearedRouteSnapshot | null>(null);

  const handleClearRoute = () => {
    const before = useRouteBuilderStore.getState() as Record<string, unknown>;
    setClearedRoute({
      extras: Object.fromEntries(CLEAR_RESTORE_KEYS.map((k) => [k, before[k]])),
      savedGeometry: savedGeometryRef.current,
    });
    clearRouteInStore();
    clearSuggestions();
    lastAppliedRef.current = null;
    chatCandidatesRef.current = [];
    savedGeometryRef.current = null;
    // The chat's restore checkpoints belong to the cleared route.
    clearCheckpoints();
    clearPendingEditReview();
    // Clearing is deliberate — drop the autosaved draft too so it doesn't
    // resurrect the route on the next visit.
    discardDraft();
    trackRb2('route_cleared', {});
  };

  const handleUndoClear = () => {
    const snap = clearedRoute;
    setClearedRoute(null);
    if (!snap) return;
    undoHistory();
    useRouteBuilderStore.setState(snap.extras);
    savedGeometryRef.current = snap.savedGeometry;
    trackRb2('route_clear_undone', {});
  };

  useEffect(() => {
    if (!clearedRoute) return undefined;
    const t = window.setTimeout(() => setClearedRoute(null), CLEARED_TOAST_MS);
    return () => window.clearTimeout(t);
  }, [clearedRoute]);

  // Anything on the map worth clearing? Drives the always-visible Clear button.
  const canClearMap =
    (Array.isArray(waypoints) && waypoints.length > 0) ||
    !!(routeGeometry as { coordinates?: unknown[] } | null)?.coordinates?.length;

  // A new point (or a generated route) after Start over is a new route:
  // Undo would now throw it away, so the offer ends.
  useEffect(() => {
    if (clearedRoute && canClearMap) setClearedRoute(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canClearMap]);

  return {
    clipMode,
    pendingClip,
    clipBusy,
    handleToggleClipMode,
    handleClipClick,
    handleCancelClip,
    handleConfirmClip,
    clearedRoute,
    handleClearRoute,
    handleUndoClear,
    canClearMap,
  };
}
