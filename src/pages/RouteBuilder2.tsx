/**
 * RouteBuilder2 — Phase 1 page composition (P1.3).
 *
 * Layout B: map-dominant. Form panel collapsible upper-left, layer
 * toggles below, persona dropdown top-right, waypoint list bottom-left,
 * chat floating bottom-right (desktop) or bottom-sheet (mobile).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Box, SegmentedControl, Text, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { BASEMAP_STYLES } from '../components/RouteBuilder';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import {
  useAIGeneration,
  useRouteEditing,
  useMapInteraction,
  useRoutePersistence,
  useRouteAnalysis,
  useRouteHistory,
  useRouteWeather,
  useDraftAutosave,
  useUserLocation,
  useSpeedProfile,
  useRunPace,
} from '../hooks/route-builder';
import { useRouteBuilderStore } from '../stores/routeBuilderStore';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useUserPreferences } from '../contexts/UserPreferencesContext.jsx';
import { useCoachCheckIn } from '../hooks/useCoachCheckIn';
import type { PersonaId } from '../types/checkIn';
import {
  Map,
  RB2DesktopLayout,
  ControlRail,
  ChatDock,
  GenerateBar,
  ElevationDock,
  FormPanel,
  StatsOverlay,
  ElevationPanel,
  GradientLegend,
  TrafficStressLegend,
  SurfaceSummaryBar,
  LayerToggles,
  WaypointListPanel,
  LocationSearch,
  WeatherPanel,
  WindLegend,
  FuelPanel,
  PersonaDropdown,
  personaDisplayName,
  ChatBody,
  EditReviewCard,
  MobileControlSheet,
  MobileEditBar,
  DesktopRouteSummary,
  MobileRoutePeek,
  MOBILE_BAR_VAR,
  MOBILE_PEEK_HEIGHT,
  MOBILE_PEEK_PROFILE_HEIGHT,
  MOBILE_TABS_HEIGHT,
  mobileBarBottom,
  peekHasProfile,
  EmptyState,
  FirstPointHint,
  UnitsToggle,
  RouteClearedToast,
  LoadingState,
  RouteBuildingOverlay,
  ErrorState,
  RouteActionsPanel,
  RaceDetailsCard,
  WorkoutArrivalCard,
  WorkoutArrivalPill,
  type PastRideOption,
  RB2,
  RB2_FONT,
  type LayerVisibilityState,
  type FormPanelHandle,
  type MobileSheetTab,
  type RailItem,
} from '../features/route-builder-v2/components';
import {
  useChatSession,
  submitChatMessage,
  isAffirmativeReply,
  buildComfortSnapshot,
  EXAMPLE_PHRASES,
  QUICK_EDIT_CHIPS,
  CHAT_HISTORY_WINDOW,
  clearCheckpoints,
  revertLastChatEdit,
  type ChatMessage,
  type ChatPhase,
  type FormPanelControl,
  type RouteCheckpoint,
  type RouteComfortSnapshot,
} from '../features/route-builder-v2/chat';
import { Stack as StackIcon, MapPin, FolderOpen, MagnifyingGlass, CloudSun, ForkKnife, Barbell, PencilSimpleLine, ChatCircleDots, Compass, Path, X, SlidersHorizontal, Signpost, CalendarDots, MapTrifold } from '@phosphor-icons/react';
import { CuesPanel } from '../features/route-builder-v2/components/CuesPanel';
import { GuestSaveModal } from '../features/route-builder-v2/components/GuestSaveModal';
import type { RouteCue as RouteCueType } from '../utils/routeCues';
import { supabase } from '../lib/supabase';
import { SurfaceLayer } from '../features/route-builder-v2/layers/SurfaceLayer';
import { TrafficStressLayer } from '../features/route-builder-v2/layers/TrafficStressLayer';
import { useRouteStress } from '../hooks/route-builder/useRouteStress';
import { useRouteSurface } from '../hooks/route-builder/useRouteSurface';
import { useHasRideHistory } from '../hooks/route-builder/useHasRideHistory';
import { useRouteComfort } from '../hooks/route-builder/useRouteComfort';
import { useRoadComfort } from '../hooks/route-builder/useRoadComfort';
import { ComfortStrip } from '../components/comfort/ComfortStrip';
import { ComfortLevelPicker } from '../features/route-builder-v2/components/ComfortLevelPicker';
import { AvoidToggles } from '../features/route-builder-v2/components/AvoidToggles';
import { QuickLoopPanel } from '../features/route-builder-v2/components/QuickLoopPanel';
import {
  makeOutAndBack,
  isLoop,
  type OutAndBackWaypoint,
  type OutAndBackStats,
} from '../features/route-builder-v2/edit/outAndBack';
import { sliceLineByDistance } from '../utils/lineSlice';
import { haversineMeters } from '../utils/distanceUnits';
import { consumeSignupFromRoute } from '../features/route-builder-v2/telemetry/signupFromRoute';
import { GradientLayer } from '../features/route-builder-v2/layers/GradientLayer';
import { POILayer } from '../features/route-builder-v2/layers/POILayer';
import {
  MapillaryLayer,
  MAPILLARY_IMAGE_LAYER_ID,
  type MapillarySelection,
} from '../features/route-builder-v2/layers/MapillaryLayer';
import { mapillaryEnabled } from '../utils/mapillary';
import { useRoadInspector, type InspectSource } from '../hooks/route-builder/useRoadInspector';
import { missedComfort, type AiLimitCheck } from '../hooks/route-builder/useAIGeneration';
import { LimitsMissCard, LimitsResultCard } from '../features/route-builder-v2/components/LimitsCards';
import { geometryKey } from '../utils/wayTags';
import { MAP_INSET_ATTR } from '../utils/mapFitPadding';
import { useRoadCorrections } from '../hooks/route-builder/useRoadCorrections';
import { useWindPlanner } from '../hooks/route-builder/useWindPlanner';
import { useStagePlan } from '../hooks/route-builder/useStagePlan';
import { StagePlanPanel } from '../features/route-builder-v2/components/StagePlanPanel';
import { StageLayer } from '../features/route-builder-v2/layers/StageLayer';
import { DiscoverPreviewLayer } from '../features/route-builder-v2/layers/DiscoverPreviewLayer';
import { DiscoverHub, type DiscoverTab } from '../features/route-builder-v2/components/discover/DiscoverHub';
import { AddToCollectionModal } from '../features/route-builder-v2/components/discover/AddToCollectionModal';
import { useDiscovery } from '../features/route-builder-v2/discover/useDiscovery';
import { useCollections } from '../features/route-builder-v2/discover/useCollections';
import type { DayEta, ProfilePoint } from '../utils/stagePlanner';
import { RoadCorrectionControls, asksForShoulder } from '../features/route-builder-v2/components/RoadCorrectionControls';
import { correctionLine, type CorrectionKind, type CorrectionValue } from '../utils/roadCorrections';
import { RoadInspectorStatus } from '../features/route-builder-v2/components/RoadInspectorStatus';
import { RoadInspectorCard } from '../features/route-builder-v2/components/RoadInspectorCard';
import { BikeInfraLayer } from '../features/route-builder-v2/layers/BikeInfraLayer';
import { FamiliarSegmentsLayer } from '../features/route-builder-v2/layers/FamiliarSegmentsLayer';
import { WindArrowsLayer } from '../features/route-builder-v2/layers/WindArrowsLayer';
import { IntervalsLayer } from '../features/route-builder-v2/layers/IntervalsLayer';
import { WorkoutOverlayLegend, WorkoutPickerPanel } from '../features/route-builder-v2/components';
import { useUpcomingPlannedWorkouts } from '../hooks/useUpcomingPlannedWorkouts';
import { targetDistanceKm } from '../features/route-builder-v2/discover/rankRoutes';
import {
  initArrivalSession,
  saveArrivalSession,
  clearArrivalSession,
  type ArrivalStatus,
} from '../features/route-builder-v2/arrival/arrivalSession';
import { rankPastRidesByFit } from '../features/route-builder-v2/arrival/rankPastRides';
import { calculatePersonalizedETA } from '../utils/personalizedETA';
import { isCyclingActivity, isRunningActivity } from '../utils/sportType';
import { isRunProfile, runFlatSpeedKmh } from '../utils/runProfiles';
import { buildTargetAccuracy, describeTargetMiss, flatSpeedKmh } from '../utils/routeTargets.js';
import { limitsFromChat, ROUTE_LIMITS_COPY } from '../utils/routeLimits';
import { gateCandidates } from '../utils/routeLimitGate';
import BikeInfrastructureLegend from '../components/BikeInfrastructureLegend.jsx';
import RaceDayGuide from '../components/fueling/RaceDayGuide';
import { decodePolyline } from '../utils/activityRouteAnalyzer';
import type { WorkoutDefinition } from '../types/training';
import { trackRb2 } from '../features/route-builder-v2/telemetry/trackRb2';
import { ElevationHoverMarker } from '../features/route-builder-v2/components/ElevationHoverMarker';
import { setElevationHoverKm } from '../features/route-builder-v2/state/elevationHoverStore';
import { getAnyWorkoutById } from '../data/workoutLookup';
import { inferWorkoutForType } from '../data/workoutResolution';
import { usePlannedEntryShape } from '../hooks/usePlannedEntryShape';
import { formatDistance, formatElevation } from '../utils/units';
import { EditGhostLayer } from '../features/route-builder-v2/layers/EditGhostLayer';
import {
  generatePlannedRouteCandidates,
  type RouteCandidate,
} from '../utils/naturalLanguageRouteCandidates';
import { fetchCorridorWays, measureRouteSurface } from '../utils/roadAttributes';
import { summarizeComfort, type ComfortSummary } from '../utils/comfortSummary';
import { removeSegmentAndReroute } from '../utils/routeEditor';
import { polylineLengthKm } from '../utils/gravelRouteBuilder';
import {
  detectClipSelection,
  type ClipSelection,
} from '../features/route-builder-v2/clip/detectClipSelection';
import { ClipConfirmCard } from '../features/route-builder-v2/components';
import type { ChatAction, GenerateOutcome, RouteOptionSummary } from '../features/route-builder-v2/chat';
import { generateCuesFromWorkoutStructure } from '../utils/intervalCues.js';
import {
  categoryToGoal,
  workoutTypeToGoal,
  type WorkoutCue,
} from '../features/route-builder-v2/overlay/intervalOverlay';
import type { GenerateFormSeed } from '../features/route-builder-v2/components/useGenerateForm';
import type { Coordinate } from '../types/geo';

const DEFAULT_VISIBILITY: LayerVisibilityState = {
  surface: false,
  stress: false,
  gradient: false,
  wind: false,
  poi: false,
  bikeInfra: false,
  familiar: false,
  intervals: false,
  imagery: false,
};


/** Rail panels that only make sense on a bike; hidden for a run. */
const RIDE_ONLY_RAIL_IDS = new Set(['fuel', 'roadprefs', 'days']);

/** The rail without these panels, inside groups too. */
function withoutRailPanels(items: RailItem[], hidden: Set<string>): RailItem[] {
  return items
    .filter((i) => !hidden.has(i.id))
    .map((i) => (i.children ? { ...i, children: withoutRailPanels(i.children, hidden) } : i));
}

const STATIC_RUN_OPENING: ChatMessage = {
  id: 'opening',
  role: 'assistant',
  text: "Tell me what kind of run you're looking for, or ask me to change the route.",
  timestamp: 0,
};

const STATIC_OPENING: ChatMessage = {
  id: 'opening',
  role: 'assistant',
  text: "Tell me what kind of ride you're looking for, or ask me to change the route.",
  timestamp: 0,
};

export default function RouteBuilder2() {
  const isMobile = useMediaQuery('(max-width: 768px)');
  // Desktop below NARROW_DESKTOP_PX: rail panels open over the map.
  const narrowDesktop = useMediaQuery(`(max-width: ${NARROW_DESKTOP_PX - 1}px)`);
  const navigate = useNavigate();
  const { routeId: routeIdFromUrl } = useParams<{ routeId?: string }>();
  const { user } = useAuth() as { user: { id: string; created_at?: string } | null };
  // Familiar Segments needs ridden-road history (any synced provider).
  const { hasHistory: hasRideHistory } = useHasRideHistory(user?.id);
  // Funnel: a guest who signed up from the save/gen-cap modal comes back here.
  useEffect(() => {
    if (user) consumeSignupFromRoute(user);
  }, [user]);

  // Lift the Supabase session token once per session so coach-generated routes
  // can use the rider's familiar-roads history + route familiarity scoring
  // (same source RB1 uses). Stays null when signed out — the builder simply
  // skips those Strava-gated branches.
  const [accessToken, setAccessToken] = useState<string | null>(null);
  useEffect(() => {
    if (!user) {
      setAccessToken(null);
      return;
    }
    let active = true;
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (active) setAccessToken(session?.access_token ?? null);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const { unitsPreference, updateUnitsPreference } = useUserPreferences() as {
    unitsPreference: string;
    updateUnitsPreference: (next: 'imperial' | 'metric') => void;
  };
  const isImperial = unitsPreference === 'imperial';

  // Workout overlay: a workout can be attached either by arriving from the
  // training calendar with ?workoutId=… or by the in-builder picker. The
  // selection is stateful (seeded from the URL); the picker mutates it.
  // Resolved from the library → seeds the generate form and paints the
  // intervals on the route. View-only — nothing is persisted.
  const [searchParams, setSearchParams] = useSearchParams();

  // Calendar arrival: `?from=calendar` captures the workout context (goal /
  // name / duration / distance — the planned workout may not resolve in the
  // library, so the URL params are the fallback), persisted to sessionStorage
  // because picking a saved route remounts this page at /ride/:id. The flow
  // ends when a route is saved or the card is explicitly dismissed; until
  // then a choice only minimizes the card to a reopenable pill.
  const [arrivalInit] = useState(() => initArrivalSession(searchParams));
  const arrivalCtx = arrivalInit.context;
  const [arrivalStatus, setArrivalStatus] = useState<ArrivalStatus>(arrivalInit.status);

  const [pickedWorkoutId, setPickedWorkoutId] = useState<string | null>(
    () => searchParams.get('workoutId') ?? arrivalCtx?.workoutId ?? null,
  );
  // The definition behind a pick from the in-builder picker. A planned row's
  // workout may be its own stored prescription or a stand-in, neither of which
  // has a library id to look up again, so the object itself is kept.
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
  // Explicitly detached via the picker's "clear" — suppresses the arrival
  // context's workout as well, which otherwise outlives the URL params.
  const [workoutDetached, setWorkoutDetached] = useState(false);
  // The workout whose structure gets painted. A row from a static template
  // plan names a library workout; an arc-generated row names only a type and
  // a length (`workout_id` is null — see `data/workoutResolution.ts`), so fall
  // back to the closest library workout for that prescription rather than
  // dropping the overlay entirely.
  const namedWorkout = useMemo(
    () => (workoutDetached ? null : pickedWorkoutDef ?? getAnyWorkoutById(pickedWorkoutId)),
    [workoutDetached, pickedWorkoutDef, pickedWorkoutId],
  );
  // The calendar entry the rider arrived from, resolved to its OWN structure:
  // a stored prescription paints exactly what the coach wrote, and a library
  // row paints the library's structure fitted to the planned length. A
  // workout the rider then picks in-builder takes over from it.
  const riderPicked = !!pickedWorkoutId && pickedWorkoutId !== (arrivalCtx?.workoutId ?? null);
  const arrivalEntry = usePlannedEntryShape(
    user?.id ?? null,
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
  /** True when `attachedWorkout` is a stand-in, not the session's own prescription or a named workout. */
  const workoutIsInferred = !!attachedWorkout && (
    usingArrivalEntry
      ? arrivalEntry!.source !== 'prescribed' && arrivalEntry!.source !== 'library'
      : !namedWorkout
  );
  const hasWorkout = !!attachedWorkout;
  const upcomingPlanned = useUpcomingPlannedWorkouts(user?.id ?? null);

  // A workout the rider actually chose names itself; otherwise the calendar's
  // own wording wins (that's what they came here from), and a stand-in only
  // names itself when there is nothing else to call the session.
  const workoutName = workoutDetached
    ? null
    : namedWorkout?.name ?? arrivalCtx?.workoutName ?? attachedWorkout?.name ?? null;
  // Start-location preference typed into the arrival card; seeds the generate
  // form. The nonce remounts GenerateBar/FormPanel so a new seed applies.
  const [arrivalStartLocation, setArrivalStartLocation] = useState(arrivalInit.startLocation);
  const [seedNonce, setSeedNonce] = useState(0);
  // "Build something new" remounts the seeded form (nonce) — this keeps the
  // fresh mobile FormPanel instance expanded instead of resetting collapsed.
  // Also set on mount when the choice was made on /ride/:id and carried
  // across the hop back to /ride/new (arrivalInit.pendingNew).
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

  const generation = useAIGeneration({ imperial: isImperial });
  // The rider's Comfort 1–5: steers routing, the comfort check, and the
  // limits every AI route has to meet.
  const { comfortLevel, setComfortLevel: setRiderComfortLevel } = useRoadComfort();
  const editing = useRouteEditing();
  const map = useMapInteraction();
  // Rider road corrections, read by the AI limit check and the comfort
  // summary (set further down, where useRoadCorrections runs).
  const correctionHooksRef = useRef<import('../utils/roadCorrections').CorrectionHooks | null>(null);
  // The comfort check at every level, sent with saves and shares so Discover
  // can rank a public route (comfortSummary.ts). Same cached corridor ways as
  // the comfort strip; none for runs (a cycling comfort scale).
  const getComfortSummary = useCallback(async (): Promise<ComfortSummary | null> => {
    const st = useRouteBuilderStore.getState();
    if (st.sport === 'running') return null;
    const coords = (st.routeGeometry as { coordinates?: Coordinate[] } | null)?.coordinates;
    if (!coords || coords.length < 2) return null;
    const corridor = await fetchCorridorWays(coords);
    if (!corridor || corridor.ways.length === 0) return null;
    return summarizeComfort(coords, corridor.ways, correctionHooksRef.current?.extrasForWay);
  }, []);
  const persistence = useRoutePersistence({ getComfortSummary });
  const analysis = useRouteAnalysis();
  const history = useRouteHistory();
  // The rider's personalized ETA (computed further down) times the planned-
  // start forecast; the ref lets the weather hook read it without reordering.
  const rideEtaRef = useRef<number | null>(null);
  const getRideSeconds = useCallback(() => rideEtaRef.current, []);
  const weather = useRouteWeather(getRideSeconds);
  const userLocation = useUserLocation();

  // Persona (top-bar dropdown)
  const coach = useCoachCheckIn(user?.id);

  // Route state from the store
  const routeGeometry = useRouteBuilderStore((s) => s.routeGeometry);
  const routeCues = useRouteBuilderStore((s) => s.routeCues);
  const routeStats = useRouteBuilderStore((s) => s.routeStats);
  const routeName = useRouteBuilderStore((s) => s.routeName);
  const routeDescription = useRouteBuilderStore((s) => s.routeDescription);
  const routeProfile = useRouteBuilderStore((s) => s.routeProfile);
  const sport = useRouteBuilderStore((s) => s.sport) as 'cycling' | 'running';
  const isRun = sport === 'running';
  // Threshold pace (s/km) for run routes: the run ETA and Discover's target
  // use it, never the ride-built speed profile.
  const runThresholdPaceSec = useRunPace();

  // `?sport=running` (Today, the calendar) opens the builder for a run. Only
  // on a new route: a saved route restores its own sport when it loads.
  const urlSport = searchParams.get('sport');
  useEffect(() => {
    if (routeIdFromUrl) return;
    if (urlSport === 'running' || urlSport === 'cycling') {
      useRouteBuilderStore.getState().setSport(urlSport);
    }
    // Mount-only by design: the toggle owns the sport after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Attaching a run workout makes this a run. A ride workout leaves the sport
  // alone. Keyed on the workout, so switching back to Ride by hand sticks.
  const attachedIsRun = attachedWorkout?.sportType === 'running';
  const attachedKey = attachedWorkout ? `${attachedWorkout.id}:${attachedIsRun}` : null;
  useEffect(() => {
    if (attachedIsRun && useRouteBuilderStore.getState().sport !== 'running') {
      useRouteBuilderStore.getState().setSport('running');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachedKey]);
  const trafficTolerance = useRouteBuilderStore((s) => s.trafficTolerance);
  const trainingGoal = useRouteBuilderStore((s) => s.trainingGoal);
  const routeTypeFromStore = useRouteBuilderStore((s) => s.routeType);
  const routeTarget = useRouteBuilderStore((s) => s.routeTarget);
  const raceType = useRouteBuilderStore((s) => s.raceType);
  const raceDate = useRouteBuilderStore((s) => s.raceDate);
  const targetFinishMinutes = useRouteBuilderStore((s) => s.targetFinishMinutes);
  const setRouteProfile = useRouteBuilderStore((s) => s.setRouteProfile);
  const snapToRoads = useRouteBuilderStore((s) => s.snapToRoads);
  const setSnapToRoads = useRouteBuilderStore((s) => s.setSnapToRoads);
  const waypoints = useRouteBuilderStore((s) => s.waypoints);
  const viewport = useRouteBuilderStore((s) => s.viewport);
  const setWaypointsInStore = useRouteBuilderStore((s) => s.setWaypoints);
  const setRouteGeometryInStore = useRouteBuilderStore((s) => s.setRouteGeometry);
  const setRouteStatsInStore = useRouteBuilderStore((s) => s.setRouteStats);
  const setRouteNameInStore = useRouteBuilderStore((s) => s.setRouteName);
  const setAiSuggestions = useRouteBuilderStore((s) => s.setAiSuggestions);
  const clearRouteInStore = useRouteBuilderStore((s) => s.clearRoute);
  const setRouteInStore = useRouteBuilderStore((s) => s.setRoute);

  // Geometry identity at the last save/load — the store replaces the object
  // on every edit, so reference inequality means unsaved changes.
  const savedGeometryRef = useRef<unknown>(null);
  const hasUnsavedChanges =
    !!(routeGeometry as { coordinates?: unknown[] } | null)?.coordinates?.length &&
    routeGeometry !== savedGeometryRef.current;

  // Server-side crash safety: debounced draft autosave while dirty.
  const draftAutosave = useDraftAutosave(hasUnsavedChanges);

  // Warn before leaving with unsaved changes. The localStorage mirror covers
  // same-browser reloads, but a saved route is the only cross-device copy.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  // Map viewport center as a last-resort start_coord fallback for the form.
  const viewportCenter = useMemo<Coordinate | null>(() => {
    if (!viewport) return null;
    const lng = (viewport as { longitude?: number }).longitude;
    const lat = (viewport as { latitude?: number }).latitude;
    if (typeof lng !== 'number' || typeof lat !== 'number') return null;
    return [lng, lat] as Coordinate;
  }, [viewport]);

  // Approximate bbox derived from viewport for layer overlays
  // (bike infra, familiar segments). Doesn't need to be exact — the
  // services accept a bbox and we want to fetch enough area to cover
  // what's visible. Half-spans scale with zoom: ~360/2^z degrees wide.
  const viewportBbox = useMemo(() => {
    if (!viewport || !viewportCenter) return null;
    const zoom = Math.max(2, (viewport as { zoom?: number }).zoom ?? 12);
    const halfWidthDeg = 360 / Math.pow(2, zoom);
    const halfHeightDeg = halfWidthDeg * 0.6; // rough aspect ratio
    const [lng, lat] = viewportCenter;
    return {
      west: lng - halfWidthDeg,
      east: lng + halfWidthDeg,
      south: lat - halfHeightDeg,
      north: lat + halfHeightDeg,
    };
  }, [viewport, viewportCenter]);

  const [visibility, setVisibility] = useState<LayerVisibilityState>(() => ({
    ...DEFAULT_VISIBILITY,
    intervals: hasWorkout,
  }));
  // Traffic stress and bike infrastructure are bike measures; a run turns
  // them off (their toggles are hidden too).
  useEffect(() => {
    if (isRun) setVisibility((prev) => (prev.stress || prev.bikeInfra ? { ...prev, stress: false, bikeInfra: false } : prev));
  }, [isRun]);
  // Street imagery (Mapillary) — only reachable when a token is configured.
  const imageryOn = visibility.imagery && mapillaryEnabled();
  const [imagerySelection, setImagerySelection] = useState<MapillarySelection | null>(null);
  useEffect(() => {
    if (!imageryOn) setImagerySelection(null);
  }, [imageryOn]);
  const [errorDismissed, setErrorDismissed] = useState<string | null>(null);
  // Failures from fire-and-forget overlay work (clip reroute, layer fetches)
  // that would otherwise be console-only; feeds the same ErrorState toast.
  const [overlayError, setOverlayError] = useState<string | null>(null);
  // Elevation-chart hover lives in its own store (see elevationHoverStore) so
  // per-mousemove scrubbing re-renders only the map dot, not this page.
  // Clip-tangent mode: toggle on → click a spur → confirm card → reroute.
  const [clipMode, setClipMode] = useState(false);
  const [pendingClip, setPendingClip] = useState<ClipSelection | null>(null);
  const [clipBusy, setClipBusy] = useState(false);
  // Rider-controlled plan link for the coach chat. Plan-aware only when the
  // session was seeded from a planned workout (picker or calendar arrival);
  // a fresh builder session starts as a free ride so routes can be built
  // outside the training plan without plan-compatibility commentary.
  const [planAware, setPlanAware] = useState<boolean>(hasWorkout || !!arrivalCtx);
  // Stage of the in-flight chat turn (thinking/generating/rerouting/
  // measuring) — drives the chat bubble copy and the map's progress
  // surfaces. Null when idle.
  const [chatPhase, setChatPhase] = useState<ChatPhase | null>(null);
  // A chat edit awaiting its Keep/Revert decision: the pre-edit
  // checkpoint (ghosted on the map) plus before/after stats for the card.
  const [pendingEditReview, setPendingEditReview] = useState<{
    previous: RouteCheckpoint;
    next: { distance_km: number; elevation_gain_m: number };
    partial: boolean;
  } | null>(null);
  // Mobile: assistant replies that landed while the Coach tab was closed.
  const [chatUnread, setChatUnread] = useState(0);
  // Desktop region collapse state. On a narrow window the chat starts closed
  // (it took 360 of ~1100px, and the map was left a strip), and on a short
  // one the elevation dock starts as its one-line bar.
  const [chatCollapsed, setChatCollapsed] = useState(() => isNarrowDesktop());
  const [elevationCollapsed, setElevationCollapsed] = useState(() => isShortDesktop());
  // Desktop top bar: the full stats card and the comfort strip open from it.
  const [statsDetailsOpen, setStatsDetailsOpen] = useState(false);
  const [comfortOpen, setComfortOpen] = useState(false);
  // The editing hint shows until the rider's first edit to a route.
  const [editHintSeen, setEditHintSeen] = useLocalStorage<boolean>({
    key: DESKTOP_EDIT_HINT_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  // Desktop left-rail open flyout (layers | waypoints | save), null = closed.
  const [railOpenId, setRailOpenId] = useState<string | null>(null);
  // Incremented to tell RouteActionsPanel to open its Save modal (used by the
  // quick-save affordance on the stats card for not-yet-named routes).
  const [openSaveSignal, setOpenSaveSignal] = useState(0);
  // Mobile bottom-sheet active tab (null = collapsed, map fully visible).
  const [mobileTab, setMobileTab] = useState<string | null>(null);
  // Route discovery (lazy-loaded saved routes ranked by today's target).
  const [discoverRoutes, setDiscoverRoutes] = useState<
    Array<{
      id: string;
      name?: string;
      distance_km?: number | null;
      elevation_gain_m?: number | null;
      sport?: 'cycling' | 'running';
    }>
  >([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const discoverLoadedRef = useRef(false);
  // Basemap choice — persisted so the map opens on the user's preferred style.
  const [basemapId, setBasemapId] = useLocalStorage<string>({
    key: 'rb2-basemap',
    defaultValue: 'light',
  });
  const basemapStyle =
    BASEMAP_STYLES.find((s: { id: string }) => s.id === basemapId)?.style ??
    BASEMAP_STYLES[0].style;
  // Ink chrome over a dark or satellite map gets a white edge, and the hand
  // note turns light, so neither melts into the map.
  const onDarkMap = basemapId === 'dark' || basemapId === 'satellite';
  // Desktop cold-start: the GenerateBar (chips folded into the chat dock).
  // Auto-expand when seeded from a workout so the prefilled goal/duration
  // show, or when "build something new" was chosen just before a remount.
  const [generateExpanded, setGenerateExpanded] = useState(hasWorkout || arrivalInit.pendingNew);
  // The generate form lives in the chat's header: whatever opens it opens the
  // chat too, or on a narrow window (chat closed) it would open out of sight.
  useEffect(() => {
    if (generateExpanded && !isMobile) setChatCollapsed(false);
  }, [generateExpanded, isMobile]);

  // Persona-voiced chat opener — fetched once per session. Falls back to
  // the static line on any error.
  const [opener, setOpener] = useState<ChatMessage>(STATIC_OPENING);
  // Refetch once with route stats when a URL route finishes loading so
  // the opener can reference it ("your 42 km loop"). useChatSession's
  // opener-sync only applies while the thread is still the untouched
  // opener, so a late route-aware opener never clobbers conversation.
  const openerRouteReady = !!(routeIdFromUrl && routeStats?.distance_km);
  const openerFetchedWithRouteRef = useRef(false);
  useEffect(() => {
    if (!user?.id) return;
    if (openerRouteReady && openerFetchedWithRouteRef.current) return;
    if (openerRouteReady) openerFetchedWithRouteRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch('/api/route-coach/opener', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(
            openerRouteReady
              ? {
                  units: isImperial ? 'imperial' : 'metric',
                  routeSnapshot: {
                    distance_km: routeStats?.distance_km,
                    elevation_gain_m: routeStats?.elevation_gain_m,
                    name: routeName || null,
                    routeType: routeTypeFromStore ?? null,
                  },
                }
              : {},
          ),
        });
        if (!res.ok || cancelled) return;
        const { message } = await res.json();
        if (message && !cancelled) {
          setOpener({ id: 'opening', role: 'assistant', text: message, timestamp: 0 });
        }
      } catch {
        /* keep the static opener */
      }
    })();
    return () => { cancelled = true; };
    // routeStats/routeName intentionally read at fetch time only — the
    // effect refires solely on the ready flag flipping.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, openerRouteReady]);

  // A workout attached mid-session (picker or calendar arrival) re-links the
  // coach to the plan; the rider can still flip back to "just riding".
  useEffect(() => {
    if (hasWorkout || arrivalCtx) setPlanAware(true);
  }, [hasWorkout, arrivalCtx]);

  const handlePlanAwareChange = useCallback((next: boolean) => {
    setPlanAware(next);
    trackRb2('chat_plan_aware_toggled', { plan_aware: next });
  }, []);

  const chat = useChatSession({
    routeId: routeIdFromUrl ?? null,
    userId: user?.id ?? null,
    openingMessage: isRun && opener === STATIC_OPENING ? STATIC_RUN_OPENING : opener,
  });
  const formPanelRef = useRef<FormPanelHandle | null>(null);

  // Candidates from the latest chat-driven generation, parallel to the
  // `aiSuggestions` store array (same order). Session-only, like the store
  // field — carries the per-candidate name/profile/familiarity the snapshot
  // shape doesn't.
  const chatCandidatesRef = useRef<RouteCandidate[]>([]);

  // Monotonic guard so a slow surface check for a route the rider has
  // already switched away from never posts a stale chat line.
  const surfaceCheckSeqRef = useRef(0);

  // Fail-soft surface follow-up for the applied route (gravel requests only):
  // a short chat line with the actual unpaved share. `measureRouteSurface`
  // shares its corridor cache with the always-on `useRouteSurface` hook, so
  // this costs no second fetch.
  const appendChatMessage = chat.append;
  const runSurfaceCheck = useCallback(
    (candidate: RouteCandidate) => {
      if (candidate.surface_profile !== 'gravel') return;
      // Planned candidates already measured gravel % during generation (shown
      // on the card + reply) — don't re-query Overpass or double-post here.
      if (candidate.gravel_actual_pct != null) return;
      const geometry = candidate.snapshot.geometry;
      const seq = ++surfaceCheckSeqRef.current;
      void (async () => {
        try {
          const measured = await measureRouteSurface(geometry as Array<[number, number]>);
          if (seq !== surfaceCheckSeqRef.current) return;
          if (!measured || measured.summary.knownKm <= 0) return;
          const unpavedPct = measured.summary.gravelPct;
          appendChatMessage({
            role: 'assistant',
            text: `Surface check: ~${unpavedPct}% unpaved on this one.`,
          });
        } catch {
          /* fail-soft — the route works without the surface line */
        }
      })();
    },
    [appendChatMessage],
  );

  // Name/profile/familiarity aren't part of the RouteSnapshot that
  // `selectSuggestion` commits — apply them from the candidate alongside.
  const applyCandidateExtras = useCallback(
    (candidate: RouteCandidate) => {
      if (candidate.name) setRouteNameInStore(candidate.name);
      if (candidate.surface_profile === 'gravel') setRouteProfile('gravel');
      setRouteStatsInStore((prev: Record<string, unknown>) => ({
        ...prev,
        familiarityScore:
          candidate.familiarity_percent != null
            ? { familiarityPercent: candidate.familiarity_percent }
            : null,
      }));
      runSurfaceCheck(candidate);
    },
    [setRouteNameInStore, setRouteProfile, setRouteStatsInStore, runSurfaceCheck],
  );

  // ── Clip-tangent tool ──
  const handleToggleClipMode = useCallback(() => {
    setClipMode((on) => {
      const next = !on;
      if (!next) setPendingClip(null); // leaving clip mode clears the selection
      trackRb2('clip_mode_toggled', { enabled: next });
      return next;
    });
  }, []);

  // Map routes clicks here while in clip mode (instead of appending a waypoint).
  const handleClipClick = useCallback(
    (coord: Coordinate) => {
      const coords = routeGeometry?.coordinates;
      if (!coords) return;
      const selection = detectClipSelection(coords, coord);
      setPendingClip(selection);
      if (selection) {
        trackRb2('clip_segment_detected', {
          points_removed: selection.stats.pointsRemoved,
          saved_m: Math.round(selection.stats.distanceSaved),
        });
      }
    },
    [routeGeometry],
  );

  const handleCancelClip = useCallback(() => setPendingClip(null), []);

  const handleConfirmClip = useCallback(async () => {
    if (!pendingClip || !routeGeometry) return;
    const coords = routeGeometry.coordinates as Array<[number, number]>;
    setClipBusy(true);
    try {
      const newCoords = (await removeSegmentAndReroute(
        coords,
        pendingClip.startIndex,
        pendingClip.endIndex,
        { profile: routeProfile, mapboxToken: import.meta.env.VITE_MAPBOX_TOKEN },
      )) as Array<[number, number]> | null;
      if (Array.isArray(newCoords) && newCoords.length >= 2) {
        setRouteGeometryInStore({ type: 'LineString', coordinates: newCoords as Coordinate[] });
        // Distance recomputed exactly; the elevation chart re-derives from the
        // new geometry via useRouteAnalysis's geometry-keyed effect.
        const distance_km = parseFloat(polylineLengthKm(newCoords as Coordinate[]).toFixed(1));
        setRouteStatsInStore((prev: Record<string, unknown>) => ({ ...prev, distance_km }));
        setOverlayError((prev) => (prev === 'clip_failed' ? null : prev));
        trackRb2('clip_applied', { points_removed: pendingClip.stats.pointsRemoved });
      } else {
        setOverlayError('clip_failed');
      }
    } catch (e) {
      // Keep the original route on a reroute error, but tell the user —
      // otherwise "confirm clip" appears to do nothing.
      console.warn('[clip] reroute failed, keeping original route', e);
      setOverlayError('clip_failed');
    } finally {
      setClipBusy(false);
      setPendingClip(null); // stay in clip mode for further clips
    }
  }, [pendingClip, routeGeometry, routeProfile, setRouteGeometryInStore, setRouteStatsInStore]);

  // Auto-apply the first suggestion when generate() returns. The hook
  // separates `generate` (writes to aiSuggestions) from `selectSuggestion`
  // (commits geometry + waypoints to the store) — the harness needs that
  // split, but the form-panel UI doesn't surface alternatives in P1.3,
  // so a freshly generated route should land in the live store
  // immediately. Without this, the route renders only from leftover
  // persisted state and manual edits fail with `constraint_infeasible`
  // because waypoints stay empty. Chat-driven generations land here too —
  // candidates are ordered best-first, so suggestion[0] is the winner.
  const lastAppliedRef = useRef<unknown>(null);
  useEffect(() => {
    const first = generation.suggestions[0];
    if (!first || first === lastAppliedRef.current) return;
    lastAppliedRef.current = first;
    generation.selectSuggestion(0);
    const chatCandidate = chatCandidatesRef.current[0];
    if (chatCandidate && chatCandidate.snapshot === first) {
      applyCandidateExtras(chatCandidate);
    }
    // A route just landed — collapse the desktop GenerateBar so the chat
    // reclaims the dock height.
    setGenerateExpanded(false);
  }, [generation, applyCandidateExtras]);

  // Backfill waypoints from geometry endpoints. v1 sometimes persists a
  // route without a populated waypoints array (loaded routes, legacy
  // snapshots). Manual edits need ≥ 2 waypoints to route between, so
  // when we have geometry but no waypoints, seed start + end from the
  // first/last coordinates. Idempotent — only runs when the gap exists.
  useEffect(() => {
    if (!routeGeometry || !Array.isArray(routeGeometry.coordinates)) return;
    if (routeGeometry.coordinates.length < 2) return;
    if (Array.isArray(waypoints) && waypoints.length >= 2) return;
    const coords = routeGeometry.coordinates as Coordinate[];
    // Strip any elevation 3rd element — waypoint positions are strictly
    // [lng, lat] (T1.2 contract); 3-element positions break road snapping.
    const start: Coordinate = [coords[0][0], coords[0][1]];
    const end: Coordinate = [coords[coords.length - 1][0], coords[coords.length - 1][1]];
    setWaypointsInStore([
      { id: 'wp-0', position: start, type: 'start', name: '' },
      { id: 'wp-1', position: end, type: 'end', name: '' },
    ]);
  }, [routeGeometry, waypoints, setWaypointsInStore]);

  // Build a route FROM a past activity — decode the activity's polyline into
  // the editable route, then frame it (v1 parity). Shared by the
  // `?from_activity=<id>` deep link and the arrival card's past-ride picker.
  const loadRouteFromActivity = useCallback(
    async (activityId: string): Promise<boolean> => {
      if (!user?.id) return false;
      try {
        const { data: activity, error } = await supabase
          .from('activities')
          .select('id, name, map_summary_polyline, distance, total_elevation_gain')
          .eq('id', activityId)
          .eq('user_id', user.id)
          .single();
        if (error || !activity?.map_summary_polyline) return false;
        const points = decodePolyline(activity.map_summary_polyline);
        if (points.length < 2) return false;
        const coords = points.map((p) => [p.lng, p.lat] as Coordinate);
        setRouteInStore({
          geometry: { type: 'LineString', coordinates: coords },
          name: activity.name ? `Route from ${activity.name}` : 'Route from activity',
          stats: {
            distance_km: activity.distance ? activity.distance / 1000 : 0,
            elevation_gain_m: activity.total_elevation_gain ?? 0,
            duration_s: 0,
          },
          waypoints: [],
          source: 'imported',
          origin: null,
        });
        map.fitBounds(coords);
        // A different route replaces the chat's restore history.
        clearCheckpoints();
        setPendingEditReview(null);
        trackRb2('route_from_activity', {});
        return true;
      } catch (e) {
        console.error('[rb2] from_activity load failed', e);
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user?.id, setRouteInStore],
  );

  const fromActivityHandledRef = useRef(false);
  useEffect(() => {
    const fromActivityId = searchParams.get('from_activity');
    if (!fromActivityId || !user?.id || fromActivityHandledRef.current) return;
    fromActivityHandledRef.current = true;
    void loadRouteFromActivity(fromActivityId).finally(() => {
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.delete('from_activity');
          return p;
        },
        { replace: true },
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, user?.id]);

  // A loop handed over from the routing landing (/ride/start "Edit, save or
  // send", src/features/routing-landing/handOffToBuilder.ts) is already in
  // the persisted store. Fit the map to it, start a fresh edit history and
  // backfill climbing (the comfort ladder doesn't carry elevation). Works
  // for guests: Save and Send go through the guest plumbing from here.
  const fromLandingHandledRef = useRef(false);
  useEffect(() => {
    if (searchParams.get('from') !== 'landing' || fromLandingHandledRef.current) return;
    fromLandingHandledRef.current = true;
    const coords = (useRouteBuilderStore.getState().routeGeometry as { coordinates?: Coordinate[] } | null)
      ?.coordinates;
    if (coords?.length) {
      map.fitBounds(coords);
      clearCheckpoints();
      setPendingEditReview(null);
      trackRb2('route_from_landing', { points: coords.length });
      void (async () => {
        try {
          const [{ getElevationData, calculateElevationStats }] = await Promise.all([
            import('../utils/elevation'),
          ]);
          const profile = await getElevationData(coords as [number, number][]);
          const { gain } = calculateElevationStats(profile);
          const state = useRouteBuilderStore.getState();
          // Only if the same route is still on the map and nothing set climbing yet.
          const still = (state.routeGeometry as { coordinates?: Coordinate[] } | null)?.coordinates === coords;
          if (still && gain > 0 && !(state.routeStats?.elevation_gain_m > 0)) {
            state.setRouteStats((prev: { elevation_gain_m: number }) => ({ ...prev, elevation_gain_m: Math.round(gain) }));
          }
        } catch {
          // climbing stays unknown (0); the elevation panel still loads its own profile
        }
      })();
    }
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete('from');
        return p;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Start over is one click on the edit bar, so it offers Undo for a few
  // seconds. The history stack brings back the line, the waypoints and the
  // name; this snapshot brings back what it doesn't track (cues, the
  // multi-day split, the target, the attached workout and race).
  const [clearedRoute, setClearedRoute] = useState<ClearedRouteSnapshot | null>(null);
  const handleClearRoute = () => {
    const before = useRouteBuilderStore.getState() as Record<string, unknown>;
    setClearedRoute({
      extras: Object.fromEntries(CLEAR_RESTORE_KEYS.map((k) => [k, before[k]])),
      savedGeometry: savedGeometryRef.current,
    });
    clearRouteInStore();
    generation.clearSuggestions();
    lastAppliedRef.current = null;
    chatCandidatesRef.current = [];
    savedGeometryRef.current = null;
    // The chat's restore checkpoints belong to the cleared route.
    clearCheckpoints();
    setPendingEditReview(null);
    // Clearing is deliberate — drop the autosaved draft too so it doesn't
    // resurrect the route on the next visit.
    draftAutosave.discardDraft();
    trackRb2('route_cleared', {});
  };

  const handleUndoClear = () => {
    const snap = clearedRoute;
    setClearedRoute(null);
    if (!snap) return;
    history.undo();
    useRouteBuilderStore.setState(snap.extras);
    savedGeometryRef.current = snap.savedGeometry;
    trackRb2('route_clear_undone', {});
  };
  useEffect(() => {
    if (!clearedRoute) return undefined;
    const t = window.setTimeout(() => setClearedRoute(null), CLEARED_TOAST_MS);
    return () => window.clearTimeout(t);
  }, [clearedRoute]);

  // Anything on the map worth clearing? Drives the always-visible Clear button.
  const canClearMap =
    (Array.isArray(waypoints) && waypoints.length > 0) ||
    !!(routeGeometry as { coordinates?: unknown[] } | null)?.coordinates?.length;

  // A new point (or a generated route) after Start over is a new route:
  // Undo would now throw it away, so the offer ends.
  useEffect(() => {
    if (clearedRoute && canClearMap) setClearedRoute(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canClearMap]);

  const handleSetSnap = (snap: boolean) => {
    if (snap === snapToRoads) return;
    setSnapToRoads(snap);
    trackRb2('snap_toggled', { snap_enabled: snap });
  };
  const handleChangeProfile = (profile: string) => {
    setRouteProfile(profile);
    trackRb2('route_profile_changed', { profile });
  };

  // Recompute geometry for existing waypoints when the snap mode or routing
  // profile changes. Runs post-render so the manual hook reads the fresh store
  // values. Compares against the last values seen rather than skipping "the
  // first run": StrictMode runs mount effects twice, and the second run used
  // to re-route every loaded route (a landing loop, a saved route) through the
  // waypoints, replacing the line the rider chose.
  const routeAvoid = useRouteBuilderStore((s) => s.routeAvoid as { unpaved: boolean; mainRoads: boolean } | undefined);
  const avoidKey = `${routeAvoid?.unpaved ? 1 : 0}${routeAvoid?.mainRoads ? 1 : 0}`;
  const settingsSeenRef = useRef<{ snap: unknown; profile: unknown; avoid: string } | null>(null);
  useEffect(() => {
    const seen = settingsSeenRef.current;
    settingsSeenRef.current = { snap: snapToRoads, profile: routeProfile, avoid: avoidKey };
    if (!seen || (seen.snap === snapToRoads && seen.profile === routeProfile && seen.avoid === avoidKey)) return;
    if (Array.isArray(waypoints) && waypoints.length >= 2) {
      void map.rebuildRoute();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapToRoads, routeProfile, avoidKey]);

  const hasRouteForChat =
    !!routeGeometry?.coordinates && routeGeometry.coordinates.length > 0;

  // Cold-start control fed to the chat dispatcher. On desktop the structured
  // form is folded into the chat dock (GenerateBar), so "expand the form"
  // means open that; on mobile it expands the FormPanel card via its ref.
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const formControl = useRef<FormPanelControl>({
    expand: () => {
      if (isMobileRef.current) {
        // Surface the Build tab (which hosts the form) before expanding it.
        setMobileTab('build');
        formPanelRef.current?.expand();
      } else {
        setGenerateExpanded(true);
      }
    },
  });

  // Plan fresh route candidates from a chat prompt: Claude proposes ~3 real
  // routes (towns/gravel roads to ride through), we geocode + route + measure
  // each, scored best-first. Snapshots land in the suggestions store; the
  // auto-apply effect commits the winner (geometry + stats + resampled
  // editable waypoints) and the chat renders the rest as named option cards.
  // The guest daily cap hit from the chat path (the form path has its own flag).
  const [chatGuestCap, setChatGuestCap] = useState(false);
  const [coachSignupOpen, setCoachSignupOpen] = useState(false);
  const comfortSnapshotRef = useRef<RouteComfortSnapshot | null>(null);
  const handleGenerateFromPrompt = useCallback(
    async (prompt: string, opts?: { sport?: 'cycling' | 'running' }): Promise<GenerateOutcome> => {
      // The rider's start, read before any sport switch clears the route.
      const before = useRouteBuilderStore.getState();
      const placedStart = (before.waypoints?.[0]?.position ?? null) as [number, number] | null;
      if (opts?.sport && opts.sport !== before.sport) {
        // "A 4 hour ride" while the builder is on Run: switch back to a ride
        // (clears the run route) and build it, rather than ask.
        trackRb2('sport_changed', { from: before.sport, to: opts.sport, via: 'chat' });
        before.setSport(opts.sport);
        generation.clearSuggestions();
      }
      // Profile and sport as they are now, not as this render saw them.
      const now = useRouteBuilderStore.getState();
      const routeProfile = now.routeProfile as string;
      const isRun = now.sport === 'running';
      try {
        const candidates = await generatePlannedRouteCandidates(prompt, {
          biasCoord: viewportCenter,
          userLocation: userLocation.coord ?? null,
          placedStart,
          weather: weather.weather ?? undefined,
          profile: routeProfile,
          runThresholdPaceSec,
          trafficTolerance,
          comfortLevel: isRun ? null : comfortLevel,
          avoid: isRun ? null : routeAvoid ?? null,
          useIterativeBuilder: true,
          accessToken,
        });
        if (candidates.length === 0) return { ok: false, reason: 'no_routes' };

        // Hard limits (Phase 3 item 4): every candidate is measured against
        // what the rider asked for before it's shown. Passing ones keep the
        // planner's own order.
        const asked = candidates[0];
        const limits = limitsFromChat(
          prompt,
          {
            distance_km: asked.requested.distanceAsked ? asked.requested.distance_km : null,
            gravelTargetPct: asked.gravel_target_pct,
            climb_m: asked.requested.climb_m ?? null,
            climbMode: asked.requested.climbMode ?? null,
          },
          isRun ? null : comfortLevel,
        );
        const kmh = flatSpeedKmh({ goal: 'endurance', routeProfile, thresholdPaceSec: runThresholdPaceSec });
        const gated = await gateCandidates(
          candidates.map((c) => ({
            coordinates: c.snapshot.geometry,
            distance_km: c.snapshot.stats.distance_km,
            elevation_gain_m: c.snapshot.stats.elevation_gain_m,
            gravelPct: c.gravel_actual_pct,
            taggedWays: c.tagged_ways?.length ? c.tagged_ways : null,
            source: c,
          })),
          limits,
          {
            units: { imperial: isImperial },
            extrasForWay: correctionHooksRef.current?.extrasForWay,
            surfaceForWay: correctionHooksRef.current?.surfaceForWay,
          },
        );
        // (`Map` here is the map component, so no Map lookup.)
        for (const g of gated) g.candidate.source.snapshot = { ...g.candidate.source.snapshot, limits: g.limits };
        const passing = candidates.filter((c) => c.snapshot.limits?.passes);
        trackRb2('ai_limits_checked', {
          path: 'chat',
          candidates: gated.length,
          passed: passing.length,
          misses: gated.flatMap((g) => g.limits.checks.filter((x) => !x.ok).map((x) => x.kind)).join(','),
        });
        // Fresh generation replaces the route — old checkpoints are for a
        // dead route.
        clearCheckpoints();

        if (passing.length === 0) {
          // None met every limit: build and show the closest anyway, then
          // ask (the reply and the card offer to fit it to the rider's
          // comfort level). Riders were overriding a comfort miss by hand
          // just to see a route.
          const closest = gated[0].candidate.source;
          const targetKm = limits.distance_km ?? closest.requested.distance_km;
          const loopAsk = closest.snapshot.shape !== 'out_back' && closest.snapshot.shape !== 'point_to_point';
          // Same start the planner used: a placed start, else the rider, else the map.
          const loopStart = (placedStart ?? userLocation.coord ?? viewportCenter ?? null) as
            | [number, number]
            | null;
          const loop =
            !isRun && loopAsk && loopStart
              ? {
                  start: [loopStart[0], loopStart[1]] as [number, number],
                  targetDistance_km: targetKm,
                  level: comfortLevel,
                  surface: (routeProfile === 'gravel' || routeProfile === 'mountain' ? 'gravel' : 'road') as
                    | 'gravel'
                    | 'road',
                  limits,
                  durationMinutes: kmh > 0 ? (targetKm / kmh) * 60 : 0,
                  kmh,
                }
              : null;
          generation.reportLimitMiss(closest.snapshot, loop, { shown: true, comfortLevel: limits.comfortLevel });
          chatCandidatesRef.current = [closest];
          setAiSuggestions([closest.snapshot]);
          trackRb2('ai_limits_none_met', { path: 'chat', candidates: gated.length, shown: true });
          const result = closest.snapshot.limits;
          const comfortMissed = missedComfort(result);
          return {
            ok: true,
            distance_km: closest.snapshot.stats.distance_km,
            elevation_gain_m: closest.snapshot.stats.elevation_gain_m,
            name: closest.name,
            familiarity_percent: closest.familiarity_percent,
            gravel_actual_pct: closest.gravel_actual_pct,
            gravel_target_pct: closest.gravel_target_pct,
            limits_missed: {
              misses: (result?.checks ?? []).filter((c) => !c.ok).map((c) => c.text),
              comfort_level: comfortMissed ? limits.comfortLevel : null,
              comfort_fix: comfortMissed && !!loop,
            },
          };
        }

        // A new route that meets the limits settles any earlier ask.
        generation.clearSuggestions();
        chatCandidatesRef.current = passing;
        setAiSuggestions(passing.map((c) => c.snapshot));
        const candidatesShown = passing;
        const best = candidatesShown[0];
        const options: RouteOptionSummary[] | undefined =
          candidatesShown.length > 1
            ? candidatesShown.map((c, index) => ({
                index,
                name: c.name,
                distance_km: c.snapshot.stats.distance_km,
                elevation_gain_m: c.snapshot.stats.elevation_gain_m,
                direction_label: c.direction_label,
                familiarity_percent: c.familiarity_percent,
                surface_label: c.surface_profile === 'gravel' ? 'gravel-biased' : undefined,
                gravel_actual_pct: c.gravel_actual_pct,
                gravel_target_pct: c.gravel_target_pct,
                gravel_shortfall: c.gravel_shortfall,
                quiet_pct: c.stress_summary?.quietPct ?? null,
                bike_lane_pct: c.facility_summary?.facilityPct ?? null,
                rationale: c.rationale,
                limits: c.snapshot.limits,
              }))
            : undefined;
        return {
          ok: true,
          limits_checked: true,
          distance_km: best.snapshot.stats.distance_km,
          elevation_gain_m: best.snapshot.stats.elevation_gain_m,
          name: best.name,
          familiarity_percent: best.familiarity_percent,
          gravel_actual_pct: best.gravel_actual_pct,
          gravel_target_pct: best.gravel_target_pct,
          gravel_shortfall: best.gravel_shortfall,
          gravel_sparse: best.gravel_sparse,
          options,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (message === 'guest_generation_cap') {
          setChatGuestCap(true);
          return { ok: false, reason: 'guest_cap' };
        }
        return { ok: false, reason: message === 'NO_START' ? 'no_start' : message };
      }
    },
    [
      accessToken,
      viewportCenter,
      userLocation.coord,
      weather.weather,
      runThresholdPaceSec,
      setAiSuggestions,
      comfortLevel,
      routeAvoid,
      isImperial,
      generation,
      trafficTolerance,
    ],
  );

  // Switch the map/store to a different chat-generated option. The
  // suggestions array is untouched (no auto-apply refire — that effect only
  // reacts to a *new* array), so switching back and forth is free.
  const handleSelectRouteOption = useCallback(
    (messageId: string, index: number) => {
      const chosen = generation.selectSuggestion(index);
      if (!chosen) return;
      const candidate = chatCandidatesRef.current[index];
      if (candidate && candidate.snapshot === chosen) {
        applyCandidateExtras(candidate);
      }
      // Switching candidates is a route replacement too.
      clearCheckpoints();
      setPendingEditReview(null);
      chat.updateMessage(messageId, { selectedOptionIndex: index });
      trackRb2('chat_route_option_selected', { option_index: index });
    },
    [generation, applyCandidateExtras, chat],
  );

  // Keep/Revert decision for the last chat edit. Keep leaves the
  // checkpoint on the stack so a later "go back" still works; Revert
  // restores it and narrates the result in the thread.
  const handleKeepEdit = useCallback(() => {
    setPendingEditReview((p) => {
      if (p) trackRb2('chat_edit_kept', { partial: p.partial });
      return null;
    });
  }, []);

  const appendChatLine = chat.append;
  const handleRevertEdit = useCallback(() => {
    const restored = revertLastChatEdit();
    setPendingEditReview((p) => {
      if (p) trackRb2('chat_edit_reverted', { partial: p.partial });
      return null;
    });
    if (restored) {
      appendChatLine({
        role: 'assistant',
        text: `Reverted — back to ${formatDistance(restored.distance_km, isImperial)}, ${formatElevation(restored.elevation_gain_m, isImperial)} climbing.`,
      });
    }
  }, [appendChatLine, isImperial]);

  // Mobile unread badge: count coach replies landing while the Coach tab
  // isn't open; opening the tab clears it.
  const chatSeenCountRef = useRef(chat.messages.length);
  useEffect(() => {
    if (!isMobile) return;
    if (mobileTab === 'chat') {
      if (chatSeenCountRef.current !== chat.messages.length) {
        chatSeenCountRef.current = chat.messages.length;
      }
      setChatUnread((prev) => {
        if (prev > 0) trackRb2('chat_unread_badge_opened', { count: prev });
        return 0;
      });
      return;
    }
    const unseen = chat.messages
      .slice(chatSeenCountRef.current)
      .filter((m) => m.role === 'assistant' && m.id !== 'opening').length;
    setChatUnread(unseen);
  }, [chat.messages, mobileTab, isMobile]);

  // The coach's offer chips answer the same question as the limits card, so
  // once that's settled (fit, kept, or a new generation) the chips go too.
  // Keep 'sign-in' actions intact — they belong to guest auth prompts, not limitMiss.
  const chatUpdateMessage = chat.updateMessage;
  const chatMessages = chat.messages;
  useEffect(() => {
    if (generation.limitMiss) return;
    for (const m of chatMessages) {
      if (m.actions?.some((a) => a.id === 'comfort-fit' || a.id === 'keep')) {
        const remaining = m.actions.filter((a) => a.id !== 'comfort-fit' && a.id !== 'keep');
        chatUpdateMessage(m.id, { actions: remaining.length > 0 ? remaining : undefined });
      }
    }
  }, [generation.limitMiss, chatMessages, chatUpdateMessage]);

  // One-tap replies under a coach bubble (chat/types.ts ChatAction). After a
  // route that missed the rider's comfort level is shown, the coach asks
  // whether to fit it: 'comfort-fit' swaps in the non-AI comfort loop at
  // their level, 'keep' keeps the route as it is, and 'sign-in' opens the
  // guest signup prompt. `userText` is what the rider typed when they
  // answered in words ("yes") instead of tapping.
  const handleChatAction = useCallback(
    async (messageId: string, action: ChatAction, userText?: string) => {
      if (action.id === 'sign-in') {
        trackRb2('chat_auth_cta_clicked', {});
        setCoachSignupOpen(true);
        return;
      }
      chat.updateMessage(messageId, { actions: undefined });
      trackRb2('chat_limits_action', { action: action.id, typed: !!userText });
      if (action.id === 'keep') {
        generation.dismissLimitMiss();
        if (userText) chat.append({ role: 'user', text: userText });
        return;
      }
      const asked = userText ?? action.label;
      chat.append({ role: 'user', text: asked });
      chat.setProcessing(true);
      setChatPhase('generating');
      try {
        const outcome = await generation.tryComfortLoop();
        chatCandidatesRef.current = [];
        clearCheckpoints();
        setPendingEditReview(null);
        const reply = outcome.ok
          ? `Here's a loop that fits — ${formatDistance(outcome.snapshot.stats.distance_km, isImperial)}, ${formatElevation(outcome.snapshot.stats.elevation_gain_m, isImperial)} climbing. Want me to tweak it?`
          : ROUTE_LIMITS_COPY.comfortLoopNone;
        chat.append({ role: 'assistant', text: reply });
        await chat.persistTurn(asked, reply);
      } finally {
        chat.setProcessing(false);
        setChatPhase(null);
      }
    },
    [chat, generation, isImperial],
  );

  const handleChatSubmit = useCallback(
    (text: string) => {
      // A typed "yes" to the coach's offer is the same as tapping it.
      const last = [...chat.messages].reverse().find((m) => m.role === 'assistant');
      const offer = last?.actions?.[0];
      if (offer && last && isAffirmativeReply(text)) {
        void handleChatAction(last.id, offer, text.trim());
        return;
      }
      // Any new turn resolves the pending Keep/Revert as an implicit
      // Keep — the checkpoint is already on the stack, so "revert"
      // still walks back one step at a time.
      setPendingEditReview(null);
      // Derive the endpoint's conversation-history shape from the live
      // message list, dropping the synthetic opener and windowing to the
      // server's RECENT_WINDOW so long threads don't inflate the payload.
      const conversationHistory = chat.messages
        .filter((m) => m.id !== 'opening')
        .map((m) => ({ role: m.role, content: m.text }))
        .slice(-CHAT_HISTORY_WINDOW);
      void submitChatMessage({
        input: text,
        hasRoute: hasRouteForChat,
        routeId: routeIdFromUrl ?? null,
        conversationHistory,
        isImperial,
        planAware,
        append: chat.append,
        setProcessing: chat.setProcessing,
        markRefused: chat.markRefused,
        onPhase: setChatPhase,
        onEditOutcome: ({ previous, next, partial }) => {
          setPendingEditReview({
            previous,
            next,
            partial,
          });
        },
        formPanelControl: formControl.current,
        persistTurn: chat.persistTurn,
        onGenerateFromPrompt: handleGenerateFromPrompt,
        sport,
        comfortSnapshot: comfortSnapshotRef.current,
      });
    },
    [
      sport,
      handleChatAction,
      hasRouteForChat,
      routeIdFromUrl,
      isImperial,
      planAware,
      chat.messages,
      chat.append,
      chat.setProcessing,
      chat.markRefused,
      chat.persistTurn,
      handleGenerateFromPrompt,
    ],
  );

  // Load a saved route when a routeId is in the URL. Runs once per id.
  const loadedRouteIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!routeIdFromUrl) return;
    if (loadedRouteIdRef.current === routeIdFromUrl) return;
    loadedRouteIdRef.current = routeIdFromUrl;
    void persistence.loadRoute(routeIdFromUrl).then((ok) => {
      if (ok) {
        savedGeometryRef.current = useRouteBuilderStore.getState().routeGeometry;
        // The loaded route replaces the chat's restore history — "go back"
        // must never resurrect a previous route's geometry.
        clearCheckpoints();
        setPendingEditReview(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeIdFromUrl]);

  // Cross-device crash safety: when the builder opens empty (no /ride/:id and
  // nothing restored from localStorage), pull the autosaved server draft.
  useEffect(() => {
    if (routeIdFromUrl) return;
    void draftAutosave.restoreIfEmpty().then((restored) => {
      if (!restored) return;
      const coords = (useRouteBuilderStore.getState().routeGeometry as {
        coordinates?: Coordinate[];
      } | null)?.coordinates;
      if (coords?.length) map.fitBounds(coords);
      notifications.show({
        title: 'Draft restored',
        message: 'Picked up your unsaved route where you left off.',
        color: 'teal',
        autoClose: 5000,
      });
    });
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaved = useCallback(
    (id: string) => {
      savedGeometryRef.current = useRouteBuilderStore.getState().routeGeometry;
      // The manual save supersedes any autosaved draft.
      draftAutosave.discardDraft();
      // A new/updated route should appear in Discover next time it opens.
      discoverLoadedRef.current = false;
      // A saved route completes the calendar-arrival flow — retire the pill.
      setArrivalStatus('done');
      clearArrivalSession();
      if (routeIdFromUrl !== id) {
        navigate(`/ride/${id}`, { replace: true });
      }
    },
    [navigate, routeIdFromUrl, draftAutosave],
  );

  const handleLoaded = useCallback(
    (id: string) => {
      savedGeometryRef.current = useRouteBuilderStore.getState().routeGeometry;
      if (routeIdFromUrl !== id) {
        navigate(`/ride/${id}`, { replace: true });
      }
    },
    [navigate, routeIdFromUrl],
  );

  // --- Route discovery: the rider's saved routes ranked by today's target ---
  const nextPlanned = upcomingPlanned.workouts[0] ?? null;
  // The workout the rider arrived with wins over the generic "next planned"
  // lookup (which drops planned rows that don't resolve in the library).
  // Duration → distance at easy pace for the sport (26 km/h for a ride).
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
    const open = railOpenId === 'discover' || mobileTab === 'discover';
    // Guests have no saved routes; asking set an "authenticated" error.
    if (open && user && !discoverLoadedRef.current) void loadDiscover();
  }, [railOpenId, mobileTab, loadDiscover, user]);

  const handlePickDiscover = useCallback(
    async (id: string) => {
      const ok = await persistence.loadRoute(id);
      if (ok) {
        handleLoaded(id);
        setRailOpenId(null);
        setMobileTab(null);
      }
    },
    [persistence, handleLoaded],
  );

  // Public discovery (Phase 3 item 6): routes other riders shared, near the
  // route's start or the map, ranked by comfort at the rider's level and fit.
  const discoverOpen = railOpenId === 'discover' || mobileTab === 'discover';
  const [discoverTab, setDiscoverTab] = useState<DiscoverTab>('near');
  const [discoverPreview, setDiscoverPreview] = useState<string | null>(null);
  const [discoverSignupOpen, setDiscoverSignupOpen] = useState(false);
  // "Add to collection" from the route's own actions panel.
  const [collectSavedRoute, setCollectSavedRoute] = useState<{ id: string; name: string } | null>(null);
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
    signedIn: !!user,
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

  const discoverPanel = (
    <DiscoverHub
      tab={discoverTab}
      onTab={setDiscoverTab}
      discovery={discovery}
      collections={collections}
      own={{
        routes: discoverRoutes.filter((r) => (r.sport ?? 'cycling') === sport),
        loading: discoverLoading,
        targetKm: discoverTargetKm,
        targetLabel: discoverTargetLabel,
        onPick: handlePickDiscover,
      }}
      signedIn={!!user}
      comfortLevel={comfortLevel}
      hasPlace={!!discoverCenter}
      isImperial={isImperial}
      isRun={isRun}
      onOpenPublic={handleOpenPublic}
      onHover={(r) => setDiscoverPreview(r?.thumb_polyline ?? null)}
      onGuestPrompt={() => setDiscoverSignupOpen(true)}
      copyLink={async (url) => {
        try {
          await navigator.clipboard.writeText(url);
        } catch {
          /* the button still says copied; the link is on screen in the share page */
        }
      }}
    />
  );

  // --- Calendar-arrival card: how do you want to ride today's workout? ---
  // A choice minimizes the card to a pill (the rider may change their mind);
  // only saving a route or the explicit X ends the flow and clears storage.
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
    if (!user?.id || pastRidesLoadedRef.current) return;
    pastRidesLoadedRef.current = true;
    setPastRidesLoading(true);
    const { data, error } = await supabase
      .from('activities')
      .select('id, name, start_date, distance, moving_time, type, sport_type')
      .eq('user_id', user.id)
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
        // activities.distance is meters, moving_time is seconds (legacy
        // unsuffixed Strava-shaped columns).
        distanceKm: a.distance ? (a.distance as number) / 1000 : null,
        movingTimeMinutes: a.moving_time ? (a.moving_time as number) / 60 : null,
      }));
    // Narrow to rides similar in time/distance to the workout target.
    setPastRides(
      rankPastRidesByFit(rides, {
        durationMinutes: seedOverride.durationMinutes ?? attachedWorkout?.duration ?? null,
        distanceKm: typeof seedOverride.distanceKm === 'number' ? seedOverride.distanceKm : null,
      }),
    );
    setPastRidesLoading(false);
  }, [user?.id, seedOverride, attachedWorkout, isRun]);
  // A sport switch makes the loaded list the wrong sport: load again on next open.
  useEffect(() => {
    pastRidesLoadedRef.current = false;
    setPastRides([]);
  }, [isRun]);

  const handleArrivalNew = useCallback(
    (startLocation: string) => {
      trackRb2('workout_arrival_choice', {
        choice: 'new',
        has_start_preference: !!startLocation,
      });
      if (routeIdFromUrl && arrivalCtx) {
        // Editing a saved route — generating here and quick-saving would
        // overwrite it. Hop back to /ride/new; the session carries the
        // choice across the remount (pendingNew expands the seeded form).
        saveArrivalSession(arrivalCtx, 'minimized', { startLocation, pendingNew: true });
        navigate('/ride/new');
        return;
      }
      setArrivalStartLocation(startLocation);
      setSeedNonce((n) => n + 1);
      setArrivalChoseNew(true);
      setArrivalStatus('minimized');
      if (arrivalCtx) saveArrivalSession(arrivalCtx, 'minimized', { startLocation });
      formControl.current.expand();
    },
    [routeIdFromUrl, arrivalCtx, navigate],
  );

  const handleArrivalSaved = useCallback(() => {
    minimizeArrival();
    // "Use a saved route" means the rider's own routes, ranked by today's target.
    setDiscoverTab('mine');
    if (isMobileRef.current) setMobileTab('discover');
    else setRailOpenId('discover');
    trackRb2('workout_arrival_choice', { choice: 'saved' });
  }, [minimizeArrival]);

  const handleArrivalPastPick = useCallback(
    (activityId: string) => {
      void loadRouteFromActivity(activityId).then((ok) => {
        if (ok) minimizeArrival();
      });
      trackRb2('workout_arrival_choice', { choice: 'past_ride' });
    },
    [loadRouteFromActivity, minimizeArrival],
  );

  const handleArrivalDismiss = useCallback(() => {
    endArrival();
    trackRb2('workout_arrival_choice', { choice: 'dismissed' });
  }, [endArrival]);

  // Target line under the card title, e.g. "75 min · ~25 mi".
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

  const arrivalCardNode = showArrivalCard ? (
    <WorkoutArrivalCard
      workoutLabel={workoutName}
      detailLabel={arrivalDetailLabel}
      onChooseNew={handleArrivalNew}
      onChooseSaved={handleArrivalSaved}
      onLoadPastRides={() => void loadPastRides()}
      pastRides={pastRides}
      pastRidesLoading={pastRidesLoading}
      onPickPastRide={handleArrivalPastPick}
      onDismiss={handleArrivalDismiss}
      isImperial={isImperial}
      comfortLevel={isRun ? undefined : comfortLevel}
      onChangeComfortLevel={isRun ? undefined : setRiderComfortLevel}
    />
  ) : null;

  // Minimized arrival: a reopenable pill so a choice isn't a one-way door.
  const arrivalPillNode =
    !showArrivalCard && arrivalStatus === 'minimized' && arrivalCtx ? (
      <WorkoutArrivalPill
        workoutLabel={workoutName}
        onOpen={reopenArrival}
        isMobile={!!isMobile}
      />
    ) : null;

  // Page mount telemetry
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Route Builder 2.0 BETA — Tribos';
    trackRb2('page_viewed', {
      is_mobile: !!isMobile,
      has_existing_route:
        !!routeGeometry?.coordinates && routeGeometry.coordinates.length > 0,
    });
    return () => {
      document.title = previousTitle;
    };
    // Fire once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Undo/redo keyboard shortcuts (⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z or Ctrl+Y).
  // Ignored while typing in an input/textarea so chat and form fields keep
  // their native undo.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      } else if (key === 'y') {
        e.preventDefault();
        history.redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [history]);

  // Cue backfill: providers other than Stadia (BRouter gravel, GraphHopper,
  // GPX imports, loaded routes) return no turn data, so when a settled route
  // has no cues, map-match its geometry through Valhalla's trace endpoint.
  // One attempt per geometry — failures stay silent (cues are an extra).
  const cueBackfillAttemptedRef = useRef<unknown>(null);
  useEffect(() => {
    const coords = (routeGeometry as { coordinates?: [number, number][] } | null)?.coordinates;
    if (routeCues || !coords || coords.length < 10) return;
    // Freehand lines are deliberately off-road; matching them to roads would
    // invent turns the rider isn't taking. Keyed on how THIS route was built
    // (stats.routingSource), not the edit-mode snap toggle — the toggle is
    // persisted and says nothing about a generated/loaded route.
    if ((routeStats as { routingSource?: string } | null)?.routingSource === 'freehand') return;
    if (cueBackfillAttemptedRef.current === routeGeometry) return;
    const timer = setTimeout(() => {
      cueBackfillAttemptedRef.current = routeGeometry;
      console.log('🧭 Cue backfill: map-matching route for turn cues…');
      void import('../utils/stadiaMapsRouter').then(({ getStadiaCuesForGeometry }) =>
        (getStadiaCuesForGeometry(coords, {
          // A run's turns come from footpaths, not bike lanes.
          costing: isRunProfile(useRouteBuilderStore.getState().routeProfile) ? 'pedestrian' : 'bicycle',
        }) as Promise<unknown[] | null>).then((cues) => {
          if (!cues) {
            trackRb2('cues_backfill_failed', { point_count: coords.length });
            return;
          }
          // Only apply if the geometry hasn't moved on while we fetched.
          if (useRouteBuilderStore.getState().routeGeometry === routeGeometry) {
            useRouteBuilderStore.getState().setRouteCues(cues);
            trackRb2('cues_backfilled', { cue_count: cues.length });
          }
        }),
      );
    }, 1500);
    return () => clearTimeout(timer);
  }, [routeGeometry, routeCues, routeStats]);

  const handleVisibilityToggle = (key: keyof LayerVisibilityState, next: boolean) => {
    setVisibility((prev) => ({ ...prev, [key]: next }));
    // The stat and the toolbar chip promise a visible change; Surface
    // wins the line-colouring chain, so turning stress on turns it off.
    if (key === 'stress' && next) {
      setVisibility((prev) => ({ ...prev, stress: true, surface: false }));
    }
    // The wind overlay needs weather data — fetch it lazily on first enable,
    // the same data the Weather panel uses (shared hook, so it's cached).
    if (key === 'wind' && next && weather.status === 'idle') {
      void weather.refresh();
    }
  };

  const handleToggleStress = useCallback(() => {
    const next = !visibility.stress;
    setVisibility((prev) => ({ ...prev, stress: next, surface: next ? false : prev.surface }));
    trackRb2('layer_toggled', { layer: 'stress', state: next ? 'shown' : 'hidden', source: 'main' });
  }, [visibility.stress]);

  const handlePoiLayerToggle = (layer: Parameters<typeof analysis.togglePOILayer>[0]) => {
    void analysis.togglePOILayer(layer);
  };

  // Attach a workout from the in-builder picker: light up the overlay, seed the
  // generate form (via remount key + formSeed), expand it, and close the flyout.
  const handleSelectWorkout = (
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
    setVisibility((prev) => ({ ...prev, intervals: true }));
    setGenerateExpanded(true);
    setRailOpenId(null);
    trackRb2('workout_attached', { workout_id: workout.id, source: planned ? 'planned' : 'library' });
  };

  const handleClearWorkout = () => {
    setPickedWorkoutId(null);
    setPickedWorkoutDef(null);
    setSeedOverride({});
    setWorkoutDetached(true);
  };

  const hasRoute = !!routeGeometry?.coordinates && routeGeometry.coordinates.length > 0;
  const isLoading = generation.isGenerating || editing.isApplying || map.isApplying;
  const errorRaw =
    generation.lastError ||
    editing.lastError ||
    map.lastError ||
    persistence.lastError ||
    overlayError ||
    analysis.lastError ||
    weather.error ||
    null;
  const error =
    errorRaw && errorRaw !== errorDismissed ? friendlyRouteError(errorRaw) : null;
  const dismissError = () => setErrorDismissed(errorRaw);
  // Reset dismissal once the error clears so the next failure — even an
  // identical one — shows again instead of being silently swallowed.
  useEffect(() => {
    if (!errorRaw) setErrorDismissed(null);
  }, [errorRaw]);

  // Reasonable narrowed geometry typing for layer props
  const geometryForLayers = useMemo(() => {
    if (!routeGeometry || !Array.isArray(routeGeometry.coordinates)) return null;
    return {
      type: 'LineString' as const,
      coordinates: routeGeometry.coordinates as Coordinate[],
    };
  }, [routeGeometry]);

  // Traffic stress is measured for every route (debounced, cached) so the
  // QUIET ROADS stat, the TRAFFIC chip, the legend and the overlay all read
  // one result — no layer panel needed to see the number.
  // Not measured for a run: cycling traffic stress says nothing about a footway.
  const stress = useRouteStress(isRun ? null : geometryForLayers);
  const stressResult = stress.result;
  // Surface rides the same corridor fetch (shared cache), so the Surface
  // overlay, its summary bar, the stats card and the ETA read one result.
  // Rider road corrections near the route (Phase 3): own reports and the
  // 3-rider consensus feed the surface layer, comfort check and inspector.
  const roadCorrections = useRoadCorrections(geometryForLayers, user?.id ?? null);
  const correctionHooks = roadCorrections.hooks;
  correctionHooksRef.current = correctionHooks;
  const surface = useRouteSurface(
    geometryForLayers,
    null,
    correctionHooks ? { surfaceForWay: correctionHooks.surfaceForWay, key: roadCorrections.key } : null,
  );
  const surfaceSegments = surface.result?.segments ?? null;
  // Comfort check: the route against the rider's Comfort 1–5, from the same
  // cached corridor ways. Not for runs (a cycling comfort scale).
  const comfort = useRouteComfort(
    isRun ? null : geometryForLayers,
    comfortLevel,
    null,
    correctionHooks ? { extrasForWay: correctionHooks.extrasForWay, key: roadCorrections.key } : null,
  );
  comfortSnapshotRef.current = useMemo(
    () =>
      isRun
        ? null
        : buildComfortSnapshot(
            comfort.validation,
            geometryForLayers?.coordinates,
            routeCues as RouteCueType[] | null,
          ),
    [isRun, comfort.validation, geometryForLayers, routeCues],
  );
  const openCoachForPrompt = useCallback(
    (prompt: string) => {
      if (isMobile) setMobileTab('chat');
      else setChatCollapsed(false);
      handleChatSubmit(prompt);
    },
    [isMobile, handleChatSubmit],
  );
  const handleAskCoachFixComfort = useCallback(() => {
    trackRb2('comfort_coach_route_around', { source: 'comfort_strip', level: comfortLevel });
    openCoachForPrompt(
      `Re-route to keep this within Comfort ${comfortLevel} and route around the flagged stretches.`,
    );
  }, [comfortLevel, openCoachForPrompt]);
  const handleAskCoachAvoidRoad = useCallback(
    (roadName: string, start_m: number) => {
      trackRb2('comfort_coach_route_around', { source: 'road_inspector', level: comfortLevel });
      const marker = formatDistance(start_m / 1000, isImperial);
      openCoachForPrompt(
        `Route around the flagged stretch on ${roadName} near ${marker} to stay within Comfort ${comfortLevel}.`,
      );
    },
    [comfortLevel, isImperial, openCoachForPrompt],
  );
  // Fit the map to a slice of the route (meters from the start).
  const fitRouteSlice = useCallback(
    (start_m: number, end_m: number) => {
      const coords = geometryForLayers?.coordinates;
      if (!coords) return;
      const part = sliceLineByDistance(coords, start_m, end_m);
      if (part.length >= 2) map.fitBounds(part);
    },
    [geometryForLayers, map],
  );
  // "Why this road" — click the route line, the elevation chart, or a
  // comfort-strip stretch to see what we know about that road.
  const roadInspector = useRoadInspector(geometryForLayers, comfortLevel, {
    extrasForWay: correctionHooks?.extrasForWay,
    surfaceForWay: correctionHooks?.surfaceForWay,
    optionsKey: roadCorrections.key,
    cues: routeCues as RouteCueType[] | null,
  });
  const [correctSignupOpen, setCorrectSignupOpen] = useState(false);
  const reportCorrection = roadCorrections.report;
  const withdrawCorrection = roadCorrections.withdraw;
  const handleReportCorrection = useCallback(
    async (kind: CorrectionKind, value: CorrectionValue) => {
      const sel = roadInspector.selection;
      const way = sel?.osm.way;
      if (!sel || !way || way.id <= 0) throw new Error('Unknown road');
      const result = await reportCorrection({
        osmWayId: way.id,
        kind,
        value,
        geometry: correctionLine(sel.line),
        routeId: routeIdFromUrl ?? null,
      });
      trackRb2('road_corrected', { kind, value, agreeing: result.agreeing });
      return result;
    },
    [roadInspector.selection, reportCorrection, routeIdFromUrl],
  );
  const handleWithdrawCorrection = useCallback(
    async (kind: CorrectionKind) => {
      const way = roadInspector.selection?.osm.way;
      if (!way || way.id <= 0) return;
      await withdrawCorrection(way.id, kind);
      trackRb2('road_correction_withdrawn', { kind });
    },
    [roadInspector.selection, withdrawCorrection],
  );
  const inspectedStretch = roadInspector.selection?.stretch ?? null;
  useEffect(() => {
    if (!inspectedStretch) return;
    trackRb2('road_inspected', {
      source: roadInspector.selection?.source,
      tone: inspectedStretch.tone,
      confidence: inspectedStretch.comfort?.confidence ?? 'unmatched',
      road_parts: roadInspector.selection?.road?.parts.length ?? 0,
    });
    // one event per opened stretch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedStretch]);
  const inspectAtPoint = roadInspector.inspectAtPoint;
  const inspectAtDistance = roadInspector.inspectAtDistance;
  // The map only reports clicks that hit the route line's 22 px hit area, so
  // a zoomed-out click can be hundreds of metres from the line itself. Allow
  // about 16 px of slack at the current zoom.
  const viewportZoom = (viewport as { zoom?: number } | null)?.zoom ?? 13;
  const viewportLat = viewportCenter?.[1] ?? 40;
  const handleInspectLine = useCallback(
    (coord: Coordinate) => {
      const metresPerPx = (156543.03 * Math.cos((viewportLat * Math.PI) / 180)) / Math.pow(2, viewportZoom);
      inspectAtPoint(coord, 'map', 16 * metresPerPx);
    },
    [inspectAtPoint, viewportZoom, viewportLat],
  );
  const handleInspectKm = useCallback((km: number) => inspectAtDistance(km * 1000, 'chart'), [inspectAtDistance]);
  const inspectFrom = useCallback(
    (distance_m: number, source: InspectSource) => inspectAtDistance(distance_m, source),
    [inspectAtDistance],
  );

  const handleComfortStretch = useCallback(
    (start_m: number, end_m: number) => {
      fitRouteSlice(start_m, end_m);
      // Open the inspector on the stretch's first road (just past the start,
      // so a stretch boundary doesn't land on the road before it).
      inspectFrom(start_m + Math.min(5, (end_m - start_m) / 2), 'strip');
      trackRb2('comfort_stretch_shown', { start_m: Math.round(start_m), length_m: Math.round(end_m - start_m) });
    },
    [fitRouteSlice, inspectFrom],
  );
  const handleSelectRange = useCallback(
    (start_km: number, end_km: number) => {
      fitRouteSlice(start_km * 1000, end_km * 1000);
      trackRb2('elevation_section_shown', { length_km: Math.round((end_km - start_km) * 10) / 10 });
    },
    [fitRouteSlice],
  );
  const handleSelectClimb = useCallback(
    (start_km: number, end_km: number) => {
      fitRouteSlice(start_km * 1000, end_km * 1000);
      trackRb2('climb_selected', { start_km, length_km: Math.round((end_km - start_km) * 10) / 10 });
    },
    [fitRouteSlice],
  );

  // Scale the attached workout's structure onto the current route (km-keyed
  // cues), reused by the elevation bands and the map intervals line.
  const workoutCues = useMemo<WorkoutCue[] | null>(() => {
    if (!attachedWorkout || !geometryForLayers || geometryForLayers.coordinates.length < 2) {
      return null;
    }
    const cues = generateCuesFromWorkoutStructure(
      {
        coordinates: geometryForLayers.coordinates,
        distance: routeStats?.distance_km,
      },
      attachedWorkout,
    );
    return (cues as WorkoutCue[] | null) ?? null;
  }, [attachedWorkout, geometryForLayers, routeStats?.distance_km]);

  // Cues actually painted (respects the layer toggle).
  const visibleCues = visibility.intervals ? workoutCues : null;

  const waypointsForMap = useMemo(() => {
    if (!Array.isArray(waypoints)) return [];
    return waypoints
      .filter((wp): wp is { id: string; position: Coordinate; type?: string } => {
        const p = (wp as { position?: unknown }).position;
        return Array.isArray(p) && p.length === 2;
      })
      .map((wp, i) => ({ id: wp.id ?? `wp-${i}`, position: wp.position, type: wp.type }));
  }, [waypoints]);

  const onPersonaChange = async (next: PersonaId) => {
    await coach.savePersona(next, 'manual');
  };

  // "Back to start" — append the start coordinate as a new end so the router
  // closes the loop. Disabled when the route already returns to its start.
  const firstWpPos = waypointsForMap[0]?.position;
  const lastWpPos = waypointsForMap[waypointsForMap.length - 1]?.position;
  const isClosedLoop =
    !!firstWpPos &&
    !!lastWpPos &&
    Math.abs(firstWpPos[0] - lastWpPos[0]) < 1e-6 &&
    Math.abs(firstWpPos[1] - lastWpPos[1]) < 1e-6;
  const canCloseLoop = waypointsForMap.length >= 2 && !isClosedLoop;
  const handleCloseLoop = () => {
    if (!firstWpPos || waypointsForMap.length < 2) return;
    void map.handleAddWaypointAtClick(firstWpPos);
    trackRb2('close_loop', {});
  };

  // Out and back: the drawn line, then the same roads in reverse — one store
  // update, so it's one undo step (useRouteHistory). No router call.
  const routeCoordsForOab = (routeGeometry as { coordinates?: number[][] } | null)?.coordinates ?? null;
  const canOutAndBack = !!routeCoordsForOab && routeCoordsForOab.length >= 2 && !isLoop(routeCoordsForOab);
  const handleOutAndBack = () => {
    const state = useRouteBuilderStore.getState();
    const coords = (state.routeGeometry as { coordinates?: number[][] } | null)?.coordinates;
    if (!coords) return;
    const result = makeOutAndBack(
      coords,
      (state.waypoints ?? []) as OutAndBackWaypoint[],
      (state.routeStats ?? { distance_km: 0, elevation_gain_m: 0, duration_s: 0 }) as OutAndBackStats,
    );
    if (!result) return;
    state.setRoute({
      geometry: { type: 'LineString', coordinates: result.coordinates },
      name: state.routeName,
      description: state.routeDescription,
      stats: result.stats,
      waypoints: result.waypoints,
      source: 'out_and_back',
    });
    state.setRouteType('out_back');
    trackRb2('out_and_back', { distance_km: Math.round(result.stats.distance_km * 10) / 10 });
  };

  // "Why this road" card — floating on desktop, a bottom sheet on mobile.
  // Before a card can open the rider sees that something is happening, or
  // why nothing could be shown; a click never just does nothing.
  const inspectStatusCard =
    roadInspector.status.state !== 'idle' ? (
      <RoadInspectorStatus
        status={roadInspector.status}
        isMobile={isMobile}
        onRetry={roadInspector.retry}
        onClose={roadInspector.clear}
      />
    ) : null;
  const roadInspectorCard = roadInspector.selection ? (
    <RoadInspectorCard
      selection={roadInspector.selection}
      level={comfortLevel}
      sport={isRun ? 'running' : 'cycling'}
      profile={analysis.elevationProfile}
      cues={routeCues as RouteCueType[] | null}
      isImperial={isImperial}
      isMobile={isMobile}
      onClose={roadInspector.clear}
      onAskCoachAvoid={handleAskCoachAvoidRoad}
      onFocusPart={roadInspector.focusPart}
      footer={
        <RoadCorrectionControls
          osmStatus={roadInspector.selection.osm.status}
          onRetryLookup={roadInspector.retryOsm}
          signedIn={!!user}
          own={
            roadInspector.selection.stretch.way && correctionHooks
              ? correctionHooks.correctionForWay(roadInspector.selection.stretch.way)
              : null
          }
          onReport={handleReportCorrection}
          onWithdraw={handleWithdrawCorrection}
          onSignIn={() => setCorrectSignupOpen(true)}
          showShoulder={!isRun && roadInspector.selection.stretch.comfort?.bikeSpace != null}
          shoulderAsk={!isRun && asksForShoulder(roadInspector.selection.stretch.comfort)}
        />
      }
      onZoom={() => {
        const line = roadInspector.selection?.road?.line ?? roadInspector.selection?.line;
        if (line && line.length >= 2) map.fitBounds(line);
      }}
    />
  ) : inspectStatusCard;
  // On desktop the road card has the right-hand column to itself. The route
  // cards (details, comfort check, limits, stress legend) step aside while
  // it's open and come back when it closes. Asking for one of them from the
  // top bar closes the road card and shows that card, so a toggle always
  // shows what it says.
  const roadCardOpen = roadInspectorCard != null;
  const showRouteCard = (setOpen: (open: boolean) => void, open: boolean) => {
    if (roadCardOpen) {
      roadInspector.clear();
      setOpen(true);
    } else {
      setOpen(!open);
    }
  };

  const speedProfile = useSpeedProfile();
  // Multi-day split (Phase 3 item 5): each day's ETA from its own start, at
  // the rider's pace, so fatigue resets overnight.
  const stageEta = useCallback<DayEta>(
    (p: ProfilePoint[]) => {
      if (p.length < 2) return null;
      try {
        return calculatePersonalizedETA({
          distanceKm: p[p.length - 1].distance_km,
          elevationProfile: p.map((x) => ({ distance: x.distance_km, elevation: x.elevation_m })),
          surfaceDistribution: surface.result?.summary.distribution,
          speedProfile: (speedProfile ?? undefined) as object | undefined,
          routeProfile,
          trainingGoal,
          thresholdPaceSec: runThresholdPaceSec,
        }) as ReturnType<DayEta>;
      } catch {
        return null;
      }
    },
    [surface.result, speedProfile, routeProfile, trainingGoal, runThresholdPaceSec],
  );
  // Elevation for the split: the analysed profile, else the route's own
  // elevations (an imported GPX carries them even when the lookup fails).
  const stageProfile = useMemo((): ProfilePoint[] | null => {
    if (analysis.elevationProfile && analysis.elevationProfile.length >= 2) return analysis.elevationProfile;
    const c = geometryForLayers?.coordinates as ReadonlyArray<readonly number[]> | undefined;
    if (!c || c.length < 2 || !c.every((p) => Number.isFinite(p[2]))) return null;
    const out: ProfilePoint[] = [{ distance_km: 0, elevation_m: c[0][2] }];
    let km = 0;
    for (let i = 1; i < c.length; i++) {
      km += haversineMeters(c[i - 1][1], c[i - 1][0], c[i][1], c[i][0]) / 1000;
      out.push({ distance_km: km, elevation_m: c[i][2] });
    }
    return out;
  }, [analysis.elevationProfile, geometryForLayers]);
  const stagePlan = useStagePlan({
    geometry: isRun ? null : geometryForLayers,
    profile: stageProfile,
    total_km: routeStats?.distance_km ?? 0,
    eta: stageEta,
    routeName,
  });
  const [selectedStageDay, setSelectedStageDay] = useState<number | null>(null);
  const stageDays = stagePlan.active ? stagePlan.days : [];
  const stageCoords = geometryForLayers?.coordinates ?? null;
  const stageBreakCoords = useMemo(
    () =>
      stageCoords
        ? stagePlan.breaks_km
            .map((km) => {
              const part = sliceLineByDistance(stageCoords, 0, km * 1000);
              return part[part.length - 1];
            })
            .filter((c): c is Coordinate => !!c)
        : [],
    [stageCoords, stagePlan.breaks_km],
  );
  const selectedDay = selectedStageDay != null ? stageDays[selectedStageDay] : null;
  const selectedDayLine = useMemo(
    () => (selectedDay && stageCoords ? sliceLineByDistance(stageCoords, selectedDay.start_km * 1000, selectedDay.end_km * 1000) : null),
    [selectedDay, stageCoords],
  );
  const stageBands = stageDays.length > 1 ? stageDays.map((d) => ({ start_km: d.start_km, end_km: d.end_km, label: `D${d.index + 1}` })) : null;
  const handleSelectStageDay = useCallback(
    (index: number | null) => {
      setSelectedStageDay(index);
      const d = index != null ? stagePlan.days[index] : null;
      if (d) fitRouteSlice(d.start_km * 1000, d.end_km * 1000);
    },
    [stagePlan.days, fitRouteSlice],
  );
  useEffect(() => {
    if (selectedStageDay != null && selectedStageDay >= stageDays.length) setSelectedStageDay(null);
  }, [selectedStageDay, stageDays.length]);

  // The map + its layers — shared by both layouts. Fills its container.
  // The rider's own edits to a route on the map. The first one retires the
  // desktop editing hint; adding the points that make the route doesn't.
  const noteRouteEdit = () => {
    if (hasRoute && !editHintSeen) setEditHintSeen(true);
  };
  const mapForView: typeof map = {
    ...map,
    handleMapClick: (coord) => {
      noteRouteEdit();
      return map.handleMapClick(coord);
    },
    handleWaypointDrag: (index, coord) => {
      noteRouteEdit();
      return map.handleWaypointDrag(index, coord);
    },
    handleAddWaypointAtClick: (coord, insertAt) => {
      noteRouteEdit();
      return map.handleAddWaypointAtClick(coord, insertAt);
    },
    handleRemoveWaypoint: (index) => {
      noteRouteEdit();
      return map.handleRemoveWaypoint(index);
    },
  };

  const mapElement = (
    <Map
      map={mapForView}
      routeGeometry={geometryForLayers}
      showRouteLine={
        !visibility.surface && !visibility.gradient && !(visibility.intervals && workoutCues)
      }
      waypoints={waypointsForMap}
      cursor="crosshair"
      mapStyle={basemapStyle}
      basemapId={basemapId}
      onBasemapChange={setBasemapId}
      userLocation={userLocation.coord}
      onGeolocate={userLocation.requestLocation}
      isLocating={userLocation.status === 'locating'}
      isImperial={isImperial}
      isMobile={isMobile}
      freehand={!snapToRoads}
      clipMode={clipMode}
      onClipClick={handleClipClick}
      clipHighlight={pendingClip?.highlightGeoJSON ?? null}
      onInspectLine={clipMode ? undefined : handleInspectLine}
      inspectHighlight={roadInspector.selection?.line ?? null}
      inspectRoadHighlight={roadInspector.selection?.road?.line ?? null}
      imageryLayerId={imageryOn ? MAPILLARY_IMAGE_LAYER_ID : null}
      onImageryClick={(imageId, coord) => {
        setImagerySelection({ imageId, coord });
        trackRb2('street_imagery_opened', {});
      }}
    >
      <ElevationHoverMarker geometry={geometryForLayers} />
      {discoverPreview && <DiscoverPreviewLayer polyline={discoverPreview} />}
      {stageDays.length > 1 && (
        <StageLayer days={stageDays} breakCoords={stageBreakCoords} selectedLine={selectedDayLine} />
      )}
      <MapillaryLayer
        visible={imageryOn}
        selected={imagerySelection}
        onClose={() => setImagerySelection(null)}
      />
      {pendingEditReview && (
        <EditGhostLayer geometry={pendingEditReview.previous.geometry} />
      )}
      {visibility.surface && (
        <SurfaceLayer geometry={geometryForLayers} result={surface.result} />
      )}
      {visibility.stress && !visibility.surface && (
        <TrafficStressLayer
          geometry={geometryForLayers}
          comfortValidation={isRun ? undefined : comfort.validation}
          result={stressResult}
        />
      )}
      {visibility.gradient && !visibility.surface && !visibility.stress && (
        <GradientLayer geometry={geometryForLayers} />
      )}
      {visibility.intervals && !visibility.surface && !visibility.stress && !visibility.gradient && (
        <IntervalsLayer geometry={geometryForLayers} cues={workoutCues} />
      )}
      {visibility.poi && (
        <POILayer
          poiResults={analysis.poiResults}
          activeLayers={analysis.activeLayers}
          onAddWaypoint={(coord) => void map.handleAddWaypointAtClick(coord)}
        />
      )}
      {visibility.bikeInfra && (
        <BikeInfraLayer
          bbox={viewportBbox}
          visible
          onLoadFailure={(failed) =>
            setOverlayError((prev) =>
              failed ? 'bike_infra_failed' : prev === 'bike_infra_failed' ? null : prev,
            )
          }
        />
      )}
      {visibility.familiar && (
        <FamiliarSegmentsLayer
          bbox={viewportBbox}
          visible
          onLoadFailure={(failed) =>
            setOverlayError((prev) =>
              failed ? 'familiar_segments_failed' : prev === 'familiar_segments_failed' ? null : prev,
            )
          }
        />
      )}
      {visibility.wind && weather.weather && geometryForLayers && (
        <WindArrowsLayer
          coordinates={geometryForLayers.coordinates}
          // With a planned start the bar uses the midway forecast; so do the arrows.
          windDegrees={(weather.timeline?.[1]?.weather ?? weather.weather).windDegrees}
          windSpeed={(weather.timeline?.[1]?.weather ?? weather.weather).windSpeed}
        />
      )}
    </Map>
  );

  // The rider's Strava speed profile personalizes the ETA (v1 parity). Shared
  // with AI generation's target-distance model via useSpeedProfile, so both
  // reason about the same pace; null until loaded.

  // Terrain-, surface- and (when available) rider-speed-adjusted ride time
  // (v1 parity) — better than the router's raw duration. Falls back to the raw
  // duration when no elevation profile is available yet.
  const personalizedEta = useMemo(() => {
    const dist = routeStats?.distance_km;
    const profile = analysis.elevationProfile;
    if (!dist || dist <= 0 || !profile || profile.length < 2) return null;
    try {
      return calculatePersonalizedETA({
        distanceKm: dist,
        elevationProfile: profile.map((p) => ({ distance: p.distance_km, elevation: p.elevation_m })),
        surfaceDistribution: surface.result?.summary.distribution,
        speedProfile: (speedProfile ?? undefined) as object | undefined,
        routeProfile,
        trainingGoal,
        thresholdPaceSec: runThresholdPaceSec,
      }) as { totalSeconds?: number };
    } catch {
      return null;
    }
  }, [routeStats?.distance_km, analysis.elevationProfile, surface.result, speedProfile, routeProfile, trainingGoal, runThresholdPaceSec]);
  rideEtaRef.current = personalizedEta?.totalSeconds && personalizedEta.totalSeconds > 0 ? personalizedEta.totalSeconds : null;

  // Best start time and loop direction for the wind (on demand; rides only).
  const handleReverseForWind = useCallback(() => map.handleReverseRoute(), [map]);
  const windPlanner = useWindPlanner(
    isRun ? null : geometryForLayers,
    rideEtaRef.current ?? routeStats?.duration_s ?? null,
    handleReverseForWind,
  );

  // How far the current route sits from what the rider asked for. Recomputed
  // from live stats rather than captured at generation, so the chip keeps
  // tracking while the route is reshaped by hand — the target is a budget,
  // not a one-shot check.
  const targetStatus = useMemo(() => {
    if (!routeTarget || !routeStats || routeStats.distance_km <= 0) return null;
    const achievedMinutes = personalizedEta?.totalSeconds
      ? personalizedEta.totalSeconds / 60
      : routeStats.duration_s
        ? routeStats.duration_s / 60
        : null;
    return describeTargetMiss(
      buildTargetAccuracy({
        targetMode: routeTarget.mode,
        targetDistanceKm: routeTarget.distanceKm,
        targetDurationMinutes: routeTarget.durationMinutes,
        achievedKm: routeStats.distance_km,
        achievedMinutes,
      }),
      { isImperial },
    );
  }, [routeTarget, routeStats, personalizedEta, isImperial]);

  // One-tap repair: hand the gap to the route coach as a normal chat edit,
  // so it goes through the same converging longer/shorter path.
  const handleFixTarget = useCallback(() => {
    if (!routeTarget) return;
    const onTime =
      routeTarget.mode === 'time' && typeof routeTarget.durationMinutes === 'number';
    const ask = onTime
      ? `Make this ride about ${Math.round(routeTarget.durationMinutes as number)} minutes.`
      : typeof routeTarget.distanceKm === 'number'
        ? `Make this route ${Math.round(routeTarget.distanceKm)} km.`
        : null;
    if (!ask) return;
    trackRb2('target_fix_requested', { mode: routeTarget.mode });
    // Make sure the rider can see the coach answering: the mobile chat is a
    // sheet tab, the desktop one a collapsible dock.
    if (isMobile) setMobileTab('chat');
    else setChatCollapsed(false);
    handleChatSubmit(ask);
  }, [routeTarget, isMobile, handleChatSubmit]);

  // Reusable v1 widgets surfaced in RB2 (after personalizedEta is computed).
  // A loop chosen in Quick loop is already in the store (handOffToBuilder):
  // fit the map and start a fresh edit history, as for a landing hand-off.
  const handleQuickLoopApplied = useCallback(
    (coords: Coordinate[]) => {
      if (coords.length) map.fitBounds(coords);
      clearCheckpoints();
      setPendingEditReview(null);
      setGenerateExpanded(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map],
  );
  const quickLoopStart: Coordinate | null = (userLocation.coord as Coordinate | null) ?? (viewportCenter as Coordinate | null) ?? null;
  const stageNode = (
    <StagePlanPanel
      plan={stagePlan}
      hasRoute={hasRoute}
      isImperial={isImperial}
      selectedDay={selectedStageDay}
      onSelectDay={handleSelectStageDay}
    />
  );

  const quickLoopNode = (
    <QuickLoopPanel
      start={quickLoopStart}
      startLabel={userLocation.coord ? 'your location' : 'the map centre'}
      comfortLevel={comfortLevel}
      isImperial={isImperial}
      onApplied={handleQuickLoopApplied}
      onComfortLevelChange={setRiderComfortLevel}
      hideHeading
    />
  );

  const roadPrefsNode = (
    <Box data-testid="rb2-road-prefs">
      <ComfortLevelPicker
        level={comfortLevel}
        onChange={(level) => {
          setRiderComfortLevel(level);
          trackRb2('comfort_level_changed', { level, from: 'road_prefs' });
        }}
      />
      <Box style={{ marginTop: 12 }}>
        <AvoidToggles />
      </Box>
      <Box style={{ marginTop: 14, paddingTop: 10, borderTop: `1px solid ${RB2.border}` }}>
        <UnstyledButton
          data-testid="rb2-road-prefs-settings-link"
          onClick={() => navigate('/settings')}
          style={{
            fontFamily: RB2_FONT.mono,
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.04em',
            color: RB2.textPrimary,
            textDecoration: 'underline',
            minHeight: 28,
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          Ride history &amp; familiarity settings →
        </UnstyledButton>
      </Box>
    </Box>
  );
  const raceDayGuideNode = raceType ? (
    <RaceDayGuide
      routeStats={routeStats}
      personalizedETA={personalizedEta}
      raceType={raceType}
      raceDate={raceDate}
      targetFinishMinutes={targetFinishMinutes}
      weatherData={weather.weather}
      useImperial={isImperial}
    />
  ) : null;

  // Save from the stats card: an already-saved route updates in place; an
  // unnamed one opens the Save modal (via the Routes flyout/tab) to get a name.
  const handleQuickSave = useCallback(async () => {
    if (persistence.savedRouteId) {
      const saved = await persistence.save();
      if (saved) handleSaved(saved.id);
      return;
    }
    if (isMobile) setMobileTab('route');
    else setRailOpenId('routes');
    setOpenSaveSignal((s) => s + 1);
  }, [persistence, isMobile, handleSaved]);

  const shownStats =
    hasRoute && routeStats
      ? {
          distance_km: routeStats.distance_km,
          elevation_gain_m: routeStats.elevation_gain_m,
          duration_s: personalizedEta?.totalSeconds ?? routeStats.duration_s,
        }
      : null;
  const saveState: 'saving' | 'unsaved' | 'saved' = persistence.isSaving
    ? 'saving'
    : hasUnsavedChanges
      ? 'unsaved'
      : 'saved';
  // The card's measurements. Save and Clear live elsewhere: the desktop top
  // bar and its ⋯ menu, the phone's bottom bar and ⋯ menu.
  const statsCardProps = {
    stats: shownStats,
    routeName,
    isImperial,
    surfaceSegments,
    surfaceCoordinates: geometryForLayers?.coordinates ?? null,
    stressSummary: stressResult?.summary ?? null,
    facilitySummary: stressResult?.facility ?? null,
    stressStatus: stress.status,
    onToggleStress: handleToggleStress,
    stressActive: visibility.stress,
    targetStatus,
    onFixTarget: targetStatus ? handleFixTarget : undefined,
    sport,
  };

  const comfortNode =
    hasRoute && !isRun ? (
      <Box
        data-testid="rb2-comfort-card"
        style={{
          background: 'var(--color-bg, #FFFFFF)',
          border: '1px solid var(--color-rule, #D6D6E0)',
          padding: '8px 10px',
        }}
      >
        <ComfortLevelPicker
          level={comfortLevel}
          onChange={(level) => {
            setRiderComfortLevel(level);
            trackRb2('comfort_level_changed', { level, from: 'comfort_card' });
          }}
        />
        <ComfortStrip
          validation={comfort.validation}
          loading={comfort.loading}
          units={isImperial ? 'mi' : 'km'}
          onSelectStretch={handleComfortStretch}
          onAskCoachFix={handleAskCoachFixComfort}
          compact={isMobile}
        />
      </Box>
    ) : null;

  // Hard limits (Phase 3 item 4): the applied AI route's checklist, hidden
  // once the rider reshapes it by hand (the geometry no longer matches).
  const aiLimitCheck = useRouteBuilderStore((s) => s.aiLimitCheck) as AiLimitCheck | null;
  const routeGeomKey = useMemo(
    () => (geometryForLayers?.coordinates?.length ? geometryKey(geometryForLayers.coordinates) : ''),
    [geometryForLayers],
  );
  // A route that missed a limit is shown, then asked about (LimitsMissCard
  // `shown`). The ask belongs to that route: it goes once the route changes.
  const limitMiss = generation.limitMiss;
  const missAskVisible =
    !!limitMiss?.closest.limits &&
    (!limitMiss.shown || geometryKey(limitMiss.closest.geometry) === routeGeomKey);
  const limitsResultNode =
    aiLimitCheck && aiLimitCheck.geomKey === routeGeomKey && !(missAskVisible && limitMiss?.shown) ? (
      <LimitsResultCard result={aiLimitCheck.result} offLimits={aiLimitCheck.offLimits} />
    ) : null;
  const limitsMissNode =
    missAskVisible && limitMiss?.closest.limits ? (
      <LimitsMissCard
        closest={limitMiss.closest.limits}
        comfortLoopEligible={limitMiss.comfortLoopEligible}
        comfortLoopStatus={generation.comfortLoopStatus}
        onShowClosest={generation.showClosest}
        onTryComfortLoop={() => void generation.tryComfortLoop()}
        onChangeLimits={() => formControl.current.expand()}
        shown={limitMiss.shown}
        comfortLevel={limitMiss.comfortLevel}
        onKeep={generation.dismissLimitMiss}
      />
    ) : null;

  const loadingMessage = editing.isApplying ? 'Applying edit…' : 'Updating route…';

  // Full generation gets the animated building overlay; quick operations
  // (chat edits, waypoint re-routes) keep the compact banner. Chat-driven
  // work reports through chatPhase (its paths never set the hook flags):
  // 'generating' → the animated overlay, geometry phases → banners.
  const chatPhaseMessage =
    chatPhase === 'rerouting'
      ? 'Rerouting…'
      : chatPhase === 'measuring'
        ? 'Measuring elevation…'
        : null;
  const loadingNode =
    generation.isGenerating || chatPhase === 'generating' ? (
      <RouteBuildingOverlay />
    ) : isLoading ? (
      <LoadingState message={loadingMessage} />
    ) : chatPhaseMessage ? (
      <LoadingState message={chatPhaseMessage} />
    ) : null;

  // The empty map's hand note goes at the first waypoint (it used to wait
  // for a line, and sat in the way of the second click); one point down, a
  // hint says what the next click does.
  const waypointCount = Array.isArray(waypoints) ? waypoints.length : 0;
  const quietMap = !hasRoute && !isLoading && !chatPhase && !arrivalCardNode && !clipMode;
  const mapPromptNode = !quietMap ? null : waypointCount === 0 ? (
    <EmptyState isGuest={!user} onDarkMap={onDarkMap} />
  ) : waypointCount === 1 ? (
    <FirstPointHint onDarkMap={onDarkMap} />
  ) : null;

  const mapStates = (
    <>
      {loadingNode}
      {error && <ErrorState message={error} onDismiss={dismissError} />}
      {arrivalCardNode}
      {arrivalPillNode}
    </>
  );

  // Guest daily generation cap — the signup prompt is the surface, not the
  // error banner. clearSuggestions resets the flag on dismiss.
  const guestCapModal = (
    <>
      <GuestSaveModal
        opened={generation.guestCapHit || chatGuestCap}
        onClose={() => {
          setChatGuestCap(false);
          generation.clearSuggestions();
        }}
        trigger="gen_cap"
      />
      <GuestSaveModal opened={correctSignupOpen} onClose={() => setCorrectSignupOpen(false)} trigger="correct" />
      <GuestSaveModal opened={discoverSignupOpen} onClose={() => setDiscoverSignupOpen(false)} trigger="discover" />
      <GuestSaveModal opened={coachSignupOpen} onClose={() => setCoachSignupOpen(false)} trigger="coach" />
      <AddToCollectionModal
        route={collectSavedRoute}
        onClose={() => setCollectSavedRoute(null)}
        loadMine={collections.loadMine}
        onAdd={collections.addRoute}
        onCreate={collections.save}
        error={collections.error}
      />
    </>
  );

  // ---- Desktop: rail + map(+elevation) + chat regions ----
  if (!isMobile) {
    // Six labelled groups (desktop audit Phase 3). Panels keep their own ids,
    // so the page still opens 'discover' or 'routes' directly.
    const railItems: RailItem[] = [
      {
        id: 'layers',
        label: 'Layers',
        icon: <StackIcon size={20} weight="duotone" />,
        badge:
          (visibility.surface ? 1 : 0) +
          (visibility.stress ? 1 : 0) +
          (visibility.gradient ? 1 : 0) +
          (visibility.wind ? 1 : 0) +
          (visibility.bikeInfra ? 1 : 0) +
          (visibility.familiar ? 1 : 0) +
          (visibility.poi ? 1 : 0),
        panel: (
          <>
            <LayerToggles
              visibility={visibility}
              onToggle={handleVisibilityToggle}
              onPoiLayerToggle={handlePoiLayerToggle}
              activePoiLayers={analysis.activeLayers}
              isMobile
              defaultExpanded
              hasRideHistory={hasRideHistory}
              isGuest={!user}
              hasWorkout={hasWorkout}
              sport={sport}
            />
            {visibility.gradient && hasRoute && (
              <Box style={{ marginTop: 10 }}>
                <GradientLegend isMobile />
              </Box>
            )}
            {visibility.stress && hasRoute && (
              <Box style={{ marginTop: 10 }}>
                <TrafficStressLegend
                  comfortValidation={isRun ? undefined : comfort.validation}
                  summary={stressResult?.summary ?? null}
                  isImperial={isImperial}
                  isMobile
                />
              </Box>
            )}
            {visibility.surface && hasRoute && (
              <Box style={{ marginTop: 10 }}>
                <SurfaceSummaryBar result={surface.result} status={surface.status} isMobile />
              </Box>
            )}
            {visibility.wind && hasRoute && (
              <Box style={{ marginTop: 10 }}>
                <WindLegend weather={weather} isMobile />
              </Box>
            )}
            {visibility.bikeInfra && (
              <Box style={{ marginTop: 10 }}>
                <BikeInfrastructureLegend visible />
              </Box>
            )}
            {/* Units moved here from the edit bar's ⋯ menu (2026-12). */}
            <Box style={{ marginTop: 14, paddingTop: 10, borderTop: `1px solid ${RB2.border}` }}>
              <UnitsToggle
                imperial={isImperial}
                onChange={(imperial) => void updateUnitsPreference(imperial ? 'imperial' : 'metric')}
              />
            </Box>
          </>
        ),
      },
      {
        id: 'plan',
        label: 'Plan',
        icon: <MapTrifold size={20} weight="duotone" />,
        badge: hasWorkout ? 1 : 0,
        children: [
          {
            id: 'search',
            label: 'Search',
            icon: <MagnifyingGlass size={20} weight="duotone" />,
            panel: <LocationSearch onFlyTo={map.flyTo} proximity={viewportCenter} />,
          },
          {
            id: 'discover',
            label: 'Discover',
            icon: <Compass size={20} weight="duotone" />,
            panel: discoverPanel,
          },
          {
            id: 'workout',
            label: 'Workout',
            icon: <Barbell size={20} weight="duotone" />,
            badge: hasWorkout ? 1 : 0,
            panel: (
              <WorkoutPickerPanel
                plannedWorkouts={upcomingPlanned.workouts}
                selectedWorkoutId={pickedWorkoutId}
                onSelect={handleSelectWorkout}
                onClear={handleClearWorkout}
              />
            ),
          },
        ],
      },
      {
        id: 'route',
        label: 'Route',
        icon: <Path size={20} weight="duotone" />,
        children: [
          {
            id: 'waypoints',
            label: 'Waypoints',
            icon: <MapPin size={20} weight="duotone" />,
            disabled: !hasRoute,
            badge: waypointsForMap.length,
            panel: (
              <WaypointListPanel
                waypoints={waypointsForMap}
                onRemove={(idx) => void map.handleRemoveWaypoint(idx)}
                onReorder={(from, to) => void map.handleReorderWaypoints(from, to)}
                isMobile
              />
            ),
          },
          {
            id: 'cues',
            label: 'Cues',
            icon: <Signpost size={20} weight="duotone" />,
            disabled: !hasRoute,
            panel: <CuesPanel cues={routeCues as RouteCueType[] | null} isImperial={isImperial} />,
          },
          {
            id: 'days',
            label: 'Days',
            icon: <CalendarDots size={20} weight="duotone" />,
            badge: stageDays.length > 1 ? stageDays.length : undefined,
            panel: stageNode,
          },
        ],
      },
      {
        id: 'rideday',
        label: isRun ? 'Run day' : 'Ride day',
        icon: <CloudSun size={20} weight="duotone" />,
        children: [
          {
            id: 'weather',
            label: 'Weather',
            icon: <CloudSun size={20} weight="duotone" />,
            disabled: !hasRoute,
            panel: <WeatherPanel weather={weather} isImperial={isImperial} windPlanner={isRun ? null : windPlanner} />,
          },
          {
            id: 'fuel',
            label: 'Fuel',
            icon: <ForkKnife size={20} weight="duotone" />,
            disabled: !hasRoute,
            panel: (
              <>
                <FuelPanel
                  durationMinutes={(routeStats?.duration_s ?? 0) / 60}
                  elevationGainMeters={routeStats?.elevation_gain_m ?? 0}
                  weather={weather.weather}
                  isImperial={isImperial}
                />
                <Box style={{ marginTop: 12 }}>
                  <RaceDetailsCard />
                </Box>
                {raceDayGuideNode && <Box style={{ marginTop: 12 }}>{raceDayGuideNode}</Box>}
              </>
            ),
          },
        ],
      },
      {
        id: 'roadprefs',
        label: 'Road prefs',
        icon: <SlidersHorizontal size={20} weight="duotone" />,
        panel: roadPrefsNode,
      },
      {
        // Always enabled: Load and Import GPX are entry points that work with
        // no current route (Save/Export disable themselves inside the panel).
        id: 'routes',
        label: 'Routes',
        icon: <FolderOpen size={20} weight="duotone" />,
        panel: (
          <RouteActionsPanel
            persistence={persistence}
            defaultName={routeName}
            defaultDescription={routeDescription}
            hasRoute={hasRoute}
            onSaved={handleSaved}
            onLoaded={handleLoaded}
            onImported={(coords) => map.fitBounds(coords)}
            openSaveSignal={openSaveSignal}
            onSaveSignalConsumed={() => setOpenSaveSignal(0)}
            isMobile
            comfortPasses={!!comfort.validation?.passes}
            onAddToCollection={setCollectSavedRoute}
          />
        ),
      },
    ];

    return (
      <AppShell fullWidth>
        {guestCapModal}
        <Box
          data-testid="rb2-page"
          style={{
            position: 'relative',
            width: '100%',
            // Account for the 60px AppShell header + 3px retro stripe.
            height: 'calc(100dvh - 63px)',
            backgroundColor: RB2.bgBase,
            overflow: 'hidden',
          }}
        >
          <RB2DesktopLayout
            left={
              <ControlRail
                items={isRun ? withoutRailPanels(railItems, RIDE_ONLY_RAIL_IDS) : railItems}
                openId={railOpenId}
                onOpenChange={setRailOpenId}
                floating={narrowDesktop}
              />
            }
            topBar={
              // One bar across the top of the map: editing tools on the left,
              // the route in one line with Save on the right. Under it, cards
              // that come and go: what the left tools are telling you, and on
              // the right what the summary opened, the road inspector and the
              // traffic legend. Both columns stop at the map's bottom edge and
              // scroll, and the right one stays clear of the map buttons.
              <Box style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%', minHeight: 0 }}>
                <Box {...{ [MAP_INSET_ATTR]: 'top' }} style={{ flexShrink: 0, pointerEvents: 'none' }}>
                  <MobileEditBar
                    variant="desktop"
                    canUndo={history.canUndo}
                    canRedo={history.canRedo}
                    onUndo={history.undo}
                    onRedo={history.redo}
                    snapEnabled={snapToRoads}
                    onSetSnap={handleSetSnap}
                    routeProfile={routeProfile}
                    onChangeProfile={handleChangeProfile}
                    onReverse={() => void map.handleReverseRoute()}
                    canReverse={waypointsForMap.length >= 2}
                    onCloseLoop={handleCloseLoop}
                    canCloseLoop={canCloseLoop}
                    onOutAndBack={handleOutAndBack}
                    canOutAndBack={canOutAndBack}
                    onToggleClipMode={hasRoute ? handleToggleClipMode : undefined}
                    clipMode={clipMode}
                    onToggleStress={hasRoute && !isRun ? handleToggleStress : undefined}
                    stressActive={visibility.stress}
                    unitsImperial={isImperial}
                    onToggleUnits={() => void updateUnitsPreference(isImperial ? 'metric' : 'imperial')}
                    onClear={handleClearRoute}
                    canClear={canClearMap}
                    trailing={
                      shownStats ? (
                        <DesktopRouteSummary
                          stats={shownStats}
                          isImperial={isImperial}
                          sport={sport}
                          detailsOpen={statsDetailsOpen && !roadCardOpen}
                          onToggleDetails={() => showRouteCard(setStatsDetailsOpen, statsDetailsOpen)}
                          targetStatus={targetStatus}
                          onFixTarget={targetStatus ? handleFixTarget : undefined}
                          comfort={hasRoute && !isRun ? { validation: comfort.validation, loading: comfort.loading } : null}
                          comfortOpen={comfortOpen && !roadCardOpen}
                          onToggleComfort={() => showRouteCard(setComfortOpen, comfortOpen)}
                          onSave={() => void handleQuickSave()}
                          saveState={saveState}
                          onDarkMap={onDarkMap}
                        />
                      ) : null
                    }
                  />
                </Box>
                <Box style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <Box
                    data-testid="rb2-desktop-cards-left"
                    // A fitted route lands below the hint and cards here too.
                    {...{ [MAP_INSET_ATTR]: 'top' }}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: 8,
                      minWidth: 0,
                      maxHeight: '100%',
                      overflowY: 'auto',
                    }}
                  >
                    {clearedRoute && <RouteClearedToast onUndo={handleUndoClear} onDarkMap={onDarkMap} />}
                    {limitsMissNode && (
                      <Box style={{ width: 360, maxWidth: '100%', pointerEvents: 'auto' }}>{limitsMissNode}</Box>
                    )}
                    {clipMode && pendingClip && (
                      <Box style={{ pointerEvents: 'auto' }}>
                        <ClipConfirmCard
                          stats={pendingClip.stats}
                          isImperial={isImperial}
                          busy={clipBusy}
                          onConfirm={handleConfirmClip}
                          onCancel={handleCancelClip}
                        />
                      </Box>
                    )}
                    {!clipMode && pendingEditReview && (
                      <Box style={{ pointerEvents: 'auto' }}>
                        <EditReviewCard
                          previous={pendingEditReview.previous.stats}
                          next={pendingEditReview.next}
                          partial={pendingEditReview.partial}
                          isImperial={isImperial}
                          busy={chat.isProcessing}
                          onKeep={handleKeepEdit}
                          onRevert={handleRevertEdit}
                        />
                      </Box>
                    )}
                    {clipMode && !pendingClip && <ClipHint onDone={handleToggleClipMode} />}
                    {/* Read-only; lets the pointer through to the map. Freehand is
                        named for as long as it's on; the gestures once there's a
                        route, until the rider's first edit to one. Before that the
                        empty-map card does the teaching. */}
                    {!clipMode &&
                      !isLoading &&
                      !chatPhase &&
                      !pendingEditReview &&
                      (!snapToRoads || (hasRoute && !editHintSeen)) && (
                        <ClickToPlaceHint snapEnabled={snapToRoads} hasRoute={hasRoute} />
                      )}
                  </Box>
                  {mapPromptNode && (
                    // Centred in the space the two card columns leave, in
                    // flow, so it can't land on a card.
                    <Box
                      data-testid="rb2-map-prompt"
                      style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'center', paddingTop: 14 }}
                    >
                      {mapPromptNode}
                    </Box>
                  )}
                  <Box
                    data-testid="rb2-desktop-cards-right"
                    style={{
                      marginLeft: 'auto',
                      // Clear of the map buttons in the bottom-right corner.
                      marginRight: 44,
                      // The column's height is the map's, so the road card
                      // can size to it rather than to the window.
                      alignSelf: 'stretch',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: 8,
                      minWidth: 0,
                      minHeight: 0,
                      overflowY: roadCardOpen ? 'hidden' : 'auto',
                    }}
                  >
                    {roadCardOpen ? (
                      // One road, close up: alone in the column, so all of it
                      // (corrections included) is in view. It scrolls only
                      // when the map is shorter than the card.
                      <Box style={{ pointerEvents: 'auto', maxWidth: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                        {roadInspectorCard}
                      </Box>
                    ) : (
                      <>
                        {shownStats && statsDetailsOpen && (
                          <Box style={{ pointerEvents: 'auto', maxWidth: '100%' }}>
                            <StatsOverlay {...statsCardProps} />
                          </Box>
                        )}
                        {limitsResultNode && <Box style={{ pointerEvents: 'auto', maxWidth: '100%' }}>{limitsResultNode}</Box>}
                        {comfortNode && comfortOpen && (
                          <Box style={{ pointerEvents: 'auto', width: 360, maxWidth: '100%' }}>{comfortNode}</Box>
                        )}
                        {visibility.stress && hasRoute && (
                          <Box style={{ pointerEvents: 'auto', maxWidth: '100%' }}>
                            <TrafficStressLegend
                              comfortValidation={isRun ? undefined : comfort.validation}
                              summary={stressResult?.summary ?? null}
                              isImperial={isImperial}
                            />
                          </Box>
                        )}
                      </>
                    )}
                  </Box>
                </Box>
              </Box>
            }
            mapArea={
              <>
                {mapElement}
                {mapStates}
              </>
            }
            elevation={
              hasRoute || hasWorkout ? (
                <>
                  {hasWorkout && (
                    <Box style={{ padding: '8px 12px 0' }}>
                      <WorkoutOverlayLegend
                        workoutName={workoutName}
                        cues={visibleCues}
                        shapedAs={workoutIsInferred ? attachedWorkout?.name ?? null : null}
                      />
                    </Box>
                  )}
                  {hasRoute && (
                    <ElevationDock
                      profile={analysis.elevationProfile}
                      collapsed={elevationCollapsed}
                      onCollapsedChange={setElevationCollapsed}
                      onHoverKm={setElevationHoverKm}
                      isImperial={isImperial}
                      cues={visibleCues}
                      onSelectClimb={handleSelectClimb}
                      onSelectRange={handleSelectRange}
                      onInspectKm={handleInspectKm}
                      bands={stageBands}
                    />
                  )}
                </>
              ) : undefined
            }
            chat={
              <ChatDock
                collapsed={chatCollapsed}
                onCollapsedChange={setChatCollapsed}
                messages={chat.messages}
                isProcessing={chat.isProcessing}
                exampleHint={EXAMPLE_PHRASES}
                showAfterRefuseHint={chat.showAfterRefuseHint}
                onSubmit={handleChatSubmit}
                onSelectOption={handleSelectRouteOption}
                isImperial={isImperial}
                planAware={planAware}
                onPlanAwareChange={handlePlanAwareChange}
                autoFocus
                personaName={personaDisplayName(coach.persona)}
                // The coach's voice is a chat setting, so its picker sits in the
                // chat's title bar (as on phones), not over the map.
                headerExtra={<PersonaDropdown persona={coach.persona} onChange={onPersonaChange} compact />}
                processingPhase={chatPhase}
                quickActions={hasRouteForChat ? QUICK_EDIT_CHIPS : undefined}
                onRetry={handleChatSubmit}
                onAction={(id, action) => void handleChatAction(id, action)}
                hydrated={chat.hydrated}
                header={
                  <GenerateBar
                    key={`gen-${pickedWorkoutId ?? 'none'}-${seedNonce}`}
                    generation={generation}
                    defaultStart={userLocation.coord}
                    locationStatus={userLocation.status}
                    viewportCenter={viewportCenter}
                    expanded={generateExpanded}
                    onExpandedChange={setGenerateExpanded}
                    isImperial={isImperial}
                    formSeed={formSeed}
                    activeRouteProfile={hasRouteForChat ? routeProfile : null}
                    quickLoop={quickLoopNode}
                  />
                }
              />
            }
          />
        </Box>
      </AppShell>
    );
  }

  // ---- Mobile: map-first — one edit row on top, a stats bar + tool sheet below ----
  // AppShell's mobile nav is fixed over the bottom 64px, and this page used to
  // run underneath it: the whole tool strip was hidden there. The page now
  // ends where the nav begins (header 60px + nav 64px).
  const activeLayerCount =
    (visibility.surface ? 1 : 0) +
    (visibility.stress ? 1 : 0) +
    (visibility.gradient ? 1 : 0) +
    (visibility.wind ? 1 : 0) +
    (visibility.bikeInfra ? 1 : 0) +
    (visibility.familiar ? 1 : 0) +
    (visibility.poi ? 1 : 0);

  const cardStyle = {
    backgroundColor: RB2.cardBg,
    border: `1px solid ${RB2.border}`,
    padding: '10px 12px',
    boxShadow: RB2.shadowCard,
  };

  // Build and Discover share a tab: a switch in the sheet header moves between
  // planning a new route and picking an existing one.
  const buildSwitch = (
    <SegmentedControl
      data-testid="rb2-mobile-build-switch"
      size="xs"
      radius={0}
      value={mobileTab === 'discover' ? 'discover' : 'build'}
      onChange={(v) => setMobileTab(v)}
      data={[
        { value: 'build', label: 'New' },
        { value: 'discover', label: 'Discover' },
      ]}
    />
  );

  const mobileTabs: MobileSheetTab[] = [
    {
      id: 'build',
      label: 'Build',
      icon: <PencilSimpleLine size={18} />,
      headerExtra: buildSwitch,
      content: (
        <>
          {limitsMissNode && <Box style={cardStyle}>{limitsMissNode}</Box>}
          <Box style={cardStyle}>
            <LocationSearch onFlyTo={map.flyTo} proximity={viewportCenter} />
          </Box>
          <FormPanel
            key={`form-${pickedWorkoutId ?? 'none'}-${seedNonce}`}
            ref={formPanelRef}
            generation={generation}
            defaultStart={userLocation.coord}
            locationStatus={userLocation.status}
            viewportCenter={viewportCenter}
            isMobile
            isImperial={isImperial}
            formSeed={formSeed}
            defaultExpanded={hasWorkout || arrivalChoseNew}
            activeRouteProfile={hasRouteForChat ? routeProfile : null}
            quickLoop={quickLoopNode}
          />
          <Box style={cardStyle}>
            <WorkoutPickerPanel
              plannedWorkouts={upcomingPlanned.workouts}
              selectedWorkoutId={pickedWorkoutId}
              onSelect={handleSelectWorkout}
              onClear={handleClearWorkout}
              isMobile
            />
          </Box>
          {!isRun && <Box style={cardStyle}>{roadPrefsNode}</Box>}
        </>
      ),
    },
    {
      id: 'discover',
      parentId: 'build',
      label: 'Build',
      headerExtra: buildSwitch,
      content: discoverPanel,
    },
    {
      id: 'layers',
      label: 'Layers',
      icon: <StackIcon size={18} weight="duotone" />,
      badge: activeLayerCount,
      // Half height: the map stays in view to show what a toggle did.
      size: 'half',
      content: (
        <>
          <LayerToggles
            visibility={visibility}
            onToggle={handleVisibilityToggle}
            onPoiLayerToggle={handlePoiLayerToggle}
            activePoiLayers={analysis.activeLayers}
            isMobile
            hideHeader
            hasRideHistory={hasRideHistory}
            isGuest={!user}
            hasWorkout={hasWorkout}
            sport={sport}
          />
          {hasWorkout && (
            <WorkoutOverlayLegend
              workoutName={workoutName}
              cues={visibleCues}
              shapedAs={workoutIsInferred ? attachedWorkout?.name ?? null : null}
              isMobile
            />
          )}
          {visibility.gradient && hasRoute && <GradientLegend isMobile />}
          {visibility.stress && hasRoute && (
            <TrafficStressLegend
              comfortValidation={isRun ? undefined : comfort.validation}
              summary={stressResult?.summary ?? null}
              isImperial={isImperial}
              isMobile
            />
          )}
          {visibility.surface && hasRoute && (
            <SurfaceSummaryBar result={surface.result} status={surface.status} isMobile />
          )}
          {visibility.wind && hasRoute && <WindLegend weather={weather} isMobile />}
          {visibility.bikeInfra && <BikeInfrastructureLegend visible />}
        </>
      ),
    },
    {
      // Everything about the route on the map: the full stats card, the
      // climb profile, checks, save/export, then the ride-day planning.
      id: 'route',
      label: 'Route',
      icon: <Path size={18} />,
      content: (
        <>
          {shownStats && <StatsOverlay {...statsCardProps} />}
          {hasRoute && (
            <ElevationPanel
              profile={analysis.elevationProfile}
              isMobile
              onHoverKm={setElevationHoverKm}
              isImperial={isImperial}
              cues={visibleCues}
              onSelectClimb={handleSelectClimb}
              onSelectRange={handleSelectRange}
              onInspectKm={handleInspectKm}
              bands={stageBands}
            />
          )}
          {hasRoute && limitsResultNode && <Box style={cardStyle}>{limitsResultNode}</Box>}
          {comfortNode && <Box style={cardStyle}>{comfortNode}</Box>}
          <RouteActionsPanel
            persistence={persistence}
            defaultName={routeName}
            defaultDescription={routeDescription}
            hasRoute={hasRoute}
            onSaved={handleSaved}
            onLoaded={handleLoaded}
            onImported={(coords) => map.fitBounds(coords)}
            openSaveSignal={openSaveSignal}
            onSaveSignalConsumed={() => setOpenSaveSignal(0)}
            isMobile
            comfortPasses={!!comfort.validation?.passes}
            onAddToCollection={setCollectSavedRoute}
          />
          {hasRoute ? (
            <>
              <Box style={cardStyle}>
                <WeatherPanel weather={weather} isImperial={isImperial} windPlanner={isRun ? null : windPlanner} />
              </Box>
              {!isRun && (
                <Box style={cardStyle}>
                  <FuelPanel
                    durationMinutes={(routeStats?.duration_s ?? 0) / 60}
                    elevationGainMeters={routeStats?.elevation_gain_m ?? 0}
                    weather={weather.weather}
                    isImperial={isImperial}
                  />
                </Box>
              )}
              {!!routeCues?.length && (
                <Box style={cardStyle}>
                  <CuesPanel cues={routeCues as RouteCueType[] | null} isImperial={isImperial} />
                </Box>
              )}
              {!isRun && <Box style={cardStyle}>{stageNode}</Box>}
              <Box style={cardStyle}>
                <RaceDetailsCard />
              </Box>
              {raceDayGuideNode && <Box style={cardStyle}>{raceDayGuideNode}</Box>}
            </>
          ) : (
            <Text
              style={{
                fontFamily: RB2_FONT.body,
                fontSize: 13,
                color: RB2.textTertiary,
                textAlign: 'center',
                padding: '16px 8px',
              }}
            >
              {isRun
                ? 'Build a route to see its climbs and weather.'
                : 'Build a route to see its climbs, weather, fueling and tire pressure.'}
            </Text>
          )}
        </>
      ),
    },
    {
      id: 'chat',
      label: 'Chat',
      icon: <ChatCircleDots size={18} />,
      badge: chatUnread,
      fillContent: true,
      // The coach's voice is a chat setting, so its picker lives here rather
      // than taking half of the edit row over the map.
      headerExtra: <PersonaDropdown persona={coach.persona} onChange={onPersonaChange} compact />,
      content: (
        <ChatBody
          fillHeight
          compact
          messages={chat.messages}
          isProcessing={chat.isProcessing}
          exampleHint={EXAMPLE_PHRASES}
          showAfterRefuseHint={chat.showAfterRefuseHint}
          onSubmit={handleChatSubmit}
          onSelectOption={handleSelectRouteOption}
          isImperial={isImperial}
          planAware={planAware}
          onPlanAwareChange={handlePlanAwareChange}
          personaName={personaDisplayName(coach.persona)}
          processingPhase={chatPhase}
          quickActions={hasRouteForChat ? QUICK_EDIT_CHIPS : undefined}
          onRetry={handleChatSubmit}
          onAction={(id, action) => void handleChatAction(id, action)}
          hydrated={chat.hydrated}
        />
      ),
    },
  ];

  // The peek grows to carry the elevation sparkline once there's a profile;
  // map overlays follow through the bar-height CSS variable on the page.
  const peekHeight = peekHasProfile(shownStats, stageProfile) ? MOBILE_PEEK_PROFILE_HEIGHT : MOBILE_PEEK_HEIGHT;
  const peekNode = (
    <MobileRoutePeek
      stats={shownStats}
      profile={stageProfile}
      routeName={routeName}
      isImperial={isImperial}
      sport={sport}
      saveState={saveState}
      onSave={() => void handleQuickSave()}
      targetStatus={targetStatus}
      onOpenDetails={() => setMobileTab('route')}
      onPlan={() => {
        trackRb2('mobile_plan_opened', {});
        setMobileTab('build');
      }}
    />
  );

  return (
    <AppShell fullWidth>
      {guestCapModal}
      <Box
        data-testid="rb2-page"
        style={{
          position: 'relative',
          width: '100%',
          height: 'calc(100dvh - 60px - 64px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))',
          backgroundColor: RB2.bgBase,
          overflow: 'hidden',
          [MOBILE_BAR_VAR]: `${peekHeight + MOBILE_TABS_HEIGHT}px`,
        } as CSSProperties}
      >
        <Box style={{ position: 'absolute', inset: 0 }}>{mapElement}</Box>
        {roadInspectorCard && (
          <Box
            style={{ position: 'absolute', left: 8, right: 8, bottom: mobileBarBottom(), zIndex: 40 }}
          >
            {roadInspectorCard}
          </Box>
        )}

        {/* Edit row + transient cards — taps in the gaps reach the map. */}
        <Box
          {...{ [MAP_INSET_ATTR]: 'top' }}
          style={{
            position: 'absolute',
            top: 8,
            left: 8,
            right: 8,
            zIndex: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            pointerEvents: 'none',
          }}
        >
          <MobileEditBar
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            onUndo={history.undo}
            onRedo={history.redo}
            snapEnabled={snapToRoads}
            onSetSnap={handleSetSnap}
            routeProfile={routeProfile}
            onChangeProfile={handleChangeProfile}
            onReverse={() => void map.handleReverseRoute()}
            canReverse={waypointsForMap.length >= 2}
            onCloseLoop={handleCloseLoop}
            canCloseLoop={canCloseLoop}
            onOutAndBack={handleOutAndBack}
            canOutAndBack={canOutAndBack}
            onToggleClipMode={hasRoute ? handleToggleClipMode : undefined}
            clipMode={clipMode}
            onToggleStress={hasRoute && !isRun ? handleToggleStress : undefined}
            stressActive={visibility.stress}
            unitsImperial={isImperial}
            onToggleUnits={() => void updateUnitsPreference(isImperial ? 'metric' : 'imperial')}
            onClear={handleClearRoute}
            canClear={canClearMap}
          />
          {clearedRoute && (
            <Box style={{ alignSelf: 'flex-start' }}>
              <RouteClearedToast onUndo={handleUndoClear} onDarkMap={onDarkMap} />
            </Box>
          )}
          {clipMode && pendingClip && (
            <Box style={{ pointerEvents: 'auto', alignSelf: 'flex-start' }}>
              <ClipConfirmCard
                stats={pendingClip.stats}
                isImperial={isImperial}
                busy={clipBusy}
                onConfirm={handleConfirmClip}
                onCancel={handleCancelClip}
              />
            </Box>
          )}
          {!clipMode && pendingEditReview && (
            <Box style={{ pointerEvents: 'auto', alignSelf: 'flex-start' }}>
              <EditReviewCard
                previous={pendingEditReview.previous.stats}
                next={pendingEditReview.next}
                partial={pendingEditReview.partial}
                isImperial={isImperial}
                busy={chat.isProcessing}
                onKeep={handleKeepEdit}
                onRevert={handleRevertEdit}
              />
            </Box>
          )}
          {clipMode && !pendingClip && (
            <Box style={{ pointerEvents: 'auto', alignSelf: 'stretch' }}>
              <ClipHint isMobile onDone={handleToggleClipMode} />
            </Box>
          )}
          {!clipMode && !isLoading && !chatPhase && !pendingEditReview && (
            <MobileHint freehand={!snapToRoads} hasRoute={hasRoute} />
          )}
        </Box>

        <MobileControlSheet
          tabs={mobileTabs}
          activeId={mobileTab}
          onActiveChange={setMobileTab}
          peek={peekNode}
          peekHeight={peekHeight}
          notice={error ? <ErrorState message={error} onDismiss={dismissError} inline /> : null}
        />

        {arrivalCardNode}
        {arrivalPillNode}
        {loadingNode}
      </Box>
    </AppShell>
  );
}

/**
 * Map a raw `lastError` reason (from the hooks) to human-readable copy for the
 * on-map ErrorState. Unknown values pass through when they read like copy the
 * hooks wrote for the user; messages that look like technical noise (network
 * stack text, HTTP codes, exception names) get generic copy instead — the raw
 * message still lands in the console for debugging.
 */
const TECHNICAL_ERROR_RE =
  /(TypeError|ReferenceError|SyntaxError|NetworkError|Failed to fetch|Load failed|status(?: code)? \d{3}|HTTP \d{3}|\b[45]\d{2}\b|api[_ ]?key|access[_ ]?token|\bundefined\b|\bnull\b|timed? ?out|abort(?:ed|Error)|ECONN|JSON)/i;

function friendlyRouteError(raw: string): string {
  const KNOWN: Record<string, string> = {
    routing_failed:
      "Couldn't route through there — try moving a point, or switch the routing profile.",
    no_current_route: 'No route yet — generate or draw one first.',
    'no current route': 'No route yet — generate or draw one first.',
    no_route: 'No route yet — generate or draw one first.',
    chat_translation_unavailable: "I couldn't act on that one — try rephrasing it.",
    'No route to save': 'Draw or generate a route before saving.',
    'No route to send': 'Draw or generate a route before sending it to your device.',
    'No route to export': 'Draw or generate a route before exporting.',
    context_missing: 'Sign in to use the coach.',
    not_authenticated: 'Sign in to use the coach.',
    clip_failed: "Couldn't reroute around that section — the route is unchanged. Try a smaller clip.",
    bike_infra_failed: "Couldn't load bike infrastructure right now — try toggling the layer again.",
    familiar_segments_failed:
      "Couldn't load your familiar roads right now — try toggling the layer again.",
  };
  const known = KNOWN[raw];
  if (known) return known;
  if (raw.length > 160 || TECHNICAL_ERROR_RE.test(raw)) {
    console.warn('[rb2] unmapped error shown generically:', raw);
    return 'Something went wrong — please try again.';
  }
  return raw;
}

/** Clip mode's instruction, with the way out (Done). */
function ClipHint({ isMobile = false, onDone }: { isMobile?: boolean; onDone?: () => void }) {
  return (
    <Box
      data-testid="rb2-clip-hint"
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
        padding: onDone ? '0 0 0 10px' : '6px 10px',
        maxWidth: isMobile ? '100%' : 360,
        pointerEvents: onDone ? 'auto' : 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <Text
        style={{
          flex: 1,
          fontFamily: RB2_FONT.mono,
          fontSize: 11,
          color: RB2.textSecondary,
          letterSpacing: '0.02em',
          textAlign: onDone ? 'left' : 'center',
        }}
      >
        {isMobile ? 'Tap a spur to clip it off' : 'Click a spur to clip it off'}
      </Text>
      {onDone && (
        <UnstyledButton
          data-testid="rb2-clip-done"
          onClick={onDone}
          style={{
            height: isMobile ? 44 : 32,
            padding: '0 14px',
            fontFamily: RB2_FONT.mono,
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: RB2.textPrimary,
            borderLeft: `1px solid ${RB2.border}`,
          }}
        >
          Done
        </UnstyledButton>
      )}
    </Box>
  );
}

/**
 * Desktop on-map hint. Before a route exists it teaches the first click; once
 * a route exists it names the reshape / remove gestures (the cursor stays a
 * crosshair throughout). The page hides both after the rider's first edit to
 * a route. Freehand says so for as long as it's on, with the way back.
 */
function ClickToPlaceHint({ snapEnabled, hasRoute }: { snapEnabled: boolean; hasRoute?: boolean }) {
  const copy = !snapEnabled
    ? 'Freehand: straight lines between points · pick a road type on the FREEHAND chip to snap to roads'
    : hasRoute
      ? 'Drag the line to reshape · drag a point to move · right-click a point to remove'
      : 'Click the map to drop waypoints — snapped to roads';
  return (
    <Box
      data-testid="rb2-click-to-place-hint"
      data-freehand={!snapEnabled || undefined}
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        borderLeft: !snapEnabled ? `3px solid ${SIGNAL_FILL}` : `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
        padding: '6px 10px',
        maxWidth: 360,
        pointerEvents: 'none',
      }}
    >
      <Text
        style={{
          fontFamily: RB2_FONT.mono,
          fontSize: 11,
          color: hasRoute && snapEnabled ? RB2.textTertiary : RB2.textSecondary,
          letterSpacing: '0.02em',
          textAlign: 'center',
        }}
      >
        {copy}
      </Text>
    </Box>
  );
}

const SIGNAL_FILL = 'var(--color-signal, #FF3DB8)';
/** How long Start over offers Undo. */
export const CLEARED_TOAST_MS = 8000;
/**
 * What Start over wipes that the history stack doesn't bring back (it
 * restores geometry, waypoints, stats and name). Keys of the store's
 * CLEARED_ROUTE; AI suggestions stay gone, as the generation cards do.
 */
const CLEAR_RESTORE_KEYS = [
  'routeDescription',
  'routeCues',
  'aiLimitCheck',
  'stagePlan',
  'routingSource',
  'routeOrigin',
  'explicitDistanceKm',
  'routeTarget',
  'selectedWorkoutId',
  'raceType',
  'raceDate',
  'targetFinishMinutes',
  'builderMode',
  'snapToRoads',
] as const;
interface ClearedRouteSnapshot {
  extras: Record<string, unknown>;
  savedGeometry: unknown;
}
/** Set after the rider's first edit to a route on desktop; the hint stays hidden. */
export const DESKTOP_EDIT_HINT_KEY = 'rb2.desktopEditHintSeen.v1';
/** Below this window width the desktop chat starts closed and rail panels float. */
export const NARROW_DESKTOP_PX = 1200;
/** Below this window height the desktop elevation dock starts collapsed. */
export const SHORT_DESKTOP_PX = 760;
function isNarrowDesktop(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < NARROW_DESKTOP_PX;
}
function isShortDesktop(): boolean {
  return typeof window !== 'undefined' && window.innerHeight < SHORT_DESKTOP_PX;
}
/**
 * Set once the rider closes the phone editing hint. v2 added reshaping the
 * line, so riders who closed the first hint see it once more.
 */
export const MOBILE_EDIT_HINT_KEY = 'rb2.mobileEditHintDismissed.v2';

/**
 * The phone's on-map hint, in touch words. Freehand is announced for as long
 * as it's on (the rider who prompted this couldn't tell why their route was a
 * straight line). The editing gestures show once a route exists, until closed.
 * Before a route exists the bottom bar does the teaching.
 */
function MobileHint({ freehand, hasRoute }: { freehand: boolean; hasRoute: boolean }) {
  const [dismissed, setDismissed] = useLocalStorage<boolean>({
    key: MOBILE_EDIT_HINT_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  const text = (copy: string) => (
    <Text
      style={{
        flex: 1,
        fontFamily: RB2_FONT.mono,
        fontSize: 11,
        lineHeight: 1.4,
        color: RB2.textSecondary,
        letterSpacing: '0.02em',
        padding: '6px 0',
      }}
    >
      {copy}
    </Text>
  );
  if (freehand) {
    return (
      <Box
        data-testid="rb2-freehand-hint"
        style={{
          alignSelf: 'stretch',
          backgroundColor: RB2.cardBg,
          border: `1px solid ${RB2.border}`,
          borderLeft: `3px solid ${SIGNAL_FILL}`,
          boxShadow: RB2.shadowCard,
          padding: '0 10px',
          pointerEvents: 'none',
        }}
      >
        {text('Freehand: straight lines between points. Tap FREEHAND to snap to roads.')}
      </Box>
    );
  }
  if (!hasRoute || dismissed) return null;
  return (
    <Box
      data-testid="rb2-mobile-edit-hint"
      style={{
        alignSelf: 'stretch',
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
        paddingLeft: 10,
        display: 'flex',
        alignItems: 'center',
        pointerEvents: 'auto',
      }}
    >
      {text('Tap to add a point · drag a point to move it · long-press a point to remove it · hold the line, then drag to reshape')}
      <UnstyledButton
        data-testid="rb2-mobile-edit-hint-close"
        aria-label="Hide this tip"
        onClick={() => setDismissed(true)}
        style={{ width: 40, height: 40, minHeight: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
      >
        <X size={14} color={RB2.textTertiary} />
      </UnstyledButton>
    </Box>
  );
}
