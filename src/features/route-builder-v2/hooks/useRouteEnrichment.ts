/**
 * useRouteEnrichment — Background hydration & enrichment effects for RouteBuilder2:
 *   1. Backfill [start, end] waypoints from geometry endpoints if missing.
 *   2. Decode past activity polyline (`?from_activity=<id>` and arrival picker).
 *   3. Handle `/ride/start` hand-off (`?from=landing`) with fitBounds + elevation backfill.
 *   4. Backfill turn-by-turn cues via Valhalla trace for non-Stadia routes.
 *   5. Global ⌘/Ctrl+Z and ⌘/Ctrl+Shift+Z / Ctrl+Y undo/redo keyboard shortcuts.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { SetURLSearchParams } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';
import { decodePolyline } from '../../../utils/activityRouteAnalyzer';
import { isRunProfile } from '../../../utils/runProfiles';
import { clearCheckpoints } from '../chat';
import { trackRb2 } from '../telemetry/trackRb2';
import type { Coordinate } from '../../../types/geo';

export interface UseRouteEnrichmentParams {
  userId: string | null;
  searchParams: URLSearchParams;
  setSearchParams: SetURLSearchParams;
  routeGeometry: { coordinates?: unknown[] } | null;
  routeCues: unknown;
  routeStats: Record<string, unknown> | null;
  waypoints: unknown;
  setWaypointsInStore: (wps: Array<{ id: string; position: Coordinate; type: string; name: string }>) => void;
  setRouteInStore: (payload: Record<string, unknown>) => void;
  fitBounds: (coords: Coordinate[]) => void;
  clearPendingEditReview: () => void;
  undo: () => void;
  redo: () => void;
}

export function useRouteEnrichment({
  userId,
  searchParams,
  setSearchParams,
  routeGeometry,
  routeCues,
  routeStats,
  waypoints,
  setWaypointsInStore,
  setRouteInStore,
  fitBounds,
  clearPendingEditReview,
  undo,
  redo,
}: UseRouteEnrichmentParams) {
  // Backfill waypoints from geometry endpoints. v1 sometimes persists a
  // route without a populated waypoints array (loaded routes, legacy
  // snapshots). Manual edits need ≥ 2 waypoints to route between, so
  // when we have geometry but no waypoints, seed start + end from the
  // first/last coordinates. Idempotent — only runs when the gap exists.
  useEffect(() => {
    if (!routeGeometry || !Array.isArray(routeGeometry.coordinates)) return;
    if (routeGeometry.coordinates.length < 2) return;
    if (Array.isArray(waypoints) && waypoints.length >= 2) return;
    const coords = routeGeometry.coordinates as Coordinate[];
    // Strip any elevation 3rd element — waypoint positions are strictly
    // [lng, lat] (T1.2 contract); 3-element positions break road snapping.
    const start: Coordinate = [coords[0][0], coords[0][1]];
    const end: Coordinate = [coords[coords.length - 1][0], coords[coords.length - 1][1]];
    setWaypointsInStore([
      { id: 'wp-0', position: start, type: 'start', name: '' },
      { id: 'wp-1', position: end, type: 'end', name: '' },
    ]);
  }, [routeGeometry, waypoints, setWaypointsInStore]);

  // Build a route FROM a past activity — decode the activity's polyline into
  // the editable route, then frame it (v1 parity). Shared by the
  // `?from_activity=<id>` deep link and the arrival card's past-ride picker.
  const loadRouteFromActivity = useCallback(
    async (activityId: string): Promise<boolean> => {
      if (!userId) return false;
      try {
        const { data: activity, error } = await supabase
          .from('activities')
          .select('id, name, map_summary_polyline, distance, total_elevation_gain')
          .eq('id', activityId)
          .eq('user_id', userId)
          .single();
        if (error || !activity?.map_summary_polyline) return false;
        const points = decodePolyline(activity.map_summary_polyline);
        if (points.length < 2) return false;
        const coords = points.map((p) => [p.lng, p.lat] as Coordinate);
        setRouteInStore({
          geometry: { type: 'LineString', coordinates: coords },
          name: activity.name ? `Route from ${activity.name}` : 'Route from activity',
          stats: {
            distance_km: activity.distance ? activity.distance / 1000 : 0,
            elevation_gain_m: activity.total_elevation_gain ?? 0,
            duration_s: 0,
          },
          waypoints: [],
          source: 'imported',
          origin: null,
        });
        fitBounds(coords);
        // A different route replaces the chat's restore history.
        clearCheckpoints();
        clearPendingEditReview();
        trackRb2('route_from_activity', {});
        return true;
      } catch (e) {
        console.error('[rb2] from_activity load failed', e);
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, setRouteInStore],
  );

  const fromActivityHandledRef = useRef(false);
  useEffect(() => {
    const fromActivityId = searchParams.get('from_activity');
    if (!fromActivityId || !userId || fromActivityHandledRef.current) return;
    fromActivityHandledRef.current = true;
    void loadRouteFromActivity(fromActivityId).finally(() => {
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.delete('from_activity');
          return p;
        },
        { replace: true },
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, userId]);

  // A loop handed over from the routing landing (/ride/start "Edit, save or
  // send", src/features/routing-landing/handOffToBuilder.ts) is already in
  // the persisted store. Fit the map to it, start a fresh edit history and
  // backfill climbing (the comfort ladder doesn't carry elevation). Works
  // for guests: Save and Send go through the guest plumbing from here.
  const fromLandingHandledRef = useRef(false);
  useEffect(() => {
    if (searchParams.get('from') !== 'landing' || fromLandingHandledRef.current) return;
    fromLandingHandledRef.current = true;
    const coords = (useRouteBuilderStore.getState().routeGeometry as { coordinates?: Coordinate[] } | null)
      ?.coordinates;
    if (coords?.length) {
      fitBounds(coords);
      clearCheckpoints();
      clearPendingEditReview();
      trackRb2('route_from_landing', { points: coords.length });
      void (async () => {
        try {
          const [{ getElevationData, calculateElevationStats }] = await Promise.all([
            import('../../../utils/elevation'),
          ]);
          const profile = await getElevationData(coords as [number, number][]);
          const { gain } = calculateElevationStats(profile);
          const state = useRouteBuilderStore.getState();
          // Only if the same route is still on the map and nothing set climbing yet.
          const still = (state.routeGeometry as { coordinates?: Coordinate[] } | null)?.coordinates === coords;
          if (still && gain > 0 && !(state.routeStats?.elevation_gain_m > 0)) {
            state.setRouteStats((prev: { elevation_gain_m: number }) => ({ ...prev, elevation_gain_m: Math.round(gain) }));
          }
        } catch {
          // climbing stays unknown (0); the elevation panel still loads its own profile
        }
      })();
    }
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete('from');
        return p;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Undo/redo keyboard shortcuts (⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z or Ctrl+Y).
  // Ignored while typing in an input/textarea so chat and form fields keep
  // their native undo.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  // Cue backfill: providers other than Stadia (BRouter, GraphHopper,
  // GPX imports, loaded routes) return no turn data, so when a settled route
  // has no cues, map-match its geometry through Valhalla's trace endpoint.
  // One attempt per geometry — failures stay silent (cues are an extra).
  const cueBackfillAttemptedRef = useRef<unknown>(null);
  useEffect(() => {
    const coords = (routeGeometry as { coordinates?: [number, number][] } | null)?.coordinates;
    if (routeCues || !coords || coords.length < 10) return;
    // Freehand lines are deliberately off-road; matching them to roads would
    // invent turns the rider isn't taking. Keyed on how THIS route was built
    // (stats.routingSource), not the edit-mode snap toggle — the toggle is
    // persisted and says nothing about a generated/loaded route.
    if ((routeStats as { routingSource?: string } | null)?.routingSource === 'freehand') return;
    if (cueBackfillAttemptedRef.current === routeGeometry) return;
    const timer = setTimeout(() => {
      cueBackfillAttemptedRef.current = routeGeometry;
      console.log('🧭 Cue backfill: map-matching route for turn cues…');
      void import('../../../utils/stadiaMapsRouter').then(({ getStadiaCuesForGeometry }) =>
        (getStadiaCuesForGeometry(coords, {
          // A run's turns come from footpaths, not bike lanes.
          costing: isRunProfile(useRouteBuilderStore.getState().routeProfile) ? 'pedestrian' : 'bicycle',
        }) as Promise<unknown[] | null>).then((cues) => {
          if (!cues) {
            trackRb2('cues_backfill_failed', { point_count: coords.length });
            return;
          }
          // Only apply if the geometry hasn't moved on while we fetched.
          if (useRouteBuilderStore.getState().routeGeometry === routeGeometry) {
            useRouteBuilderStore.getState().setRouteCues(cues);
            trackRb2('cues_backfilled', { cue_count: cues.length });
          }
        }),
      );
    }, 1500);
    return () => clearTimeout(timer);
  }, [routeGeometry, routeCues, routeStats]);

  return { loadRouteFromActivity };
}
