/**
 * useDiscovery — public routes near a place, ranked by comfort at the
 * rider's level and fit to what they ask for (Phase 3 item 6;
 * api/route-discovery.js does the ranking).
 *
 * Searches only while `enabled` (the Discover panel is open), debounced, and
 * sequence-guarded so a slow answer for an old place never replaces a newer
 * one. Signed out works: the search is public.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  searchPublicRoutes,
  type DiscoveredRoute,
  type DiscoverClimb,
  type DiscoverSurface,
} from '../../../utils/discoveryApi';
import { trackRb2 } from '../telemetry/trackRb2';

export const DISCOVERY_DEBOUNCE_MS = 500;
export const DEFAULT_RADIUS_KM = 25;

export interface DiscoveryFilters {
  /** null = any distance. */
  target_km: number | null;
  surface: DiscoverSurface;
  climb: DiscoverClimb;
  radius_km: number;
}

export interface UseDiscoveryOptions {
  enabled: boolean;
  /** Where to search: the route's start, else the map center. */
  center: [number, number] | null;
  sport: 'cycling' | 'running';
  comfortLevel: number;
  /** Prefill for the distance filter (today's target), applied once. */
  defaultTargetKm?: number | null;
  /** Test seam. */
  search?: typeof searchPublicRoutes;
}

export interface UseDiscoveryReturn {
  routes: DiscoveredRoute[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  filters: DiscoveryFilters;
  setFilters: (patch: Partial<DiscoveryFilters>) => void;
  refresh: () => void;
}

/** Rounded so panning a few metres doesn't search again. */
function centerKey(center: [number, number] | null): string {
  return center ? `${center[0].toFixed(3)},${center[1].toFixed(3)}` : '';
}

export function useDiscovery({
  enabled,
  center,
  sport,
  comfortLevel,
  defaultTargetKm = null,
  search = searchPublicRoutes,
}: UseDiscoveryOptions): UseDiscoveryReturn {
  const [filters, setFiltersState] = useState<DiscoveryFilters>({
    target_km: defaultTargetKm && defaultTargetKm > 0 ? Math.round(defaultTargetKm) : null,
    surface: 'any',
    climb: 'any',
    radius_km: DEFAULT_RADIUS_KM,
  });
  const [routes, setRoutes] = useState<DiscoveredRoute[]>([]);
  const [status, setStatus] = useState<UseDiscoveryReturn['status']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const seqRef = useRef(0);
  const prefilled = useRef(defaultTargetKm != null && defaultTargetKm > 0);
  const centerRef = useRef(center);
  centerRef.current = center;

  // Today's target can arrive after the panel opened.
  useEffect(() => {
    if (prefilled.current || !(defaultTargetKm && defaultTargetKm > 0)) return;
    prefilled.current = true;
    setFiltersState((f) => (f.target_km == null ? { ...f, target_km: Math.round(defaultTargetKm) } : f));
  }, [defaultTargetKm]);

  const key = centerKey(center);
  useEffect(() => {
    const seq = ++seqRef.current;
    const c = centerRef.current;
    if (!enabled || !c) return;
    setStatus('loading');
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await search({
            center: c,
            sport,
            comfort_level: comfortLevel,
            target_km: filters.target_km,
            surface: filters.surface,
            climb: filters.climb,
            radius_km: filters.radius_km,
          });
          if (seq !== seqRef.current) return;
          setRoutes(res.routes ?? []);
          setError(null);
          setStatus('ready');
          trackRb2('discover_search', {
            results: res.routes?.length ?? 0,
            total: res.total ?? 0,
            sport,
            comfort_level: comfortLevel,
            surface: filters.surface,
            climb: filters.climb,
            has_target: filters.target_km != null,
          });
        } catch (e) {
          if (seq !== seqRef.current) return;
          setError(e instanceof Error ? e.message : String(e));
          setStatus('error');
        }
      })();
    }, DISCOVERY_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [enabled, key, sport, comfortLevel, filters, nonce, search]);

  const setFilters = useCallback((patch: Partial<DiscoveryFilters>) => {
    setFiltersState((f) => ({ ...f, ...patch }));
  }, []);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  return { routes, status, error, filters, setFilters, refresh };
}

export default useDiscovery;
