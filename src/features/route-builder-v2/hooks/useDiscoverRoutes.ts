/**
 * useDiscoverRoutes — Owns saved-route discovery, nearby public route
 * discovery, collections, and preview hover state for RouteBuilder2.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDiscovery } from '../discover/useDiscovery';
import { useCollections } from '../discover/useCollections';
import { targetDistanceKm } from '../discover/rankRoutes';
import { runFlatSpeedKmh } from '../../../utils/runProfiles';
import { trackRb2 } from '../telemetry/trackRb2';
import type { DiscoverTab } from '../components/discover/DiscoverHub';
import type { ArrivalContext } from '../arrival/arrivalSession';
import type { ComfortLevel } from '../../../utils/comfortLevels';
import type { Coordinate } from '../../../types/geo';
import type { UseRoutePersistenceReturn } from '../../../hooks/route-builder';

export interface DiscoverRouteItem {
  id: string;
  name?: string;
  distance_km?: number | null;
  elevation_gain_m?: number | null;
  sport?: 'cycling' | 'running';
}

export interface UseDiscoverRoutesParams {
  userId: string | null;
  discoverOpen: boolean;
  waypoints: unknown;
  viewportCenter: Coordinate | null;
  sport: 'cycling' | 'running';
  isRun: boolean;
  routeProfile: string;
  runThresholdPaceSec: number | null;
  comfortLevel: ComfortLevel;
  arrivalCtx: ArrivalContext | null;
  nextPlanned: { name: string; targetDurationMinutes?: number | null; targetDistanceKm?: number | null } | null;
  persistence: UseRoutePersistenceReturn;
  onLoaded: (id: string) => void;
  onClosePanels: () => void;
}

export function useDiscoverRoutes({
  userId,
  discoverOpen,
  waypoints,
  viewportCenter,
  sport,
  isRun,
  routeProfile,
  runThresholdPaceSec,
  comfortLevel,
  arrivalCtx,
  nextPlanned,
  persistence,
  onLoaded,
  onClosePanels,
}: UseDiscoverRoutesParams) {
  const [discoverRoutes, setDiscoverRoutes] = useState<DiscoverRouteItem[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const discoverLoadedRef = useRef(false);

  const [discoverTab, setDiscoverTab] = useState<DiscoverTab>('near');
  const [discoverPreview, setDiscoverPreview] = useState<string | null>(null);
  const [discoverSignupOpen, setDiscoverSignupOpen] = useState(false);
  // "Add to collection" from the route's own actions panel.
  const [collectSavedRoute, setCollectSavedRoute] = useState<{ id: string; name: string } | null>(null);

  const discoverPaceKmh = isRun
    ? runFlatSpeedKmh({ profile: routeProfile, thresholdPaceSec: runThresholdPaceSec })
    : undefined;
  const arrivalTargetKm = arrivalCtx
    ? arrivalCtx.distanceKm ??
      targetDistanceKm({ targetDurationMinutes: arrivalCtx.durationMinutes }, discoverPaceKmh)
    : null;
  const discoverTargetKm = arrivalTargetKm ?? targetDistanceKm(nextPlanned, discoverPaceKmh);
  const discoverTargetLabel = arrivalCtx
    ? `${arrivalCtx.workoutName ?? 'Planned ride'}${arrivalTargetKm ? ` · ~${arrivalTargetKm} km` : ''}`
    : nextPlanned
      ? `${nextPlanned.name}${discoverTargetKm ? ` · ~${discoverTargetKm} km` : ''}`
      : null;

  const loadDiscover = useCallback(async () => {
    setDiscoverLoading(true);
    const rows = await persistence.listSavedRoutes();
    setDiscoverRoutes(rows);
    setDiscoverLoading(false);
    discoverLoadedRef.current = true;
  }, [persistence]);

  // Lazily fetch the discover list the first time its surface opens, and
  // refresh after a save so a newly-saved route appears.
  useEffect(() => {
    // Guests have no saved routes; asking sets an "authenticated" error.
    if (discoverOpen && userId && !discoverLoadedRef.current) void loadDiscover();
  }, [discoverOpen, loadDiscover, userId]);

  const handlePickDiscover = useCallback(
    async (id: string) => {
      const ok = await persistence.loadRoute(id);
      if (ok) {
        onLoaded(id);
        onClosePanels();
      }
    },
    [persistence, onLoaded, onClosePanels],
  );

  const firstWaypoint = (waypoints as Array<{ position?: Coordinate }> | null)?.[0]?.position ?? null;
  const discoverCenter = (firstWaypoint ?? viewportCenter ?? null) as [number, number] | null;

  const discovery = useDiscovery({
    enabled: discoverOpen && discoverTab === 'near',
    center: discoverCenter,
    sport,
    comfortLevel,
    defaultTargetKm: discoverTargetKm,
  });

  const collections = useCollections({
    enabled: discoverOpen && discoverTab === 'collections',
    center: discoverCenter,
    signedIn: !!userId,
    comfortLevel,
  });

  useEffect(() => {
    if (!discoverOpen) setDiscoverPreview(null);
  }, [discoverOpen]);

  const handleOpenPublic = useCallback(
    async (id: string) => {
      trackRb2('discover_open', { tab: discoverTab });
      setDiscoverPreview(null);
      await handlePickDiscover(id);
    },
    [discoverTab, handlePickDiscover],
  );

  const invalidateSavedList = useCallback(() => {
    discoverLoadedRef.current = false;
  }, []);

  return {
    discoverRoutes,
    discoverLoading,
    discoverTab,
    setDiscoverTab,
    discoverPreview,
    setDiscoverPreview,
    discoverSignupOpen,
    setDiscoverSignupOpen,
    collectSavedRoute,
    setCollectSavedRoute,
    discoverCenter,
    discoverTargetKm,
    discoverTargetLabel,
    discovery,
    collections,
    handlePickDiscover,
    handleOpenPublic,
    invalidateSavedList,
  };
}
