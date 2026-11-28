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
import { identifyOsmWay } from '../../utils/osmWayLookup';
import { sliceLineByDistance } from '../../utils/lineSlice';
import { fnv1a32, stableJson } from '../../utils/stableHash';

export type InspectSource = 'map' | 'chart' | 'strip';

export interface RoadSelection {
  stretch: InspectedStretch;
  /** The stretch's line, for the map highlight. */
  line: Coordinate[];
  source: InspectSource;
  /** The real OSM way, once looked up. */
  osm: { status: 'loading' | 'found' | 'none'; way: TaggedWay | null };
}

export interface UseRoadInspectorReturn {
  selection: RoadSelection | null;
  /** True while the route's road data is loading for a first inspect. */
  loading: boolean;
  /** No road data for this route (the corridor fetch came back empty). */
  unavailable: boolean;
  inspectAtPoint: (coord: Coordinate, source?: InspectSource) => void;
  inspectAtDistance: (distance_m: number, source?: InspectSource) => void;
  clear: () => void;
}

/** Clicks further than this from the line are not on the route. */
const MAX_OFF_ROUTE_M = 60;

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
    inspectionRef.current = { key: inspectionKey, value };
    return value;
  }, [inspectionKey, level]);

  const select = useCallback(
    async (distanceFor: (c: Coordinate[]) => number | null, source: InspectSource) => {
      const c = coordsRef.current;
      if (!c || c.length < 2) return;
      const d = distanceFor(c);
      if (d == null) return;
      const seq = ++seqRef.current;
      setLoading(true);
      const inspection = await getInspection();
      if (seq !== seqRef.current) return;
      setLoading(false);
      if (!inspection) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      const stretch = stretchAt(inspection, d);
      if (!stretch) return;
      lastRef.current = { distance_m: d, source };
      const line = sliceLineByDistance(c, stretch.start_m, stretch.end_m);
      const realId = !!stretch.way && stretch.way.id > 0 && !!stretch.way.tags?.name;
      setSelection({
        stretch,
        line,
        source,
        osm: realId ? { status: 'found', way: stretch.way } : { status: stretch.way ? 'loading' : 'none', way: null },
      });
      if (realId || !stretch.way) return;
      const way = await identifyOsmWay(line);
      if (seq !== seqRef.current) return;
      setSelection((prev) =>
        prev && prev.stretch === stretch
          ? { ...prev, osm: way ? { status: 'found', way } : { status: 'none', way: null } }
          : prev,
      );
    },
    [getInspection],
  );

  const inspectAtPoint = useCallback(
    (coord: Coordinate, source: InspectSource = 'map') => {
      void select((c) => {
        const pos = positionOnRoute(c, coord);
        return pos && pos.offRoute_m <= MAX_OFF_ROUTE_M ? pos.distance_m : null;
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
    setLoading(false);
    setSelection(null);
  }, []);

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

  return { selection, loading, unavailable, inspectAtPoint, inspectAtDistance, clear };
}

export default useRoadInspector;
