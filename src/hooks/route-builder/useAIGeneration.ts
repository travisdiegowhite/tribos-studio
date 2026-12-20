/**
 * useAIGeneration — Route Builder 2.0 AI generation hook.
 *
 * Thin wrapper around v1's `generateAIRoutes` (`src/utils/aiRouteGenerator.js`).
 * S2 rewire: replaces the previous executor-adapter call path with a
 * direct v1 service call. Elevation enrichment runs after generation
 * so Stadia/Mapbox-sourced routes don't surface 0m of climbing.
 *
 * Hard limits (Phase 3 item 4): every route the generator returns is
 * measured against the rider's limits (routeLimits.ts, via the gate in
 * routeLimitGate.ts) before it is offered. Routes that meet them become
 * suggestions. When none do, the closest is built and shown anyway,
 * labelled as not meeting the limits, and `limitMiss` (with `shown: true`)
 * asks the rider what to do about it: fit it to their comfort level with a
 * non-AI comfort loop (`tryComfortLoop`, the landing's ladder), change the
 * limits, or keep it (`dismissLimitMiss`). Riders kept overriding a comfort
 * miss by hand to see any route at all (2026-12). Only a stand-in route
 * (tier-3 or mock) is still held back, behind `showClosest`.
 */

import { useCallback, useRef, useState } from 'react';
import { useRouteBuilderStore } from '../../stores/routeBuilderStore';
import { generateAIRoutes } from '../../utils/aiRouteGenerator.js';
import { supabase } from '../../lib/supabase';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';
import { enrichRouteElevation } from './elevationEnrichment';
import { snapshotFromGeneratedRoute } from './routeSnapshot';
import { loadSpeedProfile } from './useSpeedProfile';
import { loadRunThresholdPace } from './useRunPace';
import { isRunProfile } from '../../utils/runProfiles.js';
import { flatSpeedKmh } from '../../utils/routeTargets.js';
import { limitsFromForm, missSummary, type LimitResult, type RouteLimits } from '../../utils/routeLimits';
import { gateCandidates, MAX_GATED, type GateDeps } from '../../utils/routeLimitGate';
import { planLandingRoute } from '../../features/routing-landing/landingEngine';
import { geometryKey } from '../../utils/wayTags';
import type { ComfortLevel } from '../../utils/comfortLevels';
import type { TaggedWay } from '../../utils/wayTags';
import type {
  GenerationFormInput,
  ResolvedRouteShape,
  RouteShape,
  RouteSnapshot,
  TargetAccuracy,
} from './types';

export type { GenerationFormInput };

interface Rb1RouteResult {
  name?: string;
  distance?: number; // km
  elevationGain?: number; // m
  elevationLoss?: number; // m
  coordinates?: Array<[number, number]>;
  description?: string;
  cues?: unknown[] | null;
  /** Concrete shape the generator actually built (loop / out_back / …). */
  routeType?: string | null;
  /** How close it landed to the requested time or distance. */
  targetAccuracy?: TargetAccuracy | null;
  taggedWays?: TaggedWay[] | null;
  /** Set by the heuristic fallback (routeGenerationFallback.ts). */
  isFallback?: boolean;
  fallbackTier?: number;
  source?: string;
}

/**
 * A route the generator made up rather than routed: the tier-3 straight-line
 * out-and-back and the mock routes. Tier 1 and 2 fallbacks are real routed
 * loops and are checked like any other route.
 */
export function isStandInRoute(route: Rb1RouteResult): boolean {
  if (route.isFallback && route.fallbackTier === 3) return true;
  return /mock/i.test(route.source ?? '');
}

/** The applied AI route's check, tied to its geometry so a hand edit hides it. */
export interface AiLimitCheck {
  result: LimitResult;
  geomKey: string;
  /** True for "Show closest anyway": the route doesn't meet the limits. */
  offLimits: boolean;
}

export interface LimitMiss {
  closest: RouteSnapshot;
  summary: string;
  /** A non-AI comfort loop can be tried (loop asks, rides, start known). */
  comfortLoopEligible: boolean;
  /**
   * The closest route is on the map already (built and shown, then asked
   * about). False only for a stand-in route, which waits for `showClosest`.
   */
  shown: boolean;
  /** The level the comfort check ran at; null for runs or no comfort limit. */
  comfortLevel: ComfortLevel | null;
}

/** What `tryComfortLoop` found, for callers that report it (the chat). */
export type ComfortLoopOutcome =
  | { ok: true; snapshot: RouteSnapshot }
  | { ok: false };

/** True when the check missed the rider's comfort level (or couldn't check it). */
export function missedComfort(result: LimitResult | null | undefined): boolean {
  return !!result?.checks.some((c) => c.kind === 'comfort' && !c.ok);
}

/** A tier-3 or mock stand-in route: never shown without the rider asking. */
function isStandInResult(result: LimitResult): boolean {
  return result.checks.some((c) => c.kind === 'source' && !c.ok);
}

export interface ComfortLoopRequest {
  start: [number, number];
  targetDistance_km: number;
  level: ComfortLevel;
  surface: 'road' | 'gravel';
  limits: RouteLimits;
  durationMinutes: number;
  kmh: number;
}

/**
 * The shape string handed to the generator. Shapes now share one vocabulary
 * with the generator and the database, so this only fills in the default.
 * `round_trip` is passed through — the generator resolves it to a concrete
 * shape and reports back which one it built.
 */
function mapShape(shape: RouteShape | undefined): RouteShape {
  return shape ?? 'round_trip';
}

/**
 * Concrete shape of a generated route, for persistence and for the chat
 * coach's loop-vs-point-to-point edit strategy. A round trip resolves to
 * whatever the generator actually built; `routes.route_type` has no
 * `round_trip` value and would reject one.
 */
function resolveShape(
  requested: RouteShape | undefined,
  built: string | null | undefined,
): ResolvedRouteShape {
  if (built === 'loop' || built === 'out_back' || built === 'point_to_point') return built;
  if (requested === 'loop' || requested === 'out_back' || requested === 'point_to_point') {
    return requested;
  }
  return 'loop';
}

function deriveTimeMinutes(input: GenerationFormInput, thresholdPaceSec: number | null = null): number {
  if (typeof input.duration_minutes === 'number' && input.duration_minutes > 0) {
    return input.duration_minutes;
  }
  if (typeof input.distance_km === 'number' && input.distance_km > 0) {
    // Via the shared speed model rather than a local constant — this used to
    // assume a flat 28 km/h, a fourth number in a codebase that already had
    // too many.
    // A run profile uses run pace (from threshold pace when known).
    const kmh = flatSpeedKmh({
      goal: input.goal,
      routeProfile: input.route_profile ?? 'road',
      thresholdPaceSec,
    });
    return Math.round((input.distance_km / kmh) * 60);
  }
  return 60;
}

async function getCurrentUserId(): Promise<string | undefined> {
  try {
    const { data } = await supabase.auth.getUser();
    return data?.user?.id ?? undefined;
  } catch {
    return undefined;
  }
}

function toRouteSnapshot(
  route: Rb1RouteResult,
  durationMinutes: number,
  requestedShape: RouteShape | undefined,
): RouteSnapshot | null {
  if (!route?.coordinates || route.coordinates.length < 2) return null;
  // Snapshot construction (geometry + resampled control points so generated
  // loops stay drag-editable) is shared with the chat candidate builder.
  return snapshotFromGeneratedRoute({
    coordinates: route.coordinates,
    distance_km: route.distance ?? 0,
    elevation_gain_m: route.elevationGain ?? 0,
    elevation_loss_m: route.elevationLoss ?? 0,
    duration_s: durationMinutes * 60,
    cues: route.cues ?? null,
    shape: resolveShape(requestedShape, route.routeType),
  });
}

export interface UseAIGenerationReturn {
  isGenerating: boolean;
  lastError: string | null;
  /**
   * True when the last generation was rejected by the server-side guest
   * daily cap (tokenless request over its allowance). The UI surfaces the
   * signup prompt for this instead of a plain error message.
   */
  guestCapHit: boolean;
  suggestions: RouteSnapshot[];
  generate: (input: GenerationFormInput, count?: 1 | 3) => Promise<void>;
  selectSuggestion: (index: number) => RouteSnapshot | null;
  clearSuggestions: () => void;
  /** Set when no route met the rider's limits. */
  limitMiss: LimitMiss | null;
  /** Apply the closest route anyway, labelled as not meeting the limits. */
  showClosest: () => void;
  /** Try a non-AI comfort loop (no Claude call) for the same ask. */
  tryComfortLoop: () => Promise<ComfortLoopOutcome>;
  comfortLoopStatus: 'idle' | 'running' | 'none';
  /**
   * The chat path's way into the same miss state. `shown`: the chat has put
   * the closest route on the map (default true).
   */
  reportLimitMiss: (
    closest: RouteSnapshot,
    loop: ComfortLoopRequest | null,
    opts?: { shown?: boolean; comfortLevel?: ComfortLevel | null },
  ) => void;
  /** "Keep this route": the rider is fine with the shown route as it is. */
  dismissLimitMiss: () => void;
}

export interface UseAIGenerationOptions {
  /** Rider's units, for the limit check wording. */
  imperial?: boolean;
  /** Test seam / rider corrections for the gate. */
  gateDeps?: GateDeps;
}

export function useAIGeneration(options: UseAIGenerationOptions = {}): UseAIGenerationReturn {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [limitMiss, setLimitMiss] = useState<LimitMiss | null>(null);
  const [comfortLoopStatus, setComfortLoopStatus] = useState<'idle' | 'running' | 'none'>('idle');
  const loopRequestRef = useRef<ComfortLoopRequest | null>(null);
  const setAiLimitCheck = useRouteBuilderStore((s) => s.setAiLimitCheck) as (c: AiLimitCheck | null) => void;
  const [isGenerating, setIsGenerating] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [guestCapHit, setGuestCapHit] = useState(false);

  const aiSuggestions = useRouteBuilderStore((s) => s.aiSuggestions);
  const setAiSuggestions = useRouteBuilderStore((s) => s.setAiSuggestions);
  const setRouteGeometry = useRouteBuilderStore((s) => s.setRouteGeometry);
  const setRouteStats = useRouteBuilderStore((s) => s.setRouteStats);
  const setWaypoints = useRouteBuilderStore((s) => s.setWaypoints);
  const setRouteCues = useRouteBuilderStore((s) => s.setRouteCues);
  const setBuilderMode = useRouteBuilderStore((s) => s.setBuilderMode);
  const setRouteType = useRouteBuilderStore((s) => s.setRouteType);
  const setRouteOrigin = useRouteBuilderStore((s) => s.setRouteOrigin);

  const suggestions = (Array.isArray(aiSuggestions) ? aiSuggestions : []) as RouteSnapshot[];

  const generate = useCallback(
    async (input: GenerationFormInput, count: 1 | 3 = 1): Promise<void> => {
      if (!input.start_coord) {
        setLastError('start_coord is required for generation.');
        return;
      }
      setIsGenerating(true);
      setLastError(null);
      setGuestCapHit(false);
      setLimitMiss(null);
      setComfortLoopStatus('idle');
      loopRequestRef.current = null;
      const startedAt = Date.now();
      trackRb2('generation_started', { count });

      const isRun = isRunProfile(input.route_profile);
      const [userId, speedProfile, runThresholdPaceSec] = await Promise.all([
        getCurrentUserId(),
        // Built from rides: a run never reads it.
        isRun ? Promise.resolve(null) : loadSpeedProfile(),
        isRun ? loadRunThresholdPace() : Promise.resolve(null),
      ]);
      const durationMinutes = deriveTimeMinutes(input, runThresholdPaceSec);
      const params = {
        startLocation: input.start_coord,
        timeAvailable: durationMinutes,
        trainingGoal: input.goal && input.goal.length > 0 ? input.goal : 'endurance',
        routeType: mapShape(input.route_shape),
        userId,
        // The rider's measured pace, so the time→distance target is built from
        // how fast they actually ride rather than a table of guesses. This was
        // hardcoded to null, which left the learned-speed branch of
        // calculateTargetDistance dead for every RB2 rider.
        speedProfile,
        // Run routes only: the athlete's threshold pace (s/km) for run speed.
        runThresholdPaceSec,
        speedModifier: 1.0,
        // Explicit rider targets — previously collected by the form but
        // dropped here, which made "40 km / 600 m" advisory at best.
        targetDistanceKm:
          typeof input.distance_km === 'number' && input.distance_km > 0
            ? input.distance_km
            : undefined,
        elevationGainTargetM:
          typeof input.elevation_gain_m === 'number' && input.elevation_gain_m > 0
            ? input.elevation_gain_m
            : undefined,
        // The form's surface selection — also previously dropped, which left
        // the routing profile to be inferred from saved preferences.
        routeProfile: input.route_profile,
        // Which number is the actual promise. In time mode the generator runs
        // a corrective pass against the estimated ride time, not just the
        // distance the time was converted into.
        targetMode: input.target_mode ?? 'time',
        targetDurationMinutes: durationMinutes,
        // The rider's "Road comfort" choice, in the shape stadiaMapsRouter and
        // the candidate ranker read. Previously RB2 sent no preferences at
        // all, so traffic tolerance always fell back to a stored default.
        preferences: input.traffic_tolerance
          ? {
              trafficTolerance: input.traffic_tolerance,
              comfortLevel: input.comfort_level ?? null,
              avoid: input.avoid ?? null,
              routingPreferences: {
                trafficTolerance: input.traffic_tolerance,
                comfortLevel: input.comfort_level ?? null,
                avoid: input.avoid ?? null,
              },
            }
          : undefined,
      };

      try {
        const rb1Routes = (await generateAIRoutes(params, null)) as Rb1RouteResult[];
        const built = (rb1Routes ?? [])
          .slice(0, MAX_GATED)
          .map((r) => ({ route: r, snapshot: toRouteSnapshot(r, durationMinutes, input.route_shape) }))
          .filter((x): x is { route: Rb1RouteResult; snapshot: RouteSnapshot } => x.snapshot !== null);
        const snapshots = built.map((x) => x.snapshot);

        if (snapshots.length === 0) {
          const message = 'No routes generated — try a different start point or duration.';
          setLastError(message);
          trackRb2('generation_failed', {
            count,
            failure_kind: 'no_routes',
            duration_ms: Date.now() - startedAt,
          });
          return;
        }

        // Every route is measured against the rider's limits; only the ones
        // that meet them are offered (Phase 3 item 4).
        const enriched = await Promise.all(snapshots.map((s) => enrichRouteElevation(s)));
        const kmh = flatSpeedKmh({ goal: input.goal, routeProfile: input.route_profile ?? 'road', thresholdPaceSec: runThresholdPaceSec });
        const limits = limitsFromForm(input, isRun ? null : input.comfort_level ?? null);
        const gated = await gateCandidates(
          enriched.map((snap, i) => {
            const route = built[i].route;
            return {
              coordinates: snap.geometry,
              distance_km: snap.stats.distance_km,
              elevation_gain_m: snap.stats.elevation_gain_m,
              duration_min: route.targetAccuracy?.achievedMinutes ?? (kmh > 0 ? (snap.stats.distance_km / kmh) * 60 : null),
              taggedWays: route.taggedWays ?? null,
              isFallback: isStandInRoute(route),
              source: snap,
            };
          }),
          limits,
          { units: { imperial: !!optionsRef.current.imperial }, ...optionsRef.current.gateDeps },
        );
        const withLimits = gated.map((g) => ({ ...g.candidate.source, limits: g.limits }));
        const passing = withLimits.filter((s) => s.limits.passes);
        trackRb2('ai_limits_checked', {
          path: 'form',
          candidates: gated.length,
          passed: passing.length,
          misses: gated.flatMap((g) => g.limits.checks.filter((c) => !c.ok).map((c) => c.kind)).join(','),
        });
        const loopAsk = !input.route_shape || input.route_shape === 'loop' || input.route_shape === 'round_trip';
        const targetKm = limits.distance_km ?? (kmh > 0 ? (durationMinutes / 60) * kmh : null);
        if (!isRun && loopAsk && targetKm && input.comfort_level) {
          loopRequestRef.current = {
            start: [input.start_coord[0], input.start_coord[1]],
            targetDistance_km: targetKm,
            level: input.comfort_level,
            surface: input.route_profile === 'gravel' || input.route_profile === 'mtb' ? 'gravel' : 'road',
            limits,
            durationMinutes,
            kmh,
          };
        }
        if (passing.length === 0) {
          // Build and show the closest, then ask: the card offers to fit it
          // to the rider's comfort level. A stand-in route stays hidden.
          const closest = withLimits[0];
          const shown = !isStandInResult(closest.limits);
          setAiSuggestions(shown ? [closest] : []);
          setLimitMiss({
            closest,
            summary: missSummary(closest.limits),
            comfortLoopEligible: !!loopRequestRef.current,
            shown,
            comfortLevel: limits.comfortLevel,
          });
          trackRb2('ai_limits_none_met', { path: 'form', candidates: gated.length, shown });
        }
        const keep = count === 3 ? passing.slice(0, 3) : passing;
        if (keep.length > 0) setAiSuggestions(keep);
        const enrichedFirst = keep[0] ?? null;
        // Keep the store profile in sync with what generation actually used —
        // the summary chip reads it, and manual edit re-snaps route with it.
        if (input.route_profile) {
          useRouteBuilderStore.getState().setRouteProfile(
            input.route_profile === 'mtb' ? 'mountain' : input.route_profile,
          );
        }
        // …and the shape. RB2 never wrote this, so every saved route recorded
        // the store's stale default and the chat coach's loop-vs-point-to-point
        // edit strategy read the wrong value. A `round_trip` request resolves
        // to whatever was actually built.
        useRouteBuilderStore
          .getState()
          .setRouteType(resolveShape(input.route_shape, rb1Routes?.[0]?.routeType));
        // …and the goal. Same gap: RouteBuilder2 feeds the store's goal to
        // personalizedETA, so without this a tempo route was priced at the
        // endurance pace on screen while generation had targeted tempo —
        // reopening, at ~10%, the very disagreement the shared speed model
        // exists to close.
        if (params.trainingGoal) {
          useRouteBuilderStore.getState().setTrainingGoal(params.trainingGoal);
        }
        // Remember what was asked for, so the stats card can keep comparing
        // against it while the rider hand-edits the route.
        useRouteBuilderStore.getState().setRouteTarget({
          mode: params.targetMode,
          durationMinutes: params.targetDurationMinutes,
          distanceKm: params.targetDistanceKm ?? null,
        });
        const accuracy = rb1Routes?.[0]?.targetAccuracy ?? null;
        trackRb2('generation_completed', {
          count,
          sport: isRun ? 'running' : 'cycling',
          duration_ms: Date.now() - startedAt,
          provider_used: 'rb1-generator',
          successes: keep.length,
          met_limits: !!enrichedFirst,
          failures: 0,
          is_guest: !userId,
          // How close the route landed to what was asked for. The builder
          // keeps its best attempt whether or not it converged, so without
          // this the miss rate is invisible in the field.
          target_mode: accuracy?.mode ?? params.targetMode,
          target_error: accuracy?.error ?? null,
          target_within_tolerance: accuracy?.withinTolerance ?? null,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if ((e as { reason?: string })?.reason === 'guest_generation_cap') {
          // Server-side guest cap — the signup modal is the surface, not
          // the error banner.
          setGuestCapHit(true);
          trackRb2('guest_generation_cap_hit', {
            count,
            duration_ms: Date.now() - startedAt,
          });
          return;
        }
        setLastError(message);
        trackRb2('generation_failed', {
          count,
          failure_kind: 'thrown',
          error_message: message.slice(0, 200),
          duration_ms: Date.now() - startedAt,
        });
      } finally {
        setIsGenerating(false);
      }
    },
    [setAiSuggestions],
  );

  const selectSuggestion = useCallback(
    (index: number): RouteSnapshot | null => {
      const chosen = suggestions[index];
      if (!chosen) return null;
      setRouteGeometry({ type: 'LineString', coordinates: chosen.geometry });
      setRouteStats({
        distance_km: chosen.stats.distance_km,
        elevation_gain_m: chosen.stats.elevation_gain_m,
        duration_s: chosen.stats.duration_s,
      });
      setWaypoints(
        chosen.waypoints.map((wp, i) => ({
          id: `wp-${i}`,
          position: wp.coordinate,
          type: i === 0 ? 'start' : i === chosen.waypoints.length - 1 ? 'end' : 'waypoint',
          name: '',
        })),
      );
      setRouteCues(chosen.cues ?? null);
      if (chosen.shape) setRouteType(chosen.shape);
      // Saved as routes.generated_by = 'ai' so the library can tell; a
      // non-AI comfort loop is not.
      setRouteOrigin(chosen.nonAi ? null : 'ai');
      setBuilderMode('editing');
      setAiLimitCheck(
        chosen.limits
          ? { result: chosen.limits, geomKey: geometryKey(chosen.geometry), offLimits: !chosen.limits.passes }
          : null,
      );
      return chosen;
    },
    [suggestions, setRouteGeometry, setRouteStats, setWaypoints, setRouteCues, setRouteType, setRouteOrigin, setBuilderMode, setAiLimitCheck],
  );

  const showClosest = useCallback(() => {
    const miss = limitMiss;
    if (!miss) return;
    // As the only suggestion, so the auto-apply and the switcher see it.
    setAiSuggestions([miss.closest]);
    setLimitMiss(null);
    trackRb2('ai_limits_show_closest', {});
  }, [limitMiss, setAiSuggestions]);

  const tryComfortLoop = useCallback(async (): Promise<ComfortLoopOutcome> => {
    const req = loopRequestRef.current;
    if (!req) return { ok: false };
    setComfortLoopStatus('running');
    try {
      const plan = await planLandingRoute({
        start: req.start,
        distanceMi: req.targetDistance_km / 1.609344,
        surface: req.surface,
        comfortLevel: req.level,
      });
      const options_ = [plan.route, ...plan.alternatives].filter(
        (c): c is NonNullable<typeof c> => !!c && c.level === req.level,
      );
      const snaps = await Promise.all(
        options_.map(async (c) => {
          const snap = snapshotFromGeneratedRoute({
            coordinates: c.coordinates.map(([lng, lat]) => [lng, lat] as [number, number]),
            distance_km: c.distance_m / 1000,
            elevation_gain_m: 0,
            elevation_loss_m: 0,
            duration_s: req.kmh > 0 ? (c.distance_m / 1000 / req.kmh) * 3600 : 0,
            cues: null,
            shape: 'loop',
          });
          return snap ? { c, snap: await enrichRouteElevation(snap) } : null;
        }),
      );
      const valid = snaps.filter((x): x is NonNullable<typeof x> => !!x);
      const gated = await gateCandidates(
        valid.map(({ c, snap }) => ({
          coordinates: snap.geometry,
          distance_km: snap.stats.distance_km,
          elevation_gain_m: snap.stats.elevation_gain_m,
          duration_min: snap.stats.duration_s / 60,
          knownComfort: c.validation,
          source: snap,
        })),
        req.limits,
        { units: { imperial: !!optionsRef.current.imperial }, ...optionsRef.current.gateDeps },
      );
      const best = gated.find((g) => g.limits.passes);
      trackRb2('ai_limits_comfort_loop', { outcome: best ? 'ok' : plan.outcome });
      if (!best) {
        setComfortLoopStatus('none');
        return { ok: false };
      }
      setLimitMiss(null);
      setComfortLoopStatus('idle');
      const snapshot: RouteSnapshot = { ...best.candidate.source, limits: best.limits, nonAi: true };
      setAiSuggestions([snapshot]);
      return { ok: true, snapshot };
    } catch {
      setComfortLoopStatus('none');
      trackRb2('ai_limits_comfort_loop', { outcome: 'error' });
      return { ok: false };
    }
  }, [setAiSuggestions]);

  const reportLimitMiss = useCallback(
    (
      closest: RouteSnapshot,
      loop: ComfortLoopRequest | null,
      opts: { shown?: boolean; comfortLevel?: ComfortLevel | null } = {},
    ) => {
      loopRequestRef.current = loop;
      setComfortLoopStatus('idle');
      setLimitMiss({
        closest,
        summary: closest.limits ? missSummary(closest.limits) : '',
        comfortLoopEligible: !!loop,
        shown: opts.shown ?? true,
        comfortLevel: opts.comfortLevel ?? loop?.level ?? null,
      });
    },
    [],
  );

  const dismissLimitMiss = useCallback(() => {
    setLimitMiss(null);
    setComfortLoopStatus('idle');
    trackRb2('ai_limits_kept', {});
  }, []);

  const clearSuggestions = useCallback(() => {
    setAiSuggestions([]);
    setLastError(null);
    setGuestCapHit(false);
    setLimitMiss(null);
    setComfortLoopStatus('idle');
  }, [setAiSuggestions]);

  return {
    isGenerating,
    lastError,
    guestCapHit,
    suggestions,
    generate,
    selectSuggestion,
    clearSuggestions,
    limitMiss,
    showClosest,
    tryComfortLoop,
    comfortLoopStatus,
    reportLimitMiss,
    dismissLimitMiss,
  };
}
