/**
 * useRouteSurface — always-on surface analysis for the active route.
 *
 * Twin of useRouteStress: runs `measureRouteSurface` (roadAttributes.ts,
 * which shares its corridor-ways cache with the traffic-stress analysis, so
 * one BRouter re-ride serves both) for whatever geometry is on the map,
 * debounced and sequence-guarded. Feeds the Surface overlay, the summary
 * bar with its provenance line, the stats card and the personalised ETA.
 */

import { useEffect, useRef, useState } from 'react';
import type { Coordinate } from '../../types/geo';
import { measureRouteSurface, type RouteSurfaceResult, type SurfaceForWay } from '../../utils/roadAttributes';
import type { TaggedWay } from '../../utils/wayTags';
import { geometryKey } from '../../utils/wayTags';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';

export type RouteSurfaceStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

export interface UseRouteSurfaceReturn {
  result: RouteSurfaceResult | null;
  status: RouteSurfaceStatus;
}

export const SURFACE_DEBOUNCE_MS = 800;
export const SURFACE_RETRY_MS = 4000;

export function useRouteSurface(
  geometry: { coordinates: Coordinate[] } | null,
  taggedWays: ReadonlyArray<TaggedWay> | null = null,
  /** Rider corrections (useRoadCorrections); `key` changes when they do. */
  corrections: { surfaceForWay: SurfaceForWay; key: string } | null = null,
): UseRouteSurfaceReturn {
  const [result, setResult] = useState<RouteSurfaceResult | null>(null);
  const [status, setStatus] = useState<RouteSurfaceStatus>('idle');
  const seqRef = useRef(0);
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const taggedWaysRef = useRef(taggedWays);
  taggedWaysRef.current = taggedWays;
  const correctionsRef = useRef(corrections);
  correctionsRef.current = corrections;

  const key =
    geometry && geometry.coordinates.length >= 2
      ? `${geometryKey(geometry.coordinates)}|${corrections?.key ?? ''}`
      : '';

  // Keyed on the coordinates (and corrections) only, never the geometry
  // object: a re-render that rebuilt the object used to cancel the pending
  // measure and then skip the key as already started (see useRouteStress).
  useEffect(() => {
    const coords = geometryRef.current?.coordinates;
    if (!coords || !key) {
      seqRef.current += 1;
      setResult(null);
      setStatus('idle');
      return;
    }

    const seq = ++seqRef.current;
    setStatus('loading');
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const attempt = async (retriesLeft: number) => {
      let next: RouteSurfaceResult | null = null;
      try {
        const surfaceForWay = correctionsRef.current?.surfaceForWay;
        next = await measureRouteSurface(coords, {
          taggedWays: taggedWaysRef.current,
          ...(surfaceForWay ? { surfaceForWay } : {}),
        });
      } catch {
        next = null;
      }
      if (seq !== seqRef.current) return;
      if (!next && retriesLeft > 0) {
        retryTimer = setTimeout(() => void attempt(retriesLeft - 1), SURFACE_RETRY_MS);
        return;
      }
      setResult(next);
      setStatus(next ? 'ready' : 'unavailable');
      if (next) {
        trackRb2('surface_computed', {
          gravel_pct: next.summary.gravelPct,
          inferred_pct: next.summary.inferredPct,
          unknown_pct: next.summary.unknownPct,
          source: next.source,
        });
      }
    };

    const timer = setTimeout(() => void attempt(1), SURFACE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [key]);

  return { result, status };
}

export default useRouteSurface;
