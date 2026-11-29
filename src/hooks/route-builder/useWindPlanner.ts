/**
 * useWindPlanner — "when to start, and which way round" for the route on the
 * map (Phase 3 item 3). On demand only: `find()` reads the cached 5-day
 * forecast list (forecastList.ts) for the start, plus the far point on long
 * routes, and runs windPlanner.bestWindows. Route, ETA and planned-start
 * changes re-score without another request; moving the start to a new
 * forecast cell resets it.
 *
 * `apply(option)` sets the planned start and, when the option rides the
 * loop the other way, reverses the route (one undo step).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Coordinate } from '../../types/geo';
import { useRouteBuilderStore } from '../../stores/routeBuilderStore';
import { fetchForecastList, toPointForecast } from '../../utils/forecastList';
import {
  WIND_PLANNER,
  bestWindows,
  isWorthSuggesting,
  windAdvice,
  type PointForecast,
  type WindOption,
  type WindPlan,
} from '../../utils/windPlanner';
import { haversineMeters } from '../../utils/distanceUnits';
import { trackRb2 } from '../../features/route-builder-v2/telemetry/trackRb2';

export type WindPlannerStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'too_far';

export interface UseWindPlannerReturn {
  status: WindPlannerStatus;
  plan: WindPlan | null;
  advice: string | null;
  /** The best option differs enough from the current plan to suggest. */
  worthSuggesting: boolean;
  isLoop: boolean;
  find: () => Promise<void>;
  apply: (option: WindOption) => Promise<void>;
}

/** Start and finish within this are a loop (GPX loops rarely close exactly). */
export const LOOP_CLOSE_M = 200;
/**
 * Ride time when neither the rider's ETA nor the router's estimate is known
 * (an imported GPX before its elevation loads): distance at this speed.
 */
export const FALLBACK_SPEED_KMH = 20;

function cellOf(c: Coordinate | undefined): string {
  return c ? `${c[1].toFixed(2)},${c[0].toFixed(2)}` : '';
}

function farthestPoint(coords: ReadonlyArray<Coordinate>): Coordinate {
  const s = coords[0];
  let best = coords[0];
  let bestD = -1;
  for (const c of coords) {
    const d = haversineMeters(s[1], s[0], c[1], c[0]);
    if (d > bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

export function useWindPlanner(
  geometry: { coordinates: Coordinate[] } | null,
  rideSeconds: number | null,
  onReverse: () => Promise<unknown>,
): UseWindPlannerReturn {
  const coords = geometry?.coordinates ?? null;
  const rideStartAt = useRouteBuilderStore((s) => (s.rideStartAt as string | null) ?? null);
  const setRideStartAt = useRouteBuilderStore((s) => s.setRideStartAt as (iso: string | null) => void);
  const [forecasts, setForecasts] = useState<{ cell: string; list: PointForecast[] } | null>(null);
  const [status, setStatus] = useState<Exclude<WindPlannerStatus, 'ready' | 'too_far'>>('idle');
  const seqRef = useRef(0);
  const coordsRef = useRef(coords);
  coordsRef.current = coords;

  const startCell = cellOf(coords?.[0]);
  const total_km = useMemo(() => {
    if (!coords || coords.length < 2) return 0;
    let m = 0;
    for (let i = 1; i < coords.length; i++) m += haversineMeters(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    return m / 1000;
  }, [coords]);
  const isLoop = useMemo(() => {
    if (!coords || coords.length < 3) return false;
    const a = coords[0];
    const b = coords[coords.length - 1];
    return haversineMeters(a[1], a[0], b[1], b[0]) <= LOOP_CLOSE_M && total_km > 1;
  }, [coords, total_km]);

  const find = useCallback(async () => {
    const c = coordsRef.current;
    if (!c || c.length < 2) return;
    const seq = ++seqRef.current;
    setStatus('loading');
    const points: Coordinate[] = [c[0]];
    if (total_km > WIND_PLANNER.farPointMinKm) points.push(farthestPoint(c));
    const lists = await Promise.all(points.map((p) => fetchForecastList(p[1], p[0])));
    if (seq !== seqRef.current) return;
    if (!lists[0]) {
      setForecasts(null);
      setStatus('unavailable');
      return;
    }
    const list = points
      .map((p, i) => (lists[i] ? toPointForecast([p[0], p[1]], lists[i]!) : null))
      .filter((x): x is PointForecast => !!x);
    setForecasts({ cell: cellOf(c[0]), list });
    setStatus('idle');
  }, [total_km]);

  const ride_s = rideSeconds && rideSeconds > 0 ? rideSeconds : total_km > 0 ? (total_km / FALLBACK_SPEED_KMH) * 3600 : 0;
  const plan = useMemo(() => {
    if (!forecasts || forecasts.cell !== startCell || !coords || !(ride_s > 0)) return null;
    const now = Date.now();
    const planned = rideStartAt ? Date.parse(rideStartAt) : NaN;
    return bestWindows(coords, ride_s, forecasts.list, {
      isLoop,
      now_ms: now,
      current_ms: Number.isFinite(planned) && planned > now ? planned : now,
    });
  }, [forecasts, startCell, coords, ride_s, rideStartAt, isLoop]);

  // One event per search (a plan appearing), not per re-score.
  const hadPlan = useRef(false);
  useEffect(() => {
    if (plan && !hadPlan.current) {
      trackRb2('wind_plan_found', {
        gain_kmh: plan.gain_kmh != null ? Math.round(plan.gain_kmh * 10) / 10 : null,
        reverse: plan.best.direction === 'reversed',
      });
    }
    hadPlan.current = !!plan;
  }, [plan]);

  const plannedInFuture = !!rideStartAt && Date.parse(rideStartAt) > Date.now();
  const advice = useMemo(() => windAdvice(plan, plannedInFuture), [plan, plannedInFuture]);

  let outStatus: WindPlannerStatus = status;
  if (forecasts && forecasts.cell === startCell && status === 'idle') outStatus = plan ? 'ready' : 'too_far';

  const apply = useCallback(
    async (option: WindOption) => {
      setRideStartAt(new Date(option.start_ms).toISOString());
      if (option.direction === 'reversed') await onReverse();
      trackRb2('wind_plan_applied', { what: option.direction === 'reversed' ? 'start_and_reverse' : 'start' });
    },
    [setRideStartAt, onReverse],
  );

  return {
    status: outStatus,
    plan,
    advice,
    worthSuggesting: isWorthSuggesting(plan),
    isLoop,
    find,
    apply,
  };
}

export default useWindPlanner;
