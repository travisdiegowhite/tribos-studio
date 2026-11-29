/**
 * useRoutePersistence — Route Builder 2.0 save / load / export hook.
 *
 * Thin wrapper around v1's `routesService` for save/load and
 * `routeExport` for GPX/TCX/FIT serialization. S2 rewire: drops the
 * executor-type imports; otherwise behavior is the same as P1.2 since
 * persistence never went through the executor adapter.
 */
import { useCallback, useRef, useState } from 'react';
import type { ComfortSummary } from '../../utils/comfortSummary';
import { geometryKey } from '../../utils/wayTags';
import { useRouteBuilderStore } from '../../stores/routeBuilderStore';
import * as routesService from '../../utils/routesService';
import { exportAndDownloadRoute, generateFIT } from '../../utils/routeExport';
import type { RouteData } from '../../utils/routeExport';
import { wahooService } from '../../utils/wahooService';
import { getElevationData } from '../../utils/elevation';
import { waypointCoordsForGeometry } from './routeSnapshot';
import { parseGpxFile } from '../../utils/gpxParser.js';
import { parseTcxRoute, parseFitRoute, routeFileKind } from '../../utils/routeFileParsers';
import { garminService } from '../../utils/garminService';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';
import type { Coordinate } from '../../types/geo';
import { profileFromSavedRoute, sportOfSavedRoute } from '../../utils/runProfiles';
import { generatedByForOrigin } from './routeOrigin';

interface GpxTrackPoint {
  latitude: number;
  longitude: number;
  elevation?: number | null;
  distance_m?: number | null;
}

interface GpxParseResult {
  metadata?: { name?: string };
  summary?: {
    totalDistance_km?: number;
    totalAscent?: number;
    totalMovingTime?: number;
    totalElapsedTime?: number;
  };
  trackPoints?: GpxTrackPoint[];
}

const parseGpx = parseGpxFile as (
  content: string,
  fileName?: string,
) => Promise<GpxParseResult>;

interface SavedRouteRow {
  id: string;
  name?: string;
  description?: string | null;
  geometry?: unknown;
  distance_km?: number | null;
  elevation_gain_m?: number | null;
  estimated_duration_minutes?: number | null;
  waypoints?: unknown[] | null;
  is_owner?: boolean;
  surface_type?: string | null;
  /** routes.sport (migration 135); the API infers it when the column is missing. */
  sport?: string | null;
  generated_by?: string | null;
  /** routes.stages (migration 142): the multi-day split, when saved. */
  stages?: unknown;
  /** Migration 143 (owner reads only). */
  visibility?: string | null;
  hide_ends?: boolean | null;
  discover_hidden_at?: string | null;
}

/** The store's multi-day split, if it was made for this geometry (else null: cleared on save). */
function stagesForSave(geometry: unknown): unknown {
  const plan = useRouteBuilderStore.getState().stagePlan as { geomKey?: string } | null;
  const coords = (geometry as { coordinates?: number[][] } | null)?.coordinates;
  if (!plan || !Array.isArray(coords) || coords.length < 2) return null;
  return plan.geomKey === geometryKey(coords) ? plan : null;
}

const saveRoute = routesService.saveRoute as (data: unknown) => Promise<SavedRouteRow>;
// Signed-out visitors opening a shared /ride/:id fall back to the public read.
const getRoute = routesService.getRouteForViewer as (id: string) => Promise<SavedRouteRow | null>;
const listRoutesSvc = routesService.listRoutes as () => Promise<SavedRouteRow[]>;
const deleteRouteSvc = routesService.deleteRoute as (id: string) => Promise<unknown>;
const setRouteVisibilitySvc = routesService.setRouteVisibility as (
  id: string,
  visibility: ShareVisibility | 'private',
  extras?: { hideEnds?: boolean; comfortSummary?: ComfortSummary | null },
) => Promise<unknown>;

/** How long a save waits for the comfort summary before saving without it. */
export const COMFORT_SUMMARY_TIMEOUT_MS = 4000;
const NO_SUMMARY = Symbol('no-summary');

/** The summary, null (no road data), or NO_SUMMARY (no provider, failed or slow: leave the stored one). */
async function resolveSummary(
  provider: (() => Promise<ComfortSummary | null>) | undefined,
): Promise<ComfortSummary | null | typeof NO_SUMMARY> {
  if (!provider) return NO_SUMMARY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      provider(),
      new Promise<typeof NO_SUMMARY>((resolve) => {
        timer = setTimeout(() => resolve(NO_SUMMARY), COMFORT_SUMMARY_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return NO_SUMMARY;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The saved route's sharing, as the owner last set it. */
export interface RouteSharing {
  visibility: 'private' | 'unlisted' | 'public';
  /** The first and last 300 m are hidden from other riders. */
  hideEnds: boolean;
  /** Hidden from Discover after rider reports or by an admin. */
  discoverHidden: boolean;
}

const PRIVATE_SHARING: RouteSharing = { visibility: 'private', hideEnds: true, discoverHidden: false };

export interface UseRoutePersistenceOptions {
  /**
   * The route's comfort check at every level (comfortSummary.ts), sent with
   * saves and shares so Discover can rank a public route. RouteBuilder2
   * builds it from the cached corridor ways.
   */
  getComfortSummary?: () => Promise<ComfortSummary | null>;
}

/** Who can open a shared link: anyone with it (unlisted) or anyone (public). */
export type ShareVisibility = 'unlisted' | 'public';

export type ExportFormat = 'gpx' | 'tcx' | 'fit';

type ExportCoordinates = [number, number][] | [number, number, number][];

/**
 * Exported files and device pushes need per-point elevation, but the
 * store's `routeGeometry` holds 2-tuple [lng, lat] coordinates — the
 * elevation profile lives in parallel arrays owned by the analysis
 * layer and never reaches this hook. Resolve it here via
 * `getElevationData` (module-level cache + in-flight dedup, so a route
 * whose profile is already displayed resolves without a new fetch) and
 * zip to [lng, lat, ele]. On failure, fall back to the flat
 * coordinates rather than blocking the export.
 */
/** Encode FIT bytes as the data URI shape Wahoo's route API expects. */
function fitToDataUri(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:application/vnd.fit;base64,${btoa(binary)}`;
}

export async function withElevations(coords: ExportCoordinates): Promise<ExportCoordinates> {
  if (coords.length === 0 || coords[0].length === 3) return coords;
  try {
    const profile = (await getElevationData(coords as [number, number][])) as Array<{
      elevation: number;
    }> | null;
    if (!profile || !Array.isArray(profile) || profile.length !== coords.length) return coords;
    return coords.map(
      (c, i) => [c[0], c[1], profile[i].elevation] as [number, number, number],
    );
  } catch {
    return coords;
  }
}

/**
 * Outcome of a direct device push. `courses_unavailable` is the
 * Garmin-Courses-API-disabled case the caller falls back to a TCX
 * download for; `reconnect` means the integration needs re-auth.
 */
export type DevicePushResult =
  | { ok: true; message: string }
  | {
      ok: false;
      reason: 'no_route' | 'reconnect' | 'courses_unavailable' | 'error';
      message: string;
    };

/**
 * Outcome of a share-link copy. `not_saved` means the route has no id yet —
 * the caller should prompt the user to save first. `error` means the route
 * couldn't be made shareable (visibility update failed), so no link was
 * copied — a link the recipient can't open is worse than no link.
 */
export type ShareResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'not_saved' }
  | { ok: false; reason: 'error'; message: string };

export interface SavedRoute {
  id: string;
  name?: string;
}

export interface SavedRouteSummary {
  id: string;
  name?: string;
  distance_km?: number | null;
  elevation_gain_m?: number | null;
  sport?: 'cycling' | 'running';
}

export interface UseRoutePersistenceReturn {
  isSaving: boolean;
  isLoading: boolean;
  lastError: string | null;
  savedRouteId: string | null;
  save: (name?: string, description?: string) => Promise<SavedRoute | null>;
  loadRoute: (id: string) => Promise<boolean>;
  listSavedRoutes: () => Promise<SavedRouteSummary[]>;
  /** Delete a saved route by id. Clears `savedRouteId` if it was the open one. */
  deleteRoute: (id: string) => Promise<boolean>;
  exportRoute: (format: ExportFormat) => Promise<void>;
  /**
   * Parse a .gpx file and load it as the current route. Returns the track
   * coordinates on success (so the caller can frame the camera) or null on
   * failure (with `lastError` set).
   */
  importGpx: (file: File) => Promise<Coordinate[] | null>;
  /** Import a GPX, TCX or FIT file as the current route. */
  importRouteFile: (file: File) => Promise<Coordinate[] | null>;
  /** True while a device push is in flight. */
  isPushingToDevice: boolean;
  /** Whether the user's Garmin account is connected (null = not yet checked). */
  checkGarminConnection: () => Promise<boolean>;
  /**
   * Push the current route to Garmin Connect as a Course. Returns a
   * structured result so the caller owns notifications + the
   * Courses-API-unavailable → TCX fallback.
   */
  pushToGarmin: () => Promise<DevicePushResult>;
  /** Whether the user's Wahoo account is connected. */
  checkWahooConnection: () => Promise<boolean>;
  /**
   * Push the current route to Wahoo Cloud as a FIT course (encoded
   * client-side). Same structured result contract as pushToGarmin.
   */
  pushToWahoo: () => Promise<DevicePushResult>;
  /**
   * Share the route (unlisted by default — anyone with the link — or
   * public) and copy its `/r/:id` link. Requires the route to be saved;
   * returns `not_saved` otherwise so the caller can prompt a save.
   */
  shareRoute: (visibility?: ShareVisibility, options?: { hideEnds?: boolean }) => Promise<ShareResult>;
  /** The open route's sharing (private for an unsaved route or another rider's copy). */
  sharing: RouteSharing;
}

export function useRoutePersistence(options: UseRoutePersistenceOptions = {}): UseRoutePersistenceReturn {
  const summaryRef = useRef(options.getComfortSummary);
  summaryRef.current = options.getComfortSummary;
  const [sharing, setSharing] = useState<RouteSharing>(PRIVATE_SHARING);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [savedRouteId, setSavedRouteId] = useState<string | null>(null);
  const [isPushingToDevice, setIsPushingToDevice] = useState(false);

  const routeGeometry = useRouteBuilderStore((s) => s.routeGeometry);
  const routeCues = useRouteBuilderStore((s) => s.routeCues);
  const routeName = useRouteBuilderStore((s) => s.routeName);
  const routeDescription = useRouteBuilderStore((s) => s.routeDescription);
  const routeStats = useRouteBuilderStore((s) => s.routeStats);
  const waypoints = useRouteBuilderStore((s) => s.waypoints);
  const trainingGoal = useRouteBuilderStore((s) => s.trainingGoal);
  const routeType = useRouteBuilderStore((s) => s.routeType);
  const routeProfile = useRouteBuilderStore((s) => s.routeProfile);
  const sport = useRouteBuilderStore((s) => s.sport);
  const routeOrigin = useRouteBuilderStore((s) => s.routeOrigin);
  const setRouteFromStore = useRouteBuilderStore((s) => s.setRoute);
  const setRouteName = useRouteBuilderStore((s) => s.setRouteName);
  const setRouteDescription = useRouteBuilderStore((s) => s.setRouteDescription);

  const save = useCallback(
    async (nameOverride?: string, descriptionOverride?: string): Promise<SavedRoute | null> => {
      if (!routeGeometry) {
        setLastError('No route to save');
        return null;
      }
      setIsSaving(true);
      setLastError(null);
      const startedAt = Date.now();
      try {
        const name = nameOverride ?? routeName ?? 'Untitled Route';
        if (nameOverride && nameOverride !== routeName) setRouteName(name);
        const description = descriptionOverride ?? routeDescription ?? '';
        if (descriptionOverride !== undefined && descriptionOverride !== routeDescription) {
          setRouteDescription(description);
        }
        const distance_km = routeStats?.distance_km ?? null;
        const elevation_gain_m = routeStats?.elevation_gain_m ?? null;
        const duration_s = routeStats?.duration_s ?? null;
        const routeData = {
          id: savedRouteId ?? undefined,
          name,
          description,
          geometry: routeGeometry,
          distance_km,
          elevation_gain_m,
          estimated_duration_minutes:
            duration_s != null ? Math.round(duration_s / 60) : null,
          route_type: routeType,
          training_goal: trainingGoal,
          surface_type: routeProfile,
          sport,
          generated_by: generatedByForOrigin(routeOrigin),
          waypoints: waypoints?.length ? waypoints : null,
          stages: stagesForSave(routeGeometry),
        } as Record<string, unknown>;
        // A changed line needs a new comfort check: send the current one
        // (null when there's no road data), or nothing to keep the stored one.
        const summary = await resolveSummary(summaryRef.current);
        if (summary !== NO_SUMMARY) routeData.comfort_summary = summary;
        const saved = await saveRoute(routeData);
        const isNew = !savedRouteId;
        setSavedRouteId(saved.id);
        if (isNew) setSharing(PRIVATE_SHARING);
        trackRb2('route_saved', {
          is_new: isNew,
          sport,
          distance_km,
          elevation_gain_m,
          duration_ms: Date.now() - startedAt,
        });
        return { id: saved.id, name };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setLastError(message);
        trackRb2('route_save_failed', { error_message: message.slice(0, 200) });
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [
      routeGeometry,
      routeName,
      routeDescription,
      routeStats,
      routeType,
      trainingGoal,
      routeProfile,
      sport,
      routeOrigin,
      waypoints,
      savedRouteId,
      setRouteName,
      setRouteDescription,
    ],
  );

  const loadRoute = useCallback(
    async (id: string): Promise<boolean> => {
      setIsLoading(true);
      setLastError(null);
      try {
        const route = await getRoute(id);
        if (!route) {
          setLastError('Route not found');
          return false;
        }
        setRouteFromStore({
          geometry: route.geometry,
          name: route.name,
          description: route.description ?? '',
          stats: {
            distance_km: route.distance_km ?? 0,
            elevation_gain_m: route.elevation_gain_m ?? 0,
            duration_s: route.estimated_duration_minutes
              ? route.estimated_duration_minutes * 60
              : 0,
          },
          waypoints: route.waypoints ?? [],
          source: 'loaded',
          origin: route.generated_by === 'ai' ? 'ai' : null,
          // The saved multi-day split, or none.
          stagePlan: route.stages ?? null,
        });
        // Reopen on the route's own profile and sport, so a saved run is
        // edited as a run (the store kept whatever was last used before).
        const profile = profileFromSavedRoute(route);
        if (profile) useRouteBuilderStore.getState().setRouteProfile(profile);
        // A shared route someone else owns loads as an unsaved copy: keeping
        // its id would make Save attempt an update the API rejects.
        const isOwner = route.is_owner !== false;
        setSavedRouteId(isOwner ? route.id : null);
        setSharing(
          isOwner
            ? {
                visibility:
                  route.visibility === 'public' || route.visibility === 'unlisted' ? route.visibility : 'private',
                hideEnds: route.hide_ends !== false,
                discoverHidden: !!route.discover_hidden_at,
              }
            : PRIVATE_SHARING,
        );
        trackRb2('route_loaded', { route_id: route.id, is_owner: isOwner });
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setLastError(message);
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [setRouteFromStore],
  );

  const exportRoute = useCallback(
    async (format: ExportFormat) => {
      if (!routeGeometry || !Array.isArray((routeGeometry as { coordinates?: unknown[] }).coordinates)) {
        setLastError('No route to export');
        return;
      }
      const coords = (routeGeometry as { coordinates: ExportCoordinates }).coordinates;
      try {
        const coordinates = await withElevations(coords);
        exportAndDownloadRoute(
          {
            name: routeName ?? 'Untitled Route',
            coordinates,
            cues: (routeCues as RouteData['cues']) ?? null,
            distanceKm: routeStats?.distance_km ?? undefined,
            elevationGainM: routeStats?.elevation_gain_m ?? undefined,
            waypoints: Array.isArray(waypoints)
              ? waypoints
                  .filter((wp): wp is { position: [number, number]; type?: string; name?: string } => {
                    const p = (wp as { position?: unknown }).position;
                    return Array.isArray(p) && p.length === 2;
                  })
                  .map((wp) => ({
                    lng: wp.position[0],
                    lat: wp.position[1],
                    name: wp.name,
                    type: (wp.type as 'start' | 'end' | 'waypoint' | 'poi' | undefined) ?? 'waypoint',
                  }))
              : undefined,
          },
          format,
        );
        trackRb2('route_exported', { format, route_id: savedRouteId });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setLastError(message);
        trackRb2('route_export_failed', { format, error_message: message.slice(0, 200) });
      }
    },
    [routeGeometry, routeCues, routeName, routeStats, waypoints, savedRouteId],
  );

  const listSavedRoutes = useCallback(async (): Promise<SavedRouteSummary[]> => {
    try {
      const rows = await listRoutesSvc();
      return (rows ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        distance_km: r.distance_km ?? null,
        elevation_gain_m: r.elevation_gain_m ?? null,
        sport: sportOfSavedRoute(r),
      }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setLastError(message);
      return [];
    }
  }, []);

  const deleteRoute = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await deleteRouteSvc(id);
        setSavedRouteId((cur) => (cur === id ? null : cur));
        trackRb2('route_deleted', {});
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setLastError(message);
        return false;
      }
    },
    [],
  );

  // GPX, TCX or FIT (routeFileParsers.ts), chosen by extension. Everything
  // after parsing is shared: canonical coordinates, stats, control points.
  const importRouteFile = useCallback(
    async (file: File): Promise<Coordinate[] | null> => {
      setIsLoading(true);
      setLastError(null);
      const kind = routeFileKind(file.name) ?? 'gpx';
      const label = kind.toUpperCase();
      try {
        // Blob.text()/arrayBuffer() are missing on older Safari (and jsdom) —
        // fall back to FileReader.
        const readText = (): Promise<string> =>
          typeof file.text === 'function'
            ? file.text()
            : new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
                reader.readAsText(file);
              });
        const readBytes = async (): Promise<Uint8Array> => {
          if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
          return new Promise<Uint8Array>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
            reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
            reader.readAsArrayBuffer(file);
          });
        };
        let parsed: GpxParseResult;
        if (kind === 'gpx') {
          parsed = await parseGpx(await readText(), file.name);
        } else {
          const route = kind === 'tcx' ? parseTcxRoute(await readText()) : parseFitRoute(await readBytes());
          parsed = {
            metadata: { name: route.name ?? undefined },
            summary: {
              totalDistance_km: route.distance_km ?? undefined,
              totalAscent: route.ascent_m ?? undefined,
              totalMovingTime: route.duration_s ?? undefined,
            },
            trackPoints: route.trackPoints,
          };
        }
        const points = parsed.trackPoints ?? [];
        if (points.length < 2) {
          setLastError(`${label} file has too few track points to build a route.`);
          trackRb2('route_import_failed', { reason: 'too_few_points' });
          return null;
        }
        // GPX track points are {latitude, longitude, elevation?}; convert at
        // this seam to canonical [lng, lat] (T1.2 coordinate contract),
        // keeping per-point elevation as a GeoJSON third element when the
        // file carries it — it flows through to the profile and re-export.
        const coordinates: Coordinate[] = points.map(
          (p) => [p.longitude, p.latitude] as Coordinate,
        );
        const hasElevation = points.some((p) => typeof p.elevation === 'number');
        const geometryCoordinates = hasElevation
          ? points.map(
              (p) =>
                [
                  p.longitude,
                  p.latitude,
                  typeof p.elevation === 'number' ? p.elevation : 0,
                ] as [number, number, number],
            )
          : coordinates;
        const summary = parsed.summary ?? {};
        const stats = {
          distance_km: summary.totalDistance_km ?? 0,
          elevation_gain_m: summary.totalAscent ?? 0,
          duration_s: summary.totalMovingTime || summary.totalElapsedTime || 0,
        };
        const name =
          parsed.metadata?.name?.trim() ||
          file.name.replace(/\.(gpx|tcx|fit)$/i, '').trim() ||
          'Imported Route';
        // Seed control points along the whole track (same resampling as
        // generated routes) so an edit re-routes one leg, not the entire
        // import between its two endpoints.
        const controlPoints = waypointCoordsForGeometry(geometryCoordinates);
        setRouteFromStore({
          geometry: { type: 'LineString', coordinates: geometryCoordinates },
          name,
          stats,
          waypoints: controlPoints.map((position, i) => ({
            id: `wp-${i}`,
            position,
            type:
              i === 0 ? 'start' : i === controlPoints.length - 1 ? 'end' : 'waypoint',
            name: '',
          })),
          source: 'imported',
          origin: null,
        });
        // Imported routes aren't persisted yet — clear any prior saved id so
        // the next Save creates a new row rather than overwriting.
        setSavedRouteId(null);
        trackRb2('route_imported', { point_count: points.length, source: kind });
        return coordinates;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setLastError(message);
        trackRb2('route_import_failed', { source: kind, error_message: message.slice(0, 200) });
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [setRouteFromStore],
  );
  /** Kept for existing callers: the same import, any supported file. */
  const importGpx = importRouteFile;

  const checkGarminConnection = useCallback(async (): Promise<boolean> => {
    try {
      const status = (await (garminService as {
        getConnectionStatus: () => Promise<{ connected?: boolean }>;
      }).getConnectionStatus()) ?? {};
      return status.connected === true;
    } catch {
      return false;
    }
  }, []);

  const pushToGarmin = useCallback(async (): Promise<DevicePushResult> => {
    const coords = (routeGeometry as { coordinates?: [number, number][] } | null)?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      setLastError('No route to send');
      return { ok: false, reason: 'no_route', message: 'No route to send' };
    }

    setIsPushingToDevice(true);
    setLastError(null);
    const routeData = {
      name: routeName ?? 'Untitled Route',
      coordinates: await withElevations(coords),
      distanceKm: routeStats?.distance_km ?? undefined,
      elevationGainM: routeStats?.elevation_gain_m ?? undefined,
      elevationLossM: routeStats?.elevation_loss_m ?? undefined,
      routeType,
      surfaceType: routeProfile,
    };

    try {
      const result = (await (garminService as {
        pushRoute: (data: unknown) => Promise<{
          success?: boolean;
          message?: string;
          error?: string;
          details?: string;
          code?: string;
          requiresReconnect?: boolean;
        }>;
      }).pushRoute(routeData)) ?? {};

      if (result.success) {
        trackRb2('route_pushed_to_device', {
          provider: 'garmin',
          distance_km: routeStats?.distance_km ?? null,
        });
        return {
          ok: true,
          message: result.message || 'Route sent to Garmin Connect. Sync your device to download it.',
        };
      }

      const detail = `${result.error ?? ''} ${result.details ?? ''}`.trim();
      const reason: 'reconnect' | 'courses_unavailable' | 'error' =
        result.requiresReconnect || /reconnect|authorization/i.test(detail)
          ? 'reconnect'
          : result.code === 'COURSES_API_NOT_AVAILABLE' ||
              /COURSES_API_NOT_AVAILABLE|ApplicationNotFound/i.test(detail)
            ? 'courses_unavailable'
            : 'error';

      const message =
        reason === 'reconnect'
          ? 'Please reconnect your Garmin account in Settings.'
          : reason === 'courses_unavailable'
            ? 'Direct send is not available yet — downloading a TCX instead.'
            : result.error || 'Failed to send route to Garmin';

      trackRb2('route_push_failed', { provider: 'garmin', reason });
      return { ok: false, reason, message };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setLastError(message);
      trackRb2('route_push_failed', { provider: 'garmin', reason: 'error' });
      return { ok: false, reason: 'error', message };
    } finally {
      setIsPushingToDevice(false);
    }
  }, [routeGeometry, routeName, routeStats, routeType, routeProfile]);

  const checkWahooConnection = useCallback(async (): Promise<boolean> => {
    try {
      const status = (await (wahooService as {
        getConnectionStatus: () => Promise<{ connected?: boolean }>;
      }).getConnectionStatus()) ?? {};
      return status.connected === true;
    } catch {
      return false;
    }
  }, []);

  const pushToWahoo = useCallback(async (): Promise<DevicePushResult> => {
    const coords = (routeGeometry as { coordinates?: ExportCoordinates } | null)?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      setLastError('No route to send');
      return { ok: false, reason: 'no_route', message: 'No route to send' };
    }

    setIsPushingToDevice(true);
    setLastError(null);
    try {
      const coordinates = await withElevations(coords);
      const fitBytes = generateFIT({
        name: routeName ?? 'Untitled Route',
        coordinates,
        cues: (routeCues as RouteData['cues']) ?? null,
        distanceKm: routeStats?.distance_km ?? undefined,
        elevationGainM: routeStats?.elevation_gain_m ?? undefined,
        elevationLossM: routeStats?.elevation_loss_m ?? undefined,
      });
      const [startLng, startLat] = coordinates[0];
      const result = (await (wahooService as {
        pushRoute: (data: unknown) => Promise<{
          success?: boolean;
          message?: string;
          error?: string;
          requiresReconnect?: boolean;
        }>;
      }).pushRoute({
        name: routeName ?? 'Untitled Route',
        description: routeDescription || '',
        fitBase64: fitToDataUri(fitBytes),
        external_id: savedRouteId ?? undefined,
        start_lat: startLat,
        start_lng: startLng,
        distance_m: Math.round((routeStats?.distance_km ?? 0) * 1000),
        ascent_m: Math.round(routeStats?.elevation_gain_m ?? 0),
        descent_m: Math.round(routeStats?.elevation_loss_m ?? 0),
      })) ?? {};

      if (result.success) {
        trackRb2('route_pushed_to_device', {
          provider: 'wahoo',
          distance_km: routeStats?.distance_km ?? null,
        });
        return {
          ok: true,
          message: result.message || 'Route sent to Wahoo. Sync your ELEMNT to download it.',
        };
      }

      const reason: 'reconnect' | 'error' = result.requiresReconnect ? 'reconnect' : 'error';
      trackRb2('route_push_failed', { provider: 'wahoo', reason });
      return {
        ok: false,
        reason,
        message:
          reason === 'reconnect'
            ? 'Please reconnect your Wahoo account in Settings.'
            : result.error || 'Failed to send route to Wahoo',
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const reconnect = /reconnect|authorization/i.test(message);
      setLastError(message);
      trackRb2('route_push_failed', { provider: 'wahoo', reason: 'error' });
      return {
        ok: false,
        reason: reconnect ? 'reconnect' : 'error',
        message: reconnect ? 'Please reconnect your Wahoo account in Settings.' : message,
      };
    } finally {
      setIsPushingToDevice(false);
    }
  }, [routeGeometry, routeCues, routeName, routeDescription, routeStats, savedRouteId]);

  const shareRoute = useCallback(async (
    visibility: ShareVisibility = 'unlisted',
    shareOptions: { hideEnds?: boolean } = {},
  ): Promise<ShareResult> => {
    if (!savedRouteId) {
      return { ok: false, reason: 'not_saved' };
    }
    // Route reads are owner-scoped by default; the link is only useful to a
    // recipient once the route is marked shareable (unlisted or public,
    // migration 140). A public route is listed in Discover, which ranks it
    // by its comfort check.
    const hideEnds = shareOptions.hideEnds ?? sharing.hideEnds;
    try {
      const extras: { hideEnds: boolean; comfortSummary?: ComfortSummary | null } = { hideEnds };
      if (visibility === 'public') {
        const summary = await resolveSummary(summaryRef.current);
        if (summary !== NO_SUMMARY) extras.comfortSummary = summary;
      }
      await setRouteVisibilitySvc(savedRouteId, visibility, extras);
      setSharing((prev) => ({ ...prev, visibility, hideEnds }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      trackRb2('route_share_failed', { error_message: message.slice(0, 200) });
      return { ok: false, reason: 'error', message };
    }
    // The /r/ page is public (no sign-in wall), so the link works for anyone.
    const url = `${window.location.origin}/r/${savedRouteId}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Fallback for browsers without the async clipboard API.
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // Even the fallback failed — still return ok with the url so the
        // caller can surface it for manual copy.
      }
    }
    trackRb2('route_shared', { route_id: savedRouteId, visibility, hide_ends: hideEnds });
    return { ok: true, url };
  }, [savedRouteId, sharing.hideEnds]);

  return {
    isSaving,
    isLoading,
    lastError,
    savedRouteId,
    save,
    loadRoute,
    listSavedRoutes,
    deleteRoute,
    exportRoute,
    importGpx,
    importRouteFile,
    isPushingToDevice,
    checkGarminConnection,
    pushToGarmin,
    checkWahooConnection,
    pushToWahoo,
    shareRoute,
    sharing,
  };
}
