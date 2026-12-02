/**
 * useRoadInspector — "Why this road" for the RB2 route (Phase 3).
 *
 * Inspecting is on demand: a click on the route line, the elevation chart,
 * or a comfort-strip stretch asks for the stretch at that point. The ways
 * come from the same cached corridor fetch as the comfort check, so this
 * normally costs no request; then one small Overpass lookup names the real
 * OSM way (BRouter's ways have no id or name), which is what a rider
 * correction attaches to.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Coordinate } from '../../types/geo';
import type { ComfortLevel } from '../../utils/comfortLevels';
import type { TaggedWay } from '../../utils/wayTags';
import { fetchCorridorWays } from '../../utils/roadAttributes';
import {
  buildRouteInspection,
  positionOnRoute,
  stretchAt,
  type InspectedStretch,
  type InspectionOptions,
  type RouteInspection,
} from '../../utils/roadInspection';
import { lookupOsmWay } from '../../utils/osmWayLookup';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';
import { sliceLineByDistance } from '../../utils/lineSlice';
import { fnv1a32, stableJson } from '../../utils/stableHash';

export type InspectSource = 'map' | 'chart' | 'strip';

export interface RoadSelection {
  stretch: InspectedStretch;
  /** The stretch's line, for the map highlight. */
  line: Coordinate[];
  source: InspectSource;
  /**
   * The real OSM way, once looked up. 'error' means OpenStreetMap didn't
   * answer (worth a retry); 'none' means no road there matched.
   */
  osm: { status: 'loading' | 'found' | 'none' | 'error'; way: TaggedWay | null };
}

/** A click that didn't open a card, said out loud instead of silently. */
export type InspectStatus =
  | { state: 'idle' }
  | { state: 'loading' }
  /** The route's road data couldn't be loaded. */
  | { state: 'failed'; reason: 'no_data' };

export interface UseRoadInspectorReturn {
  selection: RoadSelection | null;
  /** True while the route's road data is loading for a first inspect. */
  loading: boolean;
  /** No road data for this route (the corridor fetch came back empty). */
  unavailable: boolean;
  /** What the rider should see when no card is open: loading or a failure. */
  status: InspectStatus;
  /**
   * Inspect the stretch nearest a clicked point. `maxOffRoute_m` widens the
   * default 60 m: a click the map already hit-tested on the route line can
   * land far from it in metres when zoomed out.
   */
  inspectAtPoint: (coord: Coordinate, source?: InspectSource, maxOffRoute_m?: number) => void;
  inspectAtDistance: (distance_m: number, source?: InspectSource) => void;
  /** Try the last inspect again (after a failure). */
  retry: () => void;
  /** Ask OpenStreetMap again for the open card's road. */
  retryOsm: () => void;
  clear: () => void;
}

/** Clicks further than this from the line are not on the route. */
export const MAX_OFF_ROUTE_M = 60;

function geoKeyOf(coords: ReadonlyArray<Coordinate> | null | undefined): string {
  if (!coords || coords.length < 2) return '';
  return fnv1a32(stableJson(coords.map(([lng, lat]) => [Math.round(lng * 1e5), Math.round(lat * 1e5)])));
}

export function useRoadInspector(
  geometry: { coordinates: Coordinate[] } | null,
  level: ComfortLevel,
  options: InspectionOptions & { optionsKey?: string } = {},
): UseRoadInspectorReturn {
  const coords = geometry?.coordinates ?? null;
  const geoKey = geoKeyOf(coords);
  const [selection, setSelection] = useState<RoadSelection | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  /** The last inspect asked for, so a failure can be retried. */
  const pendingRef = useRef<{ distance_m: number; source: InspectSource } | null>(null);
  const inspectionRef = useRef<{ key: string; value: RouteInspection | null } | null>(null);
  const seqRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const coordsRef = useRef(coords);
  coordsRef.current = coords;
  /** Where the open card points, so new corrections can refresh it in place. */
  const lastRef = useRef<{ distance_m: number; source: InspectSource } | null>(null);

  const inspectionKey = `${geoKey}|${level}|${options.optionsKey ?? ''}`;

  // A new route (or level / corrections) invalidates the model and closes the card.
  useEffect(() => {
    inspectionRef.current = null;
    lastRef.current = null;
    setSelection(null);
    setUnavailable(false);
  }, [geoKey]);
  useEffect(() => {
    inspectionRef.current = null;
  }, [inspectionKey]);

  const getInspection = useCallback(async (): Promise<RouteInspection | null> => {
    const c = coordsRef.current;
    if (!c || c.length < 2) return null;
    if (inspectionRef.current?.key === inspectionKey) return inspectionRef.current.value;
    const corridor = await fetchCorridorWays(c);
    const value = corridor && corridor.ways.length > 0
      ? buildRouteInspection(c, corridor.ways, level, optionsRef.current)
      : null;
    // Only a built model is kept: remembering a failure made every later
    // click on the route do nothing until it changed.
    if (value) inspectionRef.current = { key: inspectionKey, value };
    return value;
  }, [inspectionKey, level]);

  /** Look up the real OSM way for the open stretch and fill in the card. */
  const lookUp = useCallback(async (stretch: InspectedStretch, line: Coordinate[], seq: number) => {
    const result = await lookupOsmWay(line);
    if (seq !== seqRef.current) return;
    trackRb2('road_osm_lookup', { status: result.status });
    setSelection((prev) => (prev && prev.stretch === stretch ? { ...prev, osm: result } : prev));
  }, []);

  const select = useCallback(
    async (distanceFor: (c: Coordinate[]) => number | null, source: InspectSource) => {
      const c = coordsRef.current;
      if (!c || c.length < 2) return;
      const d = distanceFor(c);
      if (d == null) return;
      const seq = ++seqRef.current;
      pendingRef.current = { distance_m: d, source };
      setLoading(true);
      setUnavailable(false);
      const inspection = await getInspection();
      if (seq !== seqRef.current) return;
      setLoading(false);
      if (!inspection) {
        setUnavailable(true);
        trackRb2('road_inspect_failed', { reason: 'no_data', source });
        return;
      }
      const stretch = stretchAt(inspection, d);
      if (!stretch) {
        setUnavailable(true);
        trackRb2('road_inspect_failed', { reason: 'no_stretch', source });
        return;
      }
      pendingRef.current = null;
      lastRef.current = { distance_m: d, source };
      const line = sliceLineByDistance(c, stretch.start_m, stretch.end_m);
      const realId = !!stretch.way && stretch.way.id > 0 && !!stretch.way.tags?.name;
      setSelection({
        stretch,
        line,
        source,
        osm: realId ? { status: 'found', way: stretch.way } : { status: 'loading', way: null },
      });
      // A stretch our road data didn't match is still worth a lookup: the
      // road is often in OpenStreetMap all the same.
      if (realId || line.length < 2) {
        if (!realId) setSelection((prev) => (prev && prev.stretch === stretch ? { ...prev, osm: { status: 'none', way: null } } : prev));
        return;
      }
      await lookUp(stretch, line, seq);
    },
    [getInspection, lookUp],
  );

  const inspectAtPoint = useCallback(
    (coord: Coordinate, source: InspectSource = 'map', maxOffRoute_m: number = MAX_OFF_ROUTE_M) => {
      void select((c) => {
        const pos = positionOnRoute(c, coord);
        if (pos && pos.offRoute_m <= Math.max(MAX_OFF_ROUTE_M, maxOffRoute_m)) return pos.distance_m;
        trackRb2('road_inspect_failed', {
          reason: 'off_route',
          source,
          off_route_m: pos ? Math.round(pos.offRoute_m) : null,
        });
        return null;
      }, source);
    },
    [select],
  );

  const inspectAtDistance = useCallback(
    (distance_m: number, source: InspectSource = 'chart') => {
      void select(() => distance_m, source);
    },
    [select],
  );

  const clear = useCallback(() => {
    seqRef.current++;
    lastRef.current = null;
    pendingRef.current = null;
    setLoading(false);
    setUnavailable(false);
    setSelection(null);
  }, []);

  const retry = useCallback(() => {
    const p = pendingRef.current ?? lastRef.current;
    if (p) void select(() => p.distance_m, p.source);
  }, [select]);

  const retryOsm = useCallback(() => {
    const sel = selection;
    if (!sel || sel.line.length < 2) return;
    const seq = seqRef.current;
    setSelection((prev) => (prev && prev.stretch === sel.stretch ? { ...prev, osm: { status: 'loading', way: null } } : prev));
    void lookUp(sel.stretch, sel.line, seq);
  }, [selection, lookUp]);

  const status: InspectStatus = selection
    ? { state: 'idle' }
    : loading
      ? { state: 'loading' }
      : unavailable
        ? { state: 'failed', reason: 'no_data' }
        : { state: 'idle' };

  // New corrections (or a new level) rebuild the model; refresh an open card
  // so it shows the corrected class and surface.
  const firstKeyRef = useRef(true);
  useEffect(() => {
    if (firstKeyRef.current) {
      firstKeyRef.current = false;
      return;
    }
    const last = lastRef.current;
    if (last) void select(() => last.distance_m, last.source);
    // only on a key change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectionKey]);

  return { selection, loading, unavailable, status, inspectAtPoint, inspectAtDistance, retry, retryOsm, clear };
}

export default useRoadInspector;
