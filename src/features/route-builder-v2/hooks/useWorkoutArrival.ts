/**
 * useWorkoutArrival — Owns calendar-arrival session state, workout picking
 * and resolution (library / prescribed / inferred), form seeding, and past-ride
 * fitting for RouteBuilder2.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { getAnyWorkoutById } from '../../../data/workoutLookup';
import { inferWorkoutForType } from '../../../data/workoutResolution';
import { usePlannedEntryShape } from '../../../hooks/usePlannedEntryShape';
import { useUpcomingPlannedWorkouts } from '../../../hooks/useUpcomingPlannedWorkouts';
import {
  clearArrivalSession,
  initArrivalSession,
  saveArrivalSession,
  type ArrivalStatus,
} from '../arrival/arrivalSession';
import { rankPastRidesByFit } from '../arrival/rankPastRides';
import { categoryToGoal, workoutTypeToGoal } from '../overlay/intervalOverlay';
import { isCyclingActivity, isRunningActivity } from '../../../utils/sportType';
import { trackRb2 } from '../telemetry/trackRb2';
import type { WorkoutDefinition } from '../../../types/training';
import type { GenerateFormSeed } from '../components/useGenerateForm';
import type { PastRideOption } from '../components';

export interface UseWorkoutArrivalParams {
  searchParams: URLSearchParams;
  userId: string | null;
  routeIdFromUrl: string | undefined;
  isImperial: boolean;
  isRun: boolean;
  navigate: (to: string, opts?: { replace?: boolean }) => void;
}

export function useWorkoutArrival({
  searchParams,
  userId,
  routeIdFromUrl,
  isImperial,
  isRun,
  navigate,
}: UseWorkoutArrivalParams) {
  const [arrivalInit] = useState(() => initArrivalSession(searchParams));
  const arrivalCtx = arrivalInit.context;
  const [arrivalStatus, setArrivalStatus] = useState<ArrivalStatus>(arrivalInit.status);

  const [pickedWorkoutId, setPickedWorkoutId] = useState<string | null>(
    () => searchParams.get('workoutId') ?? arrivalCtx?.workoutId ?? null,
  );
  const [pickedWorkoutDef, setPickedWorkoutDef] = useState<WorkoutDefinition | null>(null);
  const [seedOverride, setSeedOverride] = useState<{
    durationMinutes?: number;
    distanceKm?: number | '';
  }>(() => {
    const d = Number(searchParams.get('duration'));
    const dist = Number(searchParams.get('distance'));
    return {
      durationMinutes:
        Number.isFinite(d) && d > 0 ? d : arrivalCtx?.durationMinutes ?? undefined,
      distanceKm:
        Number.isFinite(dist) && dist > 0 ? dist : arrivalCtx?.distanceKm ?? undefined,
    };
  });
  const [workoutDetached, setWorkoutDetached] = useState(false);

  const namedWorkout = useMemo(
    () => (workoutDetached ? null : pickedWorkoutDef ?? getAnyWorkoutById(pickedWorkoutId)),
    [workoutDetached, pickedWorkoutDef, pickedWorkoutId],
  );

  const riderPicked = !!pickedWorkoutId && pickedWorkoutId !== (arrivalCtx?.workoutId ?? null);
  const arrivalEntry = usePlannedEntryShape(
    userId,
    workoutDetached || riderPicked ? null : arrivalCtx?.entryId ?? null,
  );
  const usingArrivalEntry = !workoutDetached && !riderPicked && !!arrivalEntry && arrivalEntry.source !== null;

  const attachedWorkout = useMemo(() => {
    if (workoutDetached) return null;
    if (usingArrivalEntry) return arrivalEntry!.workout;
    if (namedWorkout) return namedWorkout;
    const planType = arrivalCtx?.goal ?? searchParams.get('goal');
    return inferWorkoutForType(planType, seedOverride.durationMinutes ?? null);
  }, [workoutDetached, usingArrivalEntry, arrivalEntry, namedWorkout, arrivalCtx, searchParams, seedOverride.durationMinutes]);

  const workoutIsInferred = !!attachedWorkout && (
    usingArrivalEntry
      ? arrivalEntry!.source !== 'prescribed' && arrivalEntry!.source !== 'library'
      : !namedWorkout
  );
  const hasWorkout = !!attachedWorkout;
  const upcomingPlanned = useUpcomingPlannedWorkouts(userId);

  const workoutName = workoutDetached
    ? null
    : namedWorkout?.name ?? arrivalCtx?.workoutName ?? attachedWorkout?.name ?? null;

  const [arrivalStartLocation, setArrivalStartLocation] = useState(arrivalInit.startLocation);
  const [seedNonce, setSeedNonce] = useState(0);
  const [arrivalChoseNew, setArrivalChoseNew] = useState(arrivalInit.pendingNew);
  const showArrivalCard = arrivalStatus === 'open' && !!arrivalCtx;

  const formSeed = useMemo<GenerateFormSeed | undefined>(() => {
    if (attachedWorkout) {
      return {
        goal: categoryToGoal(attachedWorkout.category),
        durationMinutes: seedOverride.durationMinutes ?? attachedWorkout.duration,
        distanceKm: seedOverride.distanceKm ?? '',
        startLocation: arrivalStartLocation || undefined,
      };
    }
    if (arrivalCtx) {
      return {
        goal: workoutTypeToGoal(arrivalCtx.goal),
        durationMinutes: seedOverride.durationMinutes,
        distanceKm: seedOverride.distanceKm ?? '',
        startLocation: arrivalStartLocation || undefined,
      };
    }
    return undefined;
  }, [attachedWorkout, seedOverride, arrivalCtx, arrivalStartLocation]);

  const minimizeArrival = useCallback(() => {
    setArrivalStatus('minimized');
    if (arrivalCtx) saveArrivalSession(arrivalCtx, 'minimized', { startLocation: arrivalStartLocation });
  }, [arrivalCtx, arrivalStartLocation]);

  const reopenArrival = useCallback(() => {
    setArrivalStatus('open');
    if (arrivalCtx) saveArrivalSession(arrivalCtx, 'open', { startLocation: arrivalStartLocation });
    trackRb2('workout_arrival_reopened', {});
  }, [arrivalCtx, arrivalStartLocation]);

  const endArrival = useCallback(() => {
    setArrivalStatus('done');
    clearArrivalSession();
  }, []);

  const [pastRides, setPastRides] = useState<PastRideOption[]>([]);
  const [pastRidesLoading, setPastRidesLoading] = useState(false);
  const pastRidesLoadedRef = useRef(false);

  const loadPastRides = useCallback(async () => {
    if (!userId || pastRidesLoadedRef.current) return;
    pastRidesLoadedRef.current = true;
    setPastRidesLoading(true);
    const { data, error } = await supabase
      .from('activities')
      .select('id, name, start_date, distance, moving_time, type, sport_type')
      .eq('user_id', userId)
      .not('map_summary_polyline', 'is', null)
      .order('start_date', { ascending: false })
      .limit(50);
    if (error) console.error('[rb2] past rides load failed', error);
    const sameSport = isRun ? isRunningActivity : isCyclingActivity;
    const rides = (data ?? [])
      // Same sport only: a ride is never repeated as a run, or a run as a ride.
      .filter((a) => sameSport(a as { type?: string | null; sport_type?: string | null }))
      .map((a) => ({
        id: a.id as string,
        name: (a.name as string | null) ?? null,
        startDate: (a.start_date as string | null) ?? null,
        distanceKm: a.distance ? (a.distance as number) / 1000 : null,
        movingTimeMinutes: a.moving_time ? (a.moving_time as number) / 60 : null,
      }));
    setPastRides(
      rankPastRidesByFit(rides, {
        durationMinutes: seedOverride.durationMinutes ?? attachedWorkout?.duration ?? null,
        distanceKm: typeof seedOverride.distanceKm === 'number' ? seedOverride.distanceKm : null,
      }),
    );
    setPastRidesLoading(false);
  }, [userId, seedOverride, attachedWorkout, isRun]);

  useEffect(() => {
    pastRidesLoadedRef.current = false;
    setPastRides([]);
  }, [isRun]);

  const handleArrivalNew = useCallback(
    (startLocation: string, onExpandForm: () => void) => {
      trackRb2('workout_arrival_choice', {
        choice: 'new',
        has_start_preference: !!startLocation,
      });
      if (routeIdFromUrl && arrivalCtx) {
        saveArrivalSession(arrivalCtx, 'minimized', { startLocation, pendingNew: true });
        navigate('/ride/new');
        return;
      }
      setArrivalStartLocation(startLocation);
      setSeedNonce((n) => n + 1);
      setArrivalChoseNew(true);
      setArrivalStatus('minimized');
      if (arrivalCtx) saveArrivalSession(arrivalCtx, 'minimized', { startLocation });
      onExpandForm();
    },
    [routeIdFromUrl, arrivalCtx, navigate],
  );

  const handleArrivalDismiss = useCallback(() => {
    endArrival();
    trackRb2('workout_arrival_choice', { choice: 'dismissed' });
  }, [endArrival]);

  const selectWorkout = useCallback(
    (
      workout: WorkoutDefinition,
      planned?: { targetDurationMinutes: number | null; targetDistanceKm: number | null },
    ) => {
      setPickedWorkoutId(workout.id);
      setPickedWorkoutDef(workout);
      setWorkoutDetached(false);
      setSeedOverride({
        durationMinutes: planned?.targetDurationMinutes ?? undefined,
        distanceKm: planned?.targetDistanceKm ?? undefined,
      });
      trackRb2('workout_attached', { workout_id: workout.id, source: planned ? 'planned' : 'library' });
    },
    [],
  );

  const clearWorkout = useCallback(() => {
    setPickedWorkoutId(null);
    setPickedWorkoutDef(null);
    setSeedOverride({});
    setWorkoutDetached(true);
  }, []);

  const arrivalDetailLabel = useMemo(() => {
    const parts: string[] = [];
    const minutes = seedOverride.durationMinutes ?? attachedWorkout?.duration;
    if (minutes) parts.push(`${minutes} min`);
    const km = typeof seedOverride.distanceKm === 'number' ? seedOverride.distanceKm : null;
    if (km) {
      parts.push(isImperial ? `~${Math.round(km * 0.621371)} mi` : `~${Math.round(km)} km`);
    }
    return parts.length ? parts.join(' · ') : null;
  }, [seedOverride, attachedWorkout, isImperial]);

  return {
    arrivalInit,
    arrivalCtx,
    arrivalStatus,
    pickedWorkoutId,
    attachedWorkout,
    workoutIsInferred,
    hasWorkout,
    upcomingPlanned,
    workoutName,
    seedNonce,
    arrivalChoseNew,
    showArrivalCard,
    formSeed,
    pastRides,
    pastRidesLoading,
    loadPastRides,
    minimizeArrival,
    reopenArrival,
    endArrival,
    handleArrivalNew,
    handleArrivalDismiss,
    selectWorkout,
    clearWorkout,
    arrivalDetailLabel,
  };
}
