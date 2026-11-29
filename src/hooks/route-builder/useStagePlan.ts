/**
 * useStagePlan — the multi-day split of the route on the map (Phase 3
 * item 5). The split itself is pure and instant (stagePlanner.ts); places to
 * stay are looked up only when the rider asks (`findPlaces`, stagePlaces.ts)
 * and then each break snaps to the nearest lodging or camping. The rider
 * can move any day's end. Everything lives in the store's `stagePlan`
 * (persisted, and saved with the route as `routes.stages`), tied to the
 * geometry it was made for: a hand edit to the route asks for a re-split.
 */
import { useCallback, useMemo, useState } from 'react';
import type { Coordinate } from '../../types/geo';
import { useRouteBuilderStore } from '../../stores/routeBuilderStore';
import { geometryKey } from '../../utils/wayTags';
import {
  breakWindows,
  daysFromBreaks,
  flatProfile,
  moveBreak,
  planBreaks,
  planBreaksByTime,
  resupplyNear,
  sliceProfile,
  snapBreaks,
  type DayEta,
  type ProfilePoint,
  type StageDay,
  type StagePlace,
  type StageSettings,
} from '../../utils/stagePlanner';
import { findPlacesNearBreaks, type QueryPois } from '../../utils/stagePlaces';
import { sliceCoordsByDistance3D } from '../../utils/lineSlice';
import { exportAndDownloadRoute } from '../../utils/routeExport';

type ExportFormat = 'gpx' | 'tcx' | 'fit';
import { withElevations } from './useRoutePersistence';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';

/** What the store (and routes.stages) holds. */
export interface StagePlanState {
  settings: StageSettings;
  /** Places found near the breaks; null until the rider asks. */
  places: StagePlace[] | null;
  /** Breaks whose lookup failed. */
  failedBreaks: number[];
  /** Manual day ends: break index → km. */
  overrides: Record<string, number>;
  geomKey: string;
}

export interface PlannedDay extends StageDay {
  /** Estimated riding time for the day, seconds (from its own start). */
  seconds: number | null;
  /** Where the day ends, when it's a place to stay. */
  place: StagePlace | null;
  /** Other places to end this day (for "Move end"). */
  options: StagePlace[];
  resupply: StagePlace[];
  /** The lookup for this day's end failed. */
  lookupFailed: boolean;
  /** Last day: no break, the route's end. */
  isLast: boolean;
}

export const DEFAULT_STAGE_SETTINGS: StageSettings = { mode: 'days', value: 2, overnight: 'either' };

export interface UseStagePlanReturn {
  /** A split exists for this route. */
  active: boolean;
  /** A split exists but was made for a different geometry. */
  stale: boolean;
  settings: StageSettings;
  days: PlannedDay[];
  breaks_km: number[];
  placesStatus: 'idle' | 'loading' | 'ready';
  split: (settings: StageSettings) => void;
  clear: () => void;
  findPlaces: () => Promise<void>;
  moveEnd: (dayIndex: number, km: number) => void;
  exportDay: (dayIndex: number, format: ExportFormat) => Promise<void>;
}

export interface UseStagePlanOptions {
  geometry: { coordinates: Coordinate[] } | null;
  profile: ProfilePoint[] | null;
  total_km: number;
  /** The rider's ETA for a rebased profile (personalizedETA). */
  eta?: DayEta | null;
  routeName?: string;
  /** Test seam. */
  queryPois?: QueryPois;
}

export function useStagePlan({ geometry, profile, total_km, eta = null, routeName = 'Route', queryPois }: UseStagePlanOptions): UseStagePlanReturn {
  const stored = useRouteBuilderStore((s) => s.stagePlan) as StagePlanState | null;
  const setStagePlan = useRouteBuilderStore((s) => s.setStagePlan) as (p: StagePlanState | null) => void;
  const [placesStatus, setPlacesStatus] = useState<'idle' | 'loading' | 'ready'>('idle');

  const coords = geometry?.coordinates ?? null;
  const geomKey = useMemo(() => (coords && coords.length >= 2 ? geometryKey(coords) : ''), [coords]);
  const plan = stored && stored.geomKey === geomKey ? stored : null;
  const settings = plan?.settings ?? stored?.settings ?? DEFAULT_STAGE_SETTINGS;

  const prof = useMemo(
    () => (profile && profile.length >= 2 ? profile : total_km > 0 ? flatProfile(total_km) : []),
    [profile, total_km],
  );
  const total = prof.length ? prof[prof.length - 1].distance_km : 0;

  const idealBreaks = useMemo(() => {
    if (!plan || prof.length < 2) return [];
    const s = plan.settings;
    if (s.mode === 'time') return eta ? planBreaksByTime(prof, s.value, eta) : [];
    return planBreaks(prof, { mode: s.mode, value: s.value });
  }, [plan, prof, eta]);

  const snapped = useMemo(() => {
    if (!plan) return [];
    const base = plan.places
      ? snapBreaks(idealBreaks, plan.places, { total_km: total, overnight: plan.settings.overnight })
      : idealBreaks.map((km) => ({ km, ideal_km: km, place: null as StagePlace | null, options: [] as StagePlace[] }));
    let breaks = base.map((b) => b.km);
    const overrides = Object.entries(plan.overrides ?? {});
    for (const [k, km] of overrides) breaks = moveBreak(breaks, Number(k), km, total);
    return base.map((b, i) => {
      if (!(String(i) in (plan.overrides ?? {}))) return b;
      const km = breaks[i];
      const place = b.options.find((p) => Math.abs(p.km - km) < 0.05) ?? null;
      return { ...b, km, place };
    });
  }, [plan, idealBreaks, total]);

  const breaks_km = snapped.map((b) => b.km);

  const days = useMemo((): PlannedDay[] => {
    if (!plan || prof.length < 2) return [];
    return daysFromBreaks(prof, breaks_km).map((d, i) => {
      const s = snapped[i];
      const dayEta = eta ? eta(sliceProfile(prof, d.start_km, d.end_km)) : null;
      return {
        ...d,
        seconds: dayEta?.totalSeconds ?? null,
        place: s?.place ?? null,
        options: s?.options ?? [],
        resupply: plan.places ? resupplyNear(d, plan.places) : [],
        lookupFailed: plan.failedBreaks?.includes(i) ?? false,
        isLast: i === breaks_km.length,
      };
    });
    // breaks_km is derived from snapped
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, prof, snapped, eta]);

  const split = useCallback(
    (next: StageSettings) => {
      if (!geomKey) return;
      setStagePlan({ settings: next, places: null, failedBreaks: [], overrides: {}, geomKey });
      setPlacesStatus('idle');
      trackRb2('stages_split', { mode: next.mode, value: next.value });
    },
    [geomKey, setStagePlan],
  );

  const clear = useCallback(() => {
    setStagePlan(null);
    setPlacesStatus('idle');
  }, [setStagePlan]);

  const findPlaces = useCallback(async () => {
    if (!plan || !coords || idealBreaks.length === 0) return;
    setPlacesStatus('loading');
    const results = await findPlacesNearBreaks(coords, idealBreaks, breakWindows(idealBreaks, total), queryPois);
    const seen = new Set<string>();
    const places: StagePlace[] = [];
    for (const r of results) {
      for (const p of r.places) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        places.push(p);
      }
    }
    const failedBreaks = results.filter((r) => r.failed).map((r) => r.index);
    // The rider may have re-split while this ran.
    const current = useRouteBuilderStore.getState().stagePlan as StagePlanState | null;
    if (!current || current.geomKey !== plan.geomKey || current.settings !== plan.settings) return;
    setStagePlan({ ...current, places: places.slice(0, 400), failedBreaks, overrides: {} });
    setPlacesStatus('ready');
    trackRb2('stages_places_found', {
      breaks: idealBreaks.length,
      places: places.length,
      failed: failedBreaks.length,
    });
  }, [plan, coords, idealBreaks, total, queryPois, setStagePlan]);

  const moveEnd = useCallback(
    (dayIndex: number, km: number) => {
      if (!plan || dayIndex >= breaks_km.length) return;
      setStagePlan({ ...plan, overrides: { ...(plan.overrides ?? {}), [String(dayIndex)]: km } });
      trackRb2('stage_end_moved', { day: dayIndex + 1 });
    },
    [plan, breaks_km.length, setStagePlan],
  );

  const exportDay = useCallback(
    async (dayIndex: number, format: ExportFormat) => {
      const day = days[dayIndex];
      if (!day || !coords) return;
      const full = (await withElevations(coords as unknown as [number, number][])) as number[][];
      const part = sliceCoordsByDistance3D(full, day.start_km * 1000, day.end_km * 1000);
      if (part.length < 2) return;
      exportAndDownloadRoute(
        {
          name: `${routeName} — Day ${dayIndex + 1}`,
          coordinates: part as [number, number, number][],
          distanceKm: day.distance_km,
          elevationGainM: day.gain_m,
          waypoints: day.place
            ? [{ lat: day.place.lat, lng: day.place.lon, name: day.place.name, type: 'poi' }]
            : undefined,
        },
        format,
      );
      trackRb2('stage_exported', { day: dayIndex + 1, format });
    },
    [days, coords, routeName],
  );

  return {
    active: !!plan,
    stale: !!stored && !plan && !!geomKey,
    settings,
    days,
    breaks_km,
    placesStatus: plan?.places ? 'ready' : placesStatus,
    split,
    clear,
    findPlaces,
    moveEnd,
    exportDay,
  };
}

export default useStagePlan;
