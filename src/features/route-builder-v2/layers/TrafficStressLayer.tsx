/**
 * TrafficStressLayer — Route Builder 2.0 traffic-stress overlay.
 *
 * Colors the route line by Level of Traffic Stress (LTS 1–4) computed from
 * the OSM ways along the corridor (roadAttributes.ts → trafficStress.ts).
 * Two modes:
 *   - `result` supplied (the page's always-on `useRouteStress` hook): pure
 *     renderer, never fetches.
 *   - no `result`: fetches for itself, memoized by a hash of the quantized
 *     geometry, and reports up via `onStress` (standalone use / tests).
 * Gray line while nothing is available yet.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Source, Layer } from 'react-map-gl';
import type { Coordinate } from '../../../types/geo';
import {
  measureRouteStress,
  createStressRoute,
  type RouteStressResult,
} from '../../../utils/roadAttributes';
import { COMFORT_TONE_COLORS } from '../../../utils/mapPalette';
import type { ComfortValidation, SegmentTone } from '../../../utils/comfortValidator';
import type { TaggedWay } from '../../../utils/wayTags';
import { fnv1a32, stableJson } from '../../../utils/stableHash';
import { trackRb2 } from '../telemetry/trackRb2';

export interface TrafficStressLayerProps {
  geometry: { type: 'LineString'; coordinates: Coordinate[] } | null;
  /**
   * Comfort 1–5 validation for this route. When supplied, the overlay colours
   * each stretch by its Comfort tone (within / at / flagged / blocked / unknown)
   * so the map matches the Comfort strip and Road Inspector 1:1.
   */
  comfortValidation?: ComfortValidation | null;
  /**
   * Precomputed LTS analysis for this geometry (fallback when comfortValidation
   * is omitted). When provided the layer only renders it (no fetch); `null`
   * renders the plain gray line.
   */
  result?: RouteStressResult | null;
  /** BRouter way tags for this geometry, when the route came from BRouter. */
  taggedWays?: ReadonlyArray<TaggedWay> | null;
  /** Reports the analysis (or null when cleared/unmounted). */
  onStress?: (result: RouteStressResult | null) => void;
}

/** Build a GeoJSON FeatureCollection coloured by Comfort 1–5 SegmentTone. */
export function createComfortRoute(
  coordinates: ReadonlyArray<Coordinate>,
  validation: ComfortValidation,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const segs = validation.segments;
  if (coordinates.length < 2 || segs.length === 0) {
    return { type: 'FeatureCollection', features };
  }

  let runTone: SegmentTone = segs[0].tone;
  let runCoords: [number, number][] = [[coordinates[0][0], coordinates[0][1]]];

  const flush = () => {
    if (runCoords.length < 2) return;
    features.push({
      type: 'Feature',
      properties: {
        tone: runTone,
        color: COMFORT_TONE_COLORS[runTone] ?? COMFORT_TONE_COLORS.unknown,
        dashed: runTone === 'unknown',
      },
      geometry: {
        type: 'LineString',
        coordinates: runCoords,
      },
    });
  };

  for (let i = 0; i < segs.length && i + 1 < coordinates.length; i++) {
    const tone = segs[i].tone;
    if (tone !== runTone) {
      flush();
      runTone = tone;
      runCoords = [[coordinates[i][0], coordinates[i][1]]];
    }
    runCoords.push([coordinates[i + 1][0], coordinates[i + 1][1]]);
  }
  flush();

  return { type: 'FeatureCollection', features };
}

function hashGeometry(coords: Coordinate[]): string {
  if (!coords || coords.length < 2) return '';
  const quantized = coords.map(([lng, lat]) => [
    Math.round(lng * 1e5) / 1e5,
    Math.round(lat * 1e5) / 1e5,
  ]);
  return fnv1a32(stableJson(quantized));
}

export function TrafficStressLayer({
  geometry,
  comfortValidation,
  result,
  taggedWays = null,
  onStress,
}: TrafficStressLayerProps) {
  const controlled = comfortValidation !== undefined || result !== undefined;
  const [fetched, setFetched] = useState<GeoJSON.FeatureCollection | null>(null);
  const setFeatureCollection = setFetched;
  const featureCollection = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!controlled) return fetched;
    if (!geometry) return null;
    if (comfortValidation) return createComfortRoute(geometry.coordinates, comfortValidation);
    if (result) return createStressRoute(geometry.coordinates, result.ltsSegments);
    return null;
  }, [controlled, fetched, geometry, comfortValidation, result]);
  // Read through a ref: the effect is keyed on the coordinates, so a
  // rebuilt geometry object (same route) neither cancels nor repeats it.
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const onStressRef = useRef(onStress);
  onStressRef.current = onStress;
  const taggedWaysRef = useRef(taggedWays);
  taggedWaysRef.current = taggedWays;

  const key = useMemo(() => (geometry ? hashGeometry(geometry.coordinates) : ''), [geometry]);

  useEffect(() => {
    if (controlled) return;
    const geometry = geometryRef.current;
    if (!geometry || geometry.coordinates.length < 2 || !key) {
      setFeatureCollection(null);
      onStressRef.current?.(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const fetchedResult = await measureRouteStress(geometry.coordinates, {
        taggedWays: taggedWaysRef.current,
      });
      if (cancelled) return;
      if (!fetchedResult) {
        setFeatureCollection(null);
        onStressRef.current?.(null);
        return;
      }
      onStressRef.current?.(fetchedResult);
      trackRb2('stress_computed', {
        quiet_pct: fetchedResult.summary.quietPct,
        lts4_km: fetchedResult.summary.lts4Km,
        unknown_pct: fetchedResult.summary.unknownPct,
        source: fetchedResult.source,
      });
      const fc = createStressRoute(geometry.coordinates, fetchedResult.ltsSegments);
      if (!cancelled) setFeatureCollection(fc);
    })();
    return () => {
      cancelled = true;
    };
  }, [controlled, key]);

  // Clear the reported result when the layer unmounts (toggled off).
  useEffect(() => {
    if (controlled) return;
    return () => {
      onStressRef.current?.(null);
    };
  }, [controlled]);

  if (!geometry || geometry.coordinates.length < 2) return null;

  const data: GeoJSON.GeoJsonObject = featureCollection ?? (geometry as GeoJSON.GeoJsonObject);
  const hasComfortDashed = Boolean(comfortValidation && featureCollection);

  return (
    <Source id="rb2-stress-route" type="geojson" data={data}>
      <Layer
        id="rb2-stress-line"
        type="line"
        {...(hasComfortDashed ? { filter: ['!=', ['get', 'dashed'], true] } : {})}
        paint={{
          'line-color': featureCollection ? ['get', 'color'] : '#9C9CAA',
          'line-width': 5,
          'line-opacity': 0.9,
        }}
        layout={{ 'line-cap': 'round', 'line-join': 'round' }}
      />
      {hasComfortDashed && (
        <Layer
          id="rb2-stress-line-unknown"
          type="line"
          filter={['==', ['get', 'dashed'], true]}
          paint={{
            'line-color': COMFORT_TONE_COLORS.unknown,
            'line-width': 5,
            'line-opacity': 0.85,
            'line-dasharray': [2, 2],
          }}
          layout={{ 'line-cap': 'butt', 'line-join': 'round' }}
        />
      )}
    </Source>
  );
}

export default TrafficStressLayer;
