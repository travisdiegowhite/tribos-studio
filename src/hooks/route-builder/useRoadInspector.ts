/**
 * useRoadInspector — "Why this road" for the RB2 route (Phase 3).
 *
 * Inspecting is on demand: a click on the route line, the elevation chart,
 * or a comfort-strip stretch asks for the stretch at that point. The ways
 * come from the same cached corridor fetch as the comfort check, so this
 * normally costs no request; then one small Overpass lookup names the real
 * OSM way (BRouter's ways have no id or name), which is what a rider
 * correction attaches to.
 *
 * With turn cues, the card shows the whole road the click is on, from turn
 * to turn (`roadSpans.ts`): its parts are the check's stretches on it, and
 * one of them is in focus (the clicked one, or one the rider picks). One
 * Overpass query by the road's name gives every part its real OSM way;
 * a part it doesn't cover falls back to the one-stretch lookup.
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
import { lookupOsmWay, lookupRoadWays, pickDominantWay } from '../../utils/osmWayLookup';
import { partAt, roadAt, roadLegs, type CueLike, type RoadSpan } from '../../utils/roadSpans';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';
import { sliceLineByDistance } from '../../utils/lineSlice';
import { fnv1a32, stableJson } from '../../utils/stableHash';

export type InspectSource = 'map' | 'chart' | 'strip';

export type LookupStatus = 'loading' | 'found' | 'none' | 'error';

/** The named road a selection is on, from turn to turn. */
export interface SelectedRoad extends RoadSpan {
  /** Identifies the road across focus changes. */
  key: string;
  /** The road's line, for the map highlight. */
  line: Coordinate[];
  /** Which part is in focus (the card's details and corrections). */
  focus: number;
  /** Each part's real OSM way, once known. */
  ways: Array<TaggedWay | null>;
  waysStatus: LookupStatus;
}

export interface RoadSelection {
  /** The part in focus: the clicked stretch, cut to its road when there is one. */
  stretch: InspectedStretch;
  /** The stretch's line, for the map highlight. */
  line: Coordinate[];
  source: InspectSource;
  /**
   * The real OSM way, once looked up. 'error' means OpenStreetMap didn't
   * answer (worth a retry); 'none' means no road there matched.
   */
  osm: { status: LookupStatus; way: TaggedWay | null };
  /** The whole road, when the route has turn cues naming it; else null. */
  road?: SelectedRoad | null;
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
  /** Put another part of the open road in focus. */
  focusPart: (index: number) => void;
  clear: () => void;
}

/** Clicks further than this from the line are not on the route. */
export const MAX_OFF_ROUTE_M = 60;

/** A road way gives a part its facts only when it runs along at least this share of it. */
const ROAD_WAY_MIN_SHARE = 0.5;

/** A part's real OSM way when the road data already is OSM (Overpass ways, real ids). */
function ownOsmWay(stretch: InspectedStretch): TaggedWay | null {
  return stretch.way && stretch.way.id > 0 && stretch.way.tags?.name ? stretch.way : null;
}

function geoKeyOf(coords: ReadonlyArray<Coordinate> | null | undefined): string {
  if (!coords || coords.length < 2) return '';
  return fnv1a32(stableJson(coords.map(([lng, lat]) => [Math.round(lng * 1e5), Math.round(lat * 1e5)])));
}

export function useRoadInspector(
  geometry: { coordinates: Coordinate[] } | null,
  level: ComfortLevel,
  options: InspectionOptions & {
    optionsKey?: string;
    /** The route's turn cues, which name the roads; read when a card opens. */
    cues?: ReadonlyArray<CueLike> | null;
  } = {},
): UseRoadInspectorReturn {
  const coords = geometry?.coordinates ?? null;
  const geoKey = geoKeyOf(coords);
  const [selection, setSelectionState] = useState<RoadSelection | null>(null);
  // The selection as last set, so async lookups can read where the card is
  // now (focus may have moved while they were out) and act on it.
  const selectionRef = useRef<RoadSelection | null>(null);
  const setSelection = useCallback(
    (update: RoadSelection | null | ((prev: RoadSelection | null) => RoadSelection | null)) => {
      const next = typeof update === 'function' ? update(selectionRef.current) : update;
      if (next === selectionRef.current) return;
      selectionRef.current = next;
      setSelectionState(next);
    },
    [],
  );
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
  }, [geoKey, setSelection]);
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
    setSelection((prev) => {
      if (!prev || prev.stretch !== stretch) return prev;
      const road = prev.road;
      // Remember a part's way on the road too, so coming back to it is instant.
      if (road && result.way && !road.ways[road.focus]) {
        const ways = [...road.ways];
        ways[road.focus] = result.way;
        return { ...prev, osm: result, road: { ...road, ways } };
      }
      return { ...prev, osm: result };
    });
  }, [setSelection]);

  /**
   * Look up the road's OSM ways by name and give each part its way. The
   * part in focus then shows its exact facts; if the road's ways don't cover
   * it, it falls back to the one-stretch lookup.
   */
  const lookUpRoad = useCallback(async (road: SelectedRoad, seq: number) => {
    const c = coordsRef.current;
    const result = await lookupRoadWays(road.names, road.line);
    const now = selectionRef.current;
    if (!c || !now?.road || now.road.key !== road.key) return;
    trackRb2('road_ways_lookup', { status: result.status, parts: road.parts.length });
    const ways = now.road.ways.map((w, i) => {
      if (w || result.ways.length === 0) return w;
      const p = now.road!.parts[i];
      return pickDominantWay(sliceLineByDistance(c, p.start_m, p.end_m), result.ways, ROAD_WAY_MIN_SHARE);
    });
    const waysStatus: LookupStatus = result.status === 'error' ? 'error' : ways.some(Boolean) ? 'found' : 'none';
    const focusWay = ways[now.road.focus];
    const settle = now.osm.status === 'loading' && !!focusWay;
    setSelection({
      ...now,
      road: { ...now.road, ways, waysStatus },
      osm: settle ? { status: 'found', way: focusWay } : now.osm,
    });
    if (now.osm.status === 'loading' && !focusWay && seq === seqRef.current) {
      await lookUp(now.stretch, now.line, seq);
    }
  }, [lookUp, setSelection]);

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
      const clicked = stretchAt(inspection, d);
      if (!clicked) {
        setUnavailable(true);
        trackRb2('road_inspect_failed', { reason: 'no_stretch', source });
        return;
      }
      pendingRef.current = null;
      lastRef.current = { distance_m: d, source };

      const span = roadAt(inspection, roadLegs(optionsRef.current.cues, c, inspection), d);
      let road: SelectedRoad | null = null;
      if (span) {
        const ways = span.parts.map(ownOsmWay);
        road = {
          ...span,
          key: `${geoKey}|${Math.round(span.start_m)}|${Math.round(span.end_m)}`,
          line: sliceLineByDistance(c, span.start_m, span.end_m),
          focus: partAt(span, d),
          ways,
          waysStatus: ways.every(Boolean) ? 'found' : 'loading',
        };
      }
      const stretch = road ? road.parts[road.focus] : clicked;
      const line = sliceLineByDistance(c, stretch.start_m, stretch.end_m);
      const known = road ? road.ways[road.focus] : ownOsmWay(stretch);
      setSelection({
        stretch,
        line,
        source,
        osm: known ? { status: 'found', way: known } : { status: 'loading', way: null },
        road,
      });
      if (road && road.waysStatus === 'loading' && road.line.length >= 2) {
        await lookUpRoad(road, seq);
        return;
      }
      // A stretch our road data didn't match is still worth a lookup: the
      // road is often in OpenStreetMap all the same.
      if (known || line.length < 2) {
        if (!known) setSelection((prev) => (prev && prev.stretch === stretch ? { ...prev, osm: { status: 'none', way: null } } : prev));
        return;
      }
      await lookUp(stretch, line, seq);
    },
    [getInspection, lookUp, lookUpRoad, setSelection, geoKey],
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
  }, [setSelection]);

  const retry = useCallback(() => {
    const p = pendingRef.current ?? lastRef.current;
    if (p) void select(() => p.distance_m, p.source);
  }, [select]);

  const retryOsm = useCallback(() => {
    const sel = selectionRef.current;
    if (!sel || sel.line.length < 2) return;
    const seq = seqRef.current;
    setSelection((prev) => (prev && prev.stretch === sel.stretch ? { ...prev, osm: { status: 'loading', way: null } } : prev));
    void lookUp(sel.stretch, sel.line, seq);
  }, [lookUp, setSelection]);

  const focusPart = useCallback(
    (index: number) => {
      const sel = selectionRef.current;
      const c = coordsRef.current;
      const road = sel?.road;
      if (!sel || !road || !c || index === road.focus || !road.parts[index]) return;
      const part = road.parts[index];
      const line = sliceLineByDistance(c, part.start_m, part.end_m);
      const way = road.ways[index];
      const seq = ++seqRef.current;
      lastRef.current = { distance_m: (part.start_m + part.end_m) / 2, source: sel.source };
      setSelection({
        ...sel,
        stretch: part,
        line,
        osm: way ? { status: 'found', way } : { status: 'loading', way: null },
        road: { ...road, focus: index },
      });
      trackRb2('road_part_focused', { parts: road.parts.length });
      // While the road's ways are still coming, they will settle this part.
      if (!way && road.waysStatus !== 'loading' && line.length >= 2) void lookUp(part, line, seq);
    },
    [lookUp, setSelection],
  );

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

  return { selection, loading, unavailable, status, inspectAtPoint, inspectAtDistance, retry, retryOsm, focusPart, clear };
}

export default useRoadInspector;
