/**
 * <Map /> — Route Builder 2.0 Mapbox wrapper (P1.3).
 *
 * Thin wrapper around react-map-gl's <Map>. Reads viewport from
 * useMapInteraction, handles clicks, exposes a children API so
 * consumers can pass <Source>/<Layer>/<Marker> children.
 *
 * Manual-editing interactions (competitor parity):
 *  - Click empty map      → append a waypoint (handleMapClick).
 *  - Drag a waypoint      → move it and reroute.
 *  - Drag the route line  → insert a shaping point between control points,
 *                           with a rubber-band preview through its neighbours.
 *                           Touch: hold the line still for LINE_HOLD_MS to
 *                           pick it up, then drag. A swipe over the line still
 *                           pans, and a tap still inspects.
 *  - Click / tap the line → inspect the road there (onInspectLine).
 *  - Remove a waypoint    → hover ✕ / right-click (desktop), long-press (touch).
 *
 * A press that starts on a waypoint marker belongs to the marker (drag it,
 * long-press it). Markers sit on the line, and before this rule a press on
 * one also started a line drag that stopped the marker from moving.
 *
 * Line-drag stays available even when an analysis layer (surface/gradient/
 * intervals) draws the visible line: the page passes the geometry through for
 * the transparent hit-line and sets `showRouteLine={false}` so the plain teal
 * line doesn't double up under the coloured one.
 *
 * Reads MAPBOX_TOKEN + BASEMAP_STYLES from the shared RouteBuilder exports.
 */

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapboxMap, {
  Marker,
  Source,
  Layer,
  type MapRef,
  type MapLayerMouseEvent,
  type MapLayerTouchEvent,
} from 'react-map-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Box, Text } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { MAPBOX_TOKEN, BASEMAP_STYLES, WAYPOINT_COLORS } from '../../../components/RouteBuilder';
import { MAP_PALETTE } from '../../../utils/mapPalette';
import type { Coordinate } from '../../../types/geo';
import type { MapController, UseMapInteractionReturn } from '../../../hooks/route-builder';
import { nearestInsertIndex } from './lineInsert';
import { MapControls } from './MapControls';
import { followMapContainer, type ResizableMap } from './mapResize';
import { tuneLightBasemap, type PaintableMap } from '../../../utils/tuneLightBasemap';

const DEFAULT_STYLE = BASEMAP_STYLES[0].style;

/** Transparent, wide overlay of the route used as the grab target for line-drag. */
const ROUTE_HIT_LAYER_ID = 'rb2-route-hit';
/** Around every waypoint marker, so ink markers show on dark and satellite maps. */
const MARKER_RING = '2px solid #FFFFFF';
/** Movement (px) past which a touch-hold is treated as a drag, not a long-press. */
const LONG_PRESS_MOVE_TOLERANCE = 10;
/**
 * A press on the route line that moves less than this (px) is a click
 * (inspect), more is a drag (reshape). 4 px turned trackpad wobble into an
 * added waypoint.
 */
export const CLICK_SLOP_PX = 8;
const LONG_PRESS_MS = 500;
/**
 * Touch: hold the route line still this long (ms) to pick it up for
 * reshaping. Shorter than a waypoint's long-press (remove) so the two never
 * feel alike, long enough that a pan rarely starts with a pause this still.
 */
export const LINE_HOLD_MS = 400;
/**
 * A click arriving this soon (ms) after a drag ends belongs to the drag. A
 * time window, not a "swallow the next click" flag: Mapbox fires no click
 * after a press that moved, so the flag used to eat the rider's next real
 * click instead.
 */
export const TRAILING_CLICK_MS = 600;

/** Whether a map event started on the map itself rather than on a marker. */
function startedOnCanvas(evt: { originalEvent?: Event }): boolean {
  const target = evt.originalEvent?.target as Element | null | undefined;
  // No target (synthetic events in tests): treat as the canvas.
  return !target || !!target.classList?.contains('mapboxgl-canvas');
}

export interface MapWrapperProps {
  map: UseMapInteractionReturn;
  routeGeometry: { type: 'LineString'; coordinates: Coordinate[] } | null;
  waypoints: ReadonlyArray<{ id: string; position: Coordinate; type?: string }>;
  cursor?: string;
  mapStyle?: string | object;
  /**
   * Whether to draw the default teal route line. Set false when an analysis
   * layer renders its own coloured line — the transparent hit-line still
   * renders so line-drag keeps working.
   */
  showRouteLine?: boolean;
  /**
   * The line was drawn freehand (straight segments, no road snapping): draw
   * it dashed so it can't be mistaken for a routed line.
   */
  freehand?: boolean;
  // ── On-map controls (rendered inside <Map> where mapRef lives) ──
  userLocation?: Coordinate | null;
  onGeolocate?: () => void;
  isLocating?: boolean;
  basemapId?: string;
  onBasemapChange?: (id: string) => void;
  isImperial?: boolean;
  isMobile?: boolean;
  // ── Clip-tangent mode ──
  /** When on, map clicks select a spur to clip instead of appending a waypoint. */
  clipMode?: boolean;
  /** Called with the clicked coordinate while in clip mode. */
  onClipClick?: (coord: Coordinate) => void;
  /** Highlight geometry (the spur pending removal), drawn above the route. */
  clipHighlight?: GeoJSON.Feature | null;
  // ── Street imagery (Mapillary) ──
  /**
   * Extra clickable layer ids (the Mapillary image dots). A click that hits
   * one goes to onImageryClick instead of adding a waypoint.
   */
  imageryLayerId?: string | null;
  onImageryClick?: (imageId: string, coord: Coordinate) => void;
  // ── Road inspector ("Why this road") ──
  /**
   * A click on the route line (press and release without moving) inspects
   * the road there instead of inserting a shaping point; a drag still
   * reshapes. Without this prop a click inserts, as before.
   */
  onInspectLine?: (coord: Coordinate) => void;
  /** The inspected stretch, drawn as a highlight above the route. */
  inspectHighlight?: Coordinate[] | null;
  /** The whole road the inspected part is on, drawn under it. */
  inspectRoadHighlight?: Coordinate[] | null;
  children?: ReactNode;
}

interface GhostState {
  coord: Coordinate;
  insertAt: number;
  /** Picked up with a finger: draw a ring that shows around the fingertip. */
  touch?: boolean;
}

/** A touch on the route line: waiting out the hold, then dragging. */
interface TouchLineDrag {
  timer: ReturnType<typeof setTimeout> | null;
  startX: number;
  startY: number;
  /** Where the finger is now (px and map coordinate). */
  x: number;
  y: number;
  coord: Coordinate;
  insertAt: number;
  /** Picked up: the hold elapsed, so moves reshape instead of pan. */
  lifted: boolean;
  liftX: number;
  liftY: number;
}

export function Map({
  map,
  routeGeometry,
  waypoints,
  cursor,
  mapStyle = DEFAULT_STYLE,
  showRouteLine = true,
  freehand = false,
  userLocation = null,
  onGeolocate,
  isLocating = false,
  basemapId = 'dark',
  onBasemapChange,
  isImperial = false,
  isMobile = false,
  clipMode = false,
  onClipClick,
  clipHighlight = null,
  imageryLayerId = null,
  onImageryClick,
  onInspectLine,
  inspectHighlight = null,
  inspectRoadHighlight = null,
  children,
}: MapWrapperProps) {
  const mapRef = useRef<MapRef | null>(null);
  /** A waypoint marker is being dragged right now. */
  const dragRef = useRef(false);
  const lineDragRef = useRef<{ active: boolean; insertAt: number; startX: number; startY: number }>({
    active: false,
    insertAt: -1,
    startX: 0,
    startY: 0,
  });
  /** Clicks before this time (Date.now()) are the tail of a drag. */
  const suppressClickUntilRef = useRef(0);
  /**
   * Mouse events before this time are the browser's emulation of a touch
   * gesture we already handled (a line hold). Plain taps are left alone: their
   * emulated mouse events are what make a tap inspect or add a point.
   */
  const ignoreMouseUntilRef = useRef(0);
  const touchLineRef = useRef<TouchLineDrag | null>(null);
  // Touch long-press (mobile delete) bookkeeping — one active touch at a time.
  const longPressRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    startX: number;
    startY: number;
    /** The long-press removed the point; the finger hasn't lifted yet. */
    fired: boolean;
  }>({ timer: null, startX: 0, startY: 0, fired: false });
  const [ghost, setGhost] = useState<GhostState | null>(null);
  const [overLine, setOverLine] = useState(false);
  const [hoveredWp, setHoveredWp] = useState<number | null>(null);
  // Live camera (bearing/pitch/lat/zoom) for the compass + scale bar. Updated
  // from onMove, but gated (see below) so a continuous pan doesn't re-render
  // the markers/layers every frame.
  const [camera, setCamera] = useState({
    bearing: 0,
    pitch: 0,
    latitude: map.viewport.latitude,
    zoom: map.viewport.zoom,
  });
  const cameraRef = useRef(camera);

  const hasLine = !!routeGeometry && routeGeometry.coordinates.length >= 2;

  // The canvas follows the map's box (mapbox-gl only watches the window).
  const routeCoordsRef = useRef<Coordinate[] | null>(null);
  routeCoordsRef.current = routeGeometry?.coordinates ?? null;
  const stopFollowRef = useRef<(() => void) | null>(null);
  const stopTuneRef = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      stopFollowRef.current?.();
      stopTuneRef.current?.();
    },
    [],
  );
  const handleLoad = useCallback(() => {
    map.registerMap(mapRef.current as unknown as MapController);
    const m = mapRef.current?.getMap?.() as unknown as ResizableMap | undefined;
    stopFollowRef.current?.();
    stopFollowRef.current = m ? followMapContainer(m, () => routeCoordsRef.current) : null;
    // Light, tuned so the roads read. Re-applied at every style load (a
    // basemap switch rebuilds the style); other basemaps are left alone.
    stopTuneRef.current?.();
    stopTuneRef.current = null;
    const styled = mapRef.current?.getMap?.() as unknown as
      | (Partial<PaintableMap> & {
          on?: (type: string, fn: () => void) => unknown;
          off?: (type: string, fn: () => void) => unknown;
        })
      | undefined;
    if (styled?.getStyle && styled.setPaintProperty) {
      const paintable = styled as PaintableMap;
      const tune = () => {
        tuneLightBasemap(paintable);
      };
      tune();
      styled.on?.('style.load', tune);
      stopTuneRef.current = () => styled.off?.('style.load', tune);
    }
  }, [map]);

  const interactiveIds = useMemo(() => {
    const ids = [...(hasLine ? [ROUTE_HIT_LAYER_ID] : []), ...(imageryLayerId ? [imageryLayerId] : [])];
    return ids.length ? ids : undefined;
  }, [hasLine, imageryLayerId]);

  const clearLongPress = useCallback(() => {
    if (longPressRef.current.timer) {
      clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = null;
    }
  }, []);

  const swallowTrailingClick = useCallback(() => {
    suppressClickUntilRef.current = Date.now() + TRAILING_CLICK_MS;
  }, []);

  const handleClick = useCallback(
    (evt: MapLayerMouseEvent) => {
      // The click that ends a marker drag, a line drag or a long-press.
      if (Date.now() < suppressClickUntilRef.current) {
        suppressClickUntilRef.current = 0;
        return;
      }
      const coord: Coordinate = [evt.lngLat.lng, evt.lngLat.lat];
      // In clip mode, a click selects a spur to remove — never appends a point.
      if (clipMode) {
        onClipClick?.(coord);
        return;
      }
      // A click on a street-imagery dot opens the photo, not a new waypoint.
      if (imageryLayerId && onImageryClick) {
        const hit = evt.features?.find((f) => f.layer?.id === imageryLayerId);
        const imageId = hit?.properties?.id;
        if (imageId != null) {
          const geom = hit?.geometry as GeoJSON.Point | undefined;
          const at: Coordinate =
            geom?.type === 'Point' ? [geom.coordinates[0], geom.coordinates[1]] : coord;
          onImageryClick(String(imageId), at);
          return;
        }
      }
      void map.handleMapClick(coord);
    },
    [map, clipMode, onClipClick, imageryLayerId, onImageryClick],
  );

  const handleMouseDown = useCallback(
    (evt: MapLayerMouseEvent) => {
      // Clip mode suppresses line-drag so a clip click can't insert a point.
      if (clipMode || dragRef.current || !hasLine) return;
      if (Date.now() < ignoreMouseUntilRef.current) return;
      // A press on a waypoint marker is the marker's to drag.
      if (!startedOnCanvas(evt)) return;
      const onLine = evt.features?.some((f) => f.layer?.id === ROUTE_HIT_LAYER_ID);
      if (!onLine) return;
      const point: Coordinate = [evt.lngLat.lng, evt.lngLat.lat];
      const insertAt = nearestInsertIndex(
        routeGeometry!.coordinates,
        waypoints.map((w) => w.position),
        point,
      );
      lineDragRef.current = { active: true, insertAt, startX: evt.point?.x ?? 0, startY: evt.point?.y ?? 0 };
      setGhost({ coord: point, insertAt });
      mapRef.current?.getMap?.().dragPan.disable();
      evt.preventDefault?.();
    },
    [hasLine, routeGeometry, waypoints, clipMode],
  );

  const handleMouseMove = useCallback((evt: MapLayerMouseEvent) => {
    if (lineDragRef.current.active) {
      setGhost({
        coord: [evt.lngLat.lng, evt.lngLat.lat],
        insertAt: lineDragRef.current.insertAt,
      });
      return;
    }
    setOverLine(!!evt.features?.some((f) => f.layer?.id === ROUTE_HIT_LAYER_ID));
  }, []);

  const handleMouseUp = useCallback(
    (evt: MapLayerMouseEvent) => {
      if (!lineDragRef.current.active) return;
      const coord: Coordinate = [evt.lngLat.lng, evt.lngLat.lat];
      const { insertAt, startX, startY } = lineDragRef.current;
      lineDragRef.current = { active: false, insertAt: -1, startX: 0, startY: 0 };
      setGhost(null);
      mapRef.current?.getMap?.().dragPan.enable();
      // The drag may end with a click we don't want to also append a point.
      swallowTrailingClick();
      const moved_px = Math.hypot((evt.point?.x ?? startX) - startX, (evt.point?.y ?? startY) - startY);
      if (onInspectLine && moved_px < CLICK_SLOP_PX) {
        onInspectLine(coord);
        return;
      }
      void map.handleAddWaypointAtClick(coord, insertAt);
    },
    [map, onInspectLine, swallowTrailingClick],
  );

  // ── Touch: hold the line, then drag to reshape ──────────────────────────
  // One finger, still, on the line for LINE_HOLD_MS picks it up: the map
  // stops panning and the finger drags a shaping point, with the same ghost
  // and rubber band as the mouse. Moving before then is a pan; a quick tap
  // is left to the browser's emulated click (inspect); a second finger
  // cancels; putting it down where it was picked up changes nothing.

  const endTouchLine = useCallback(() => {
    const t = touchLineRef.current;
    if (!t) return;
    if (t.timer) clearTimeout(t.timer);
    touchLineRef.current = null;
    if (t.lifted) {
      setGhost(null);
      mapRef.current?.getMap?.().dragPan.enable();
    }
  }, []);

  useEffect(() => () => endTouchLine(), [endTouchLine]);

  const handleTouchStart = useCallback(
    (evt: MapLayerTouchEvent) => {
      endTouchLine();
      if (clipMode || !hasLine || (evt.points?.length ?? 1) !== 1) return;
      // A touch on a waypoint marker is the marker's (drag, long-press).
      if (!startedOnCanvas(evt)) return;
      if (!evt.features?.some((f) => f.layer?.id === ROUTE_HIT_LAYER_ID)) return;
      const coord: Coordinate = [evt.lngLat.lng, evt.lngLat.lat];
      const t: TouchLineDrag = {
        timer: null,
        startX: evt.point.x,
        startY: evt.point.y,
        x: evt.point.x,
        y: evt.point.y,
        coord,
        insertAt: nearestInsertIndex(
          routeGeometry!.coordinates,
          waypoints.map((w) => w.position),
          coord,
        ),
        lifted: false,
        liftX: 0,
        liftY: 0,
      };
      t.timer = setTimeout(() => {
        if (touchLineRef.current !== t) return;
        t.timer = null;
        t.lifted = true;
        t.liftX = t.x;
        t.liftY = t.y;
        mapRef.current?.getMap?.().dragPan.disable();
        setGhost({ coord: t.coord, insertAt: t.insertAt, touch: true });
        // A tick under the finger where the device can (not iOS Safari).
        navigator.vibrate?.(10);
      }, LINE_HOLD_MS);
      touchLineRef.current = t;
    },
    [clipMode, hasLine, routeGeometry, waypoints, endTouchLine],
  );

  const handleTouchMove = useCallback(
    (evt: MapLayerTouchEvent) => {
      const t = touchLineRef.current;
      if (!t) return;
      if ((evt.points?.length ?? 1) !== 1) {
        endTouchLine();
        return;
      }
      t.x = evt.point.x;
      t.y = evt.point.y;
      t.coord = [evt.lngLat.lng, evt.lngLat.lat];
      if (!t.lifted) {
        // Moved before the hold elapsed: it's a pan, not a pick-up.
        if (Math.hypot(t.x - t.startX, t.y - t.startY) > LONG_PRESS_MOVE_TOLERANCE) endTouchLine();
        return;
      }
      if (evt.originalEvent?.cancelable) evt.originalEvent.preventDefault();
      setGhost({ coord: t.coord, insertAt: t.insertAt, touch: true });
    },
    [endTouchLine],
  );

  const handleTouchEnd = useCallback(() => {
    const t = touchLineRef.current;
    if (!t) return;
    if (!t.lifted) {
      // A tap or a short press: the browser's emulated click handles it.
      endTouchLine();
      return;
    }
    const { coord, insertAt } = t;
    const moved_px = Math.hypot(t.x - t.liftX, t.y - t.liftY);
    endTouchLine();
    // Whatever the browser makes of the hold afterwards (emulated mouse
    // events, a click), it was this gesture.
    ignoreMouseUntilRef.current = Date.now() + TRAILING_CLICK_MS;
    swallowTrailingClick();
    if (moved_px < CLICK_SLOP_PX) return; // put back where it was picked up
    void map.handleAddWaypointAtClick(coord, insertAt);
  }, [map, endTouchLine, swallowTrailingClick]);

  if (!MAPBOX_TOKEN) {
    return (
      <Box
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#141410',
          color: '#F4F4F2',
        }}
      >
        <Text
          style={{
            fontFamily: "'Courier Prime', monospace",
            fontSize: 13,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
          }}
        >
          VITE_MAPBOX_TOKEN is not configured
        </Text>
      </Box>
    );
  }

  const activeCursor = ghost
    ? 'grabbing'
    : clipMode
      ? 'crosshair'
      : overLine
        ? 'grab'
        : (cursor ?? 'crosshair');

  // Rubber-band preview: from the waypoint before the grab, through the ghost,
  // to the waypoint after — so the user sees the tentative detour shape. The
  // dropped point still snaps to roads on release (handleAddWaypointAtClick).
  const previewCoords: Coordinate[] | null = ghost
    ? ([
        waypoints[ghost.insertAt - 1]?.position,
        ghost.coord,
        waypoints[ghost.insertAt]?.position,
      ].filter(Boolean) as Coordinate[])
    : null;

  return (
    <MapboxMap
      ref={mapRef}
      initialViewState={{
        longitude: map.viewport.longitude,
        latitude: map.viewport.latitude,
        zoom: map.viewport.zoom,
      }}
      onMove={(evt) => {
        // Debounced write happens inside the hook; this fires per-frame.
        const vs = evt.viewState;
        map.setViewport({
          longitude: vs.longitude,
          latitude: vs.latitude,
          zoom: vs.zoom,
        });
        // Only push camera state when it changes materially — the compass needs
        // bearing/pitch responsiveness; the scale bar needs zoom and a coarse
        // latitude. Pure panning at constant zoom no longer re-renders markers.
        const prev = cameraRef.current;
        const changed =
          Math.abs(vs.bearing - prev.bearing) > 0.5 ||
          Math.abs(vs.pitch - prev.pitch) > 0.5 ||
          Math.abs(vs.zoom - prev.zoom) > 0.05 ||
          Math.abs(vs.latitude - prev.latitude) > 0.01;
        if (changed) {
          const next = {
            bearing: vs.bearing,
            pitch: vs.pitch,
            latitude: vs.latitude,
            zoom: vs.zoom,
          };
          cameraRef.current = next;
          setCamera(next);
        }
      }}
      onClick={handleClick}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={endTouchLine}
      interactiveLayerIds={interactiveIds}
      onLoad={handleLoad}
      mapStyle={mapStyle as string}
      mapboxAccessToken={MAPBOX_TOKEN}
      style={{ width: '100%', height: '100%' }}
      cursor={activeCursor}
    >
      {/* Route line + transparent grab target. The visible glow/line is gated by
          showRouteLine; the hit line always renders so line-drag keeps working
          under analysis layers. */}
      {hasLine && (
        <Source id="rb2-route" type="geojson" data={routeGeometry!}>
          {/* Each <Layer> must be a DIRECT child of <Source> — react-map-gl
              attaches the source id via React.Children.map + cloneElement, which
              does not recurse into Fragments. Wrapping these in a fragment makes
              them render without a source (i.e. invisibly). */}
          {showRouteLine && (
            <Layer
              id="rb2-route-glow"
              type="line"
              paint={{
                'line-color': '#FFFFFF',
                'line-width': 10,
                'line-opacity': 0.9,
              }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
          )}
          {showRouteLine && (
            <Layer
              id="rb2-route-line"
              type="line"
              paint={{
                'line-color': MAP_PALETTE.route,
                'line-width': 5,
                'line-opacity': 1,
                ...(freehand ? { 'line-dasharray': [1.2, 1.4] } : {}),
              }}
              layout={{ 'line-cap': freehand ? 'butt' : 'round', 'line-join': 'round' }}
            />
          )}
          <Layer
            id={ROUTE_HIT_LAYER_ID}
            type="line"
            paint={{ 'line-color': '#000000', 'line-width': 22, 'line-opacity': 0.001 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {/* The inspected road, turn to turn, under the part in focus */}
      {inspectRoadHighlight && inspectRoadHighlight.length >= 2 && (
        <Source
          id="rb2-inspect-road"
          type="geojson"
          data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: inspectRoadHighlight.map((c) => [c[0], c[1]]) } }}
        >
          <Layer
            id="rb2-inspect-road-casing"
            type="line"
            paint={{ 'line-color': MAP_PALETTE.ink, 'line-width': 7, 'line-opacity': 0.6 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
          <Layer
            id="rb2-inspect-road-line"
            type="line"
            paint={{ 'line-color': MAP_PALETTE.highlight, 'line-width': 3, 'line-opacity': 0.9 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {/* The inspected part (also the clip-mode spur highlight) */}
      {inspectHighlight && inspectHighlight.length >= 2 && (
        <Source
          id="rb2-inspect-highlight"
          type="geojson"
          data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: inspectHighlight.map((c) => [c[0], c[1]]) } }}
        >
          <Layer
            id="rb2-inspect-highlight-casing"
            type="line"
            paint={{ 'line-color': MAP_PALETTE.ink, 'line-width': 10, 'line-opacity': 0.9 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
          <Layer
            id="rb2-inspect-highlight-line"
            type="line"
            paint={{ 'line-color': MAP_PALETTE.highlight, 'line-width': 6, 'line-opacity': 1 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {clipHighlight && (
        <Source id="rb2-clip-highlight" type="geojson" data={clipHighlight}>
          <Layer
            id="rb2-clip-highlight-line"
            type="line"
            paint={{ 'line-color': MAP_PALETTE.highlight, 'line-width': 7, 'line-opacity': 0.95 }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {/* Line-drag rubber-band preview */}
      {previewCoords && previewCoords.length >= 2 && (
        <Source
          id="rb2-line-drag-preview"
          type="geojson"
          data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: previewCoords } }}
        >
          <Layer
            id="rb2-line-drag-preview-line"
            type="line"
            paint={{
              'line-color': WAYPOINT_COLORS.start,
              'line-width': 3,
              'line-opacity': 0.9,
              'line-dasharray': [2, 2],
            }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </Source>
      )}

      {/* Waypoint markers — draggable; start/end are pins, mid points are dots */}
      {waypoints.map((wp, index) => {
        const isStart = index === 0;
        const isEnd = index === waypoints.length - 1;
        const fill = isStart
          ? WAYPOINT_COLORS.start
          : isEnd
            ? WAYPOINT_COLORS.end
            : WAYPOINT_COLORS.waypoint;
        const isAnchor = isStart || isEnd;
        const size = isAnchor ? 22 : 14;
        return (
          <Marker
            key={wp.id}
            longitude={wp.position[0]}
            latitude={wp.position[1]}
            anchor="center"
            draggable
            onDragStart={() => {
              dragRef.current = true;
              clearLongPress();
            }}
            onDragEnd={(e) => {
              dragRef.current = false;
              swallowTrailingClick();
              const coord: Coordinate = [e.lngLat.lng, e.lngLat.lat];
              void map.handleWaypointDrag(index, coord);
            }}
          >
            <div
              onMouseEnter={() => setHoveredWp(index)}
              onMouseLeave={() => setHoveredWp((h) => (h === index ? null : h))}
              onContextMenu={(e) => {
                // Right-click removes the point (desktop affordance).
                e.preventDefault();
                e.stopPropagation();
                void map.handleRemoveWaypoint(index);
              }}
              onTouchStart={(e) => {
                // Long-press removes the point (touch affordance — mobile has no
                // hover/right-click). A drag cancels it via onTouchMove.
                const t = e.touches[0];
                longPressRef.current.startX = t.clientX;
                longPressRef.current.startY = t.clientY;
                clearLongPress();
                longPressRef.current.fired = false;
                longPressRef.current.timer = setTimeout(() => {
                  longPressRef.current.timer = null;
                  longPressRef.current.fired = true;
                  void map.handleRemoveWaypoint(index);
                }, LONG_PRESS_MS);
              }}
              onTouchMove={(e) => {
                const t = e.touches[0];
                const moved = Math.hypot(
                  t.clientX - longPressRef.current.startX,
                  t.clientY - longPressRef.current.startY,
                );
                if (moved > LONG_PRESS_MOVE_TOLERANCE) clearLongPress();
              }}
              onTouchEnd={() => {
                clearLongPress();
                // Any click the lift produces is part of the long-press.
                if (longPressRef.current.fired) {
                  longPressRef.current.fired = false;
                  swallowTrailingClick();
                }
              }}
              style={{
                position: 'relative',
                cursor: 'grab',
                WebkitTouchCallout: 'none',
                WebkitUserSelect: 'none',
                userSelect: 'none',
              }}
            >
              {isAnchor ? (
                <div
                  style={{
                    width: size,
                    height: size,
                    backgroundColor: '#141410',
                    border: `2.5px solid ${fill}`,
                    // A white ring keeps an ink marker visible on a dark or
                    // satellite map (it was black on black there).
                    outline: MARKER_RING,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.4)',
                  }}
                  data-testid={`rb2-waypoint-marker-${index}`}
                >
                  <div style={{ width: 7, height: 7, backgroundColor: fill }} />
                </div>
              ) : (
                <div
                  style={{
                    width: size,
                    height: size,
                    borderRadius: '50%',
                    backgroundColor: fill,
                    border: '2px solid #141410',
                    outline: MARKER_RING,
                    boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
                  }}
                  data-testid={`rb2-waypoint-marker-${index}`}
                />
              )}

              {/* Hover ✕ to remove the point without leaving the map (desktop). */}
              {hoveredWp === index && (
                <div
                  data-testid={`rb2-waypoint-remove-${index}`}
                  role="button"
                  aria-label={`Remove waypoint ${index + 1}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void map.handleRemoveWaypoint(index);
                  }}
                  style={{
                    position: 'absolute',
                    top: -8,
                    right: -8,
                    width: 16,
                    height: 16,
                    backgroundColor: '#141410',
                    // White on the dark button: the ✕ was ink on ink.
                    border: '1.5px solid #FFFFFF',
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <X size={9} color="#FFFFFF" weight="bold" />
                </div>
              )}
            </div>
          </Marker>
        );
      })}

      {/* Line-drag preview point — where the new shaping point will land. */}
      {ghost && (
        <Marker longitude={ghost.coord[0]} latitude={ghost.coord[1]} anchor="center">
          <div
            data-testid="rb2-line-drag-ghost"
            data-touch={ghost.touch || undefined}
            style={{
              // A finger covers the dot, so a touch pick-up gets a ring wide
              // enough to show around the fingertip.
              width: ghost.touch ? 56 : 16,
              height: ghost.touch ? 56 : 16,
              borderRadius: '50%',
              border: ghost.touch ? `2px solid ${WAYPOINT_COLORS.start}` : 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                width: 16,
                height: 16,
                borderRadius: '50%',
                backgroundColor: WAYPOINT_COLORS.start,
                border: '2px solid #FFFFFF',
                boxShadow: '0 0 0 2px rgba(42,140,130,0.5)',
              }}
            />
          </div>
        </Marker>
      )}

      <MapControls
        mapRef={mapRef}
        bearing={camera.bearing}
        pitch={camera.pitch}
        latitude={camera.latitude}
        zoom={camera.zoom}
        routeGeometry={routeGeometry}
        userLocation={userLocation}
        onGeolocate={onGeolocate ?? (() => {})}
        isLocating={isLocating}
        basemapId={basemapId}
        onBasemapChange={onBasemapChange ?? (() => {})}
        isImperial={isImperial}
        isMobile={isMobile}
      />

      {children}
    </MapboxMap>
  );
}

export default Map;
