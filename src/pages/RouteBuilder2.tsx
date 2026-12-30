/**
 * RouteBuilder2 — Map-dominant route builder page coordinator.
 *
 * Domain state & side-effects live in `src/features/route-builder-v2/hooks/`
 * (`useWorkoutArrival`, `useRouteCoachController`, `useRouteClipAndClear`,
 * `useRouteEnrichment`, `useDiscoverRoutes`, `useRoadInspectionAndComfort`).
 * Desktop rail, mobile sheet tabs, and on-map hints live in
 * `src/features/route-builder-v2/components/`.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Box, UnstyledButton } from '@mantine/core';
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
  StatsOverlay,
  TrafficStressLegend,
  PersonaDropdown,
  personaDisplayName,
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
  RouteClearedToast,
  LoadingState,
  RouteBuildingOverlay,
  ErrorState,
  WorkoutArrivalCard,
  WorkoutArrivalPill,
  WorkoutOverlayLegend,
  ClipConfirmCard,
  RB2,
  RB2_FONT,
  type LayerVisibilityState,
  type FormPanelHandle,
} from '../features/route-builder-v2/components';
import {
  EXAMPLE_PHRASES,
  QUICK_EDIT_CHIPS,
  clearCheckpoints,
  type FormPanelControl,
  type RouteComfortSnapshot,
} from '../features/route-builder-v2/chat';
import { GuestSaveModal } from '../features/route-builder-v2/components/GuestSaveModal';
import type { RouteCue as RouteCueType } from '../utils/routeCues';
import { supabase } from '../lib/supabase';
import { SurfaceLayer } from '../features/route-builder-v2/layers/SurfaceLayer';
import { TrafficStressLayer } from '../features/route-builder-v2/layers/TrafficStressLayer';
import { useHasRideHistory } from '../hooks/route-builder/useHasRideHistory';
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
import { haversineMeters } from '../utils/distanceUnits';
import { sliceLineByDistance } from '../utils/lineSlice';
import { consumeSignupFromRoute } from '../features/route-builder-v2/telemetry/signupFromRoute';
import { GradientLayer } from '../features/route-builder-v2/layers/GradientLayer';
import { POILayer } from '../features/route-builder-v2/layers/POILayer';
import {
  MapillaryLayer,
  MAPILLARY_IMAGE_LAYER_ID,
  type MapillarySelection,
} from '../features/route-builder-v2/layers/MapillaryLayer';
import { mapillaryEnabled } from '../utils/mapillary';
import type { AiLimitCheck } from '../hooks/route-builder/useAIGeneration';
import { LimitsMissCard, LimitsResultCard } from '../features/route-builder-v2/components/LimitsCards';
import { geometryKey } from '../utils/wayTags';
import { MAP_INSET_ATTR } from '../utils/mapFitPadding';
import { useWindPlanner } from '../hooks/route-builder/useWindPlanner';
import { useStagePlan } from '../hooks/route-builder/useStagePlan';
import { StagePlanPanel } from '../features/route-builder-v2/components/StagePlanPanel';
import { StageLayer } from '../features/route-builder-v2/layers/StageLayer';
import { DiscoverPreviewLayer } from '../features/route-builder-v2/layers/DiscoverPreviewLayer';
import { DiscoverHub } from '../features/route-builder-v2/components/discover/DiscoverHub';
import { AddToCollectionModal } from '../features/route-builder-v2/components/discover/AddToCollectionModal';
import type { DayEta, ProfilePoint } from '../utils/stagePlanner';
import { RoadCorrectionControls, asksForShoulder } from '../features/route-builder-v2/components/RoadCorrectionControls';
import { RoadInspectorStatus } from '../features/route-builder-v2/components/RoadInspectorStatus';
import { RoadInspectorCard } from '../features/route-builder-v2/components/RoadInspectorCard';
import { BikeInfraLayer } from '../features/route-builder-v2/layers/BikeInfraLayer';
import { FamiliarSegmentsLayer } from '../features/route-builder-v2/layers/FamiliarSegmentsLayer';
import { WindArrowsLayer } from '../features/route-builder-v2/layers/WindArrowsLayer';
import { IntervalsLayer } from '../features/route-builder-v2/layers/IntervalsLayer';
import { calculatePersonalizedETA } from '../utils/personalizedETA';
import { buildTargetAccuracy, describeTargetMiss } from '../utils/routeTargets.js';
import RaceDayGuide from '../components/fueling/RaceDayGuide';
import type { WorkoutDefinition } from '../types/training';
import { trackRb2 } from '../features/route-builder-v2/telemetry/trackRb2';
import { ElevationHoverMarker } from '../features/route-builder-v2/components/ElevationHoverMarker';
import { setElevationHoverKm } from '../features/route-builder-v2/state/elevationHoverStore';
import { EditGhostLayer } from '../features/route-builder-v2/layers/EditGhostLayer';
import { fetchCorridorWays } from '../utils/roadAttributes';
import { summarizeComfort, type ComfortSummary } from '../utils/comfortSummary';
import { generateCuesFromWorkoutStructure } from '../utils/intervalCues.js';
import type { WorkoutCue } from '../features/route-builder-v2/overlay/intervalOverlay';
import type { Coordinate } from '../types/geo';
import {
  CLEARED_TOAST_MS,
  DESKTOP_EDIT_HINT_KEY,
  MOBILE_EDIT_HINT_KEY,
  NARROW_DESKTOP_PX,
  SHORT_DESKTOP_PX,
  ClipHint,
  ClickToPlaceHint,
  MobileHint,
  friendlyRouteError,
  isNarrowDesktop,
  isShortDesktop,
} from '../features/route-builder-v2/components/RouteBuilderHints';
import { buildDesktopRailItems } from '../features/route-builder-v2/components/buildDesktopRailItems';
import { buildMobileSheetTabs } from '../features/route-builder-v2/components/buildMobileSheetTabs';
import { useWorkoutArrival } from '../features/route-builder-v2/hooks/useWorkoutArrival';
import { useRouteCoachController } from '../features/route-builder-v2/hooks/useRouteCoachController';
import { useRouteClipAndClear } from '../features/route-builder-v2/hooks/useRouteClipAndClear';
import { useRouteEnrichment } from '../features/route-builder-v2/hooks/useRouteEnrichment';
import { useDiscoverRoutes } from '../features/route-builder-v2/hooks/useDiscoverRoutes';
import { useRoadInspectionAndComfort } from '../features/route-builder-v2/hooks/useRoadInspectionAndComfort';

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

export {
  CLEARED_TOAST_MS,
  DESKTOP_EDIT_HINT_KEY,
  NARROW_DESKTOP_PX,
  SHORT_DESKTOP_PX,
  MOBILE_EDIT_HINT_KEY,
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

  const [searchParams, setSearchParams] = useSearchParams();

  // Route state from the store
  const routeGeometry = useRouteBuilderStore((s) => s.routeGeometry);
  const routeCues = useRouteBuilderStore((s) => s.routeCues);
  const routeStats = useRouteBuilderStore((s) => s.routeStats);
  const routeName = useRouteBuilderStore((s) => s.routeName);
  const routeDescription = useRouteBuilderStore((s) => s.routeDescription);
  const routeProfile = useRouteBuilderStore((s) => s.routeProfile);
  const sport = useRouteBuilderStore((s) => s.sport) as 'cycling' | 'running';
  const isRun = sport === 'running';
  const runThresholdPaceSec = useRunPace();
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
  const routeAvoid = useRouteBuilderStore((s) => s.routeAvoid as { unpaved: boolean; mainRoads: boolean } | undefined);
  const setWaypointsInStore = useRouteBuilderStore((s) => s.setWaypoints);
  const setRouteGeometryInStore = useRouteBuilderStore((s) => s.setRouteGeometry);
  const setRouteStatsInStore = useRouteBuilderStore((s) => s.setRouteStats);
  const setRouteNameInStore = useRouteBuilderStore((s) => s.setRouteName);
  const setAiSuggestions = useRouteBuilderStore((s) => s.setAiSuggestions);
  const clearRouteInStore = useRouteBuilderStore((s) => s.clearRoute);
  const setRouteInStore = useRouteBuilderStore((s) => s.setRoute);

  // Calendar arrival & workout picker state (Batch B)
  const {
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
    handleArrivalNew: triggerArrivalNew,
    handleArrivalDismiss,
    selectWorkout,
    clearWorkout: handleClearWorkout,
    arrivalDetailLabel,
  } = useWorkoutArrival({
    searchParams,
    userId: user?.id ?? null,
    routeIdFromUrl,
    isImperial,
    isRun,
    navigate,
  });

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

  const generation = useAIGeneration({ imperial: isImperial });
  const { comfortLevel, setComfortLevel: setRiderComfortLevel } = useRoadComfort();
  const editing = useRouteEditing();
  const map = useMapInteraction();
  const correctionHooksRef = useRef<import('../utils/roadCorrections').CorrectionHooks | null>(null);
  const comfortSnapshotRef = useRef<RouteComfortSnapshot | null>(null);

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
  const rideEtaRef = useRef<number | null>(null);
  const getRideSeconds = useCallback(() => rideEtaRef.current, []);
  const weather = useRouteWeather(getRideSeconds);
  const userLocation = useUserLocation();
  const coach = useCoachCheckIn(user?.id);

  // Geometry identity at the last save/load — reference inequality means unsaved changes.
  const savedGeometryRef = useRef<unknown>(null);
  const hasUnsavedChanges =
    !!(routeGeometry as { coordinates?: unknown[] } | null)?.coordinates?.length &&
    routeGeometry !== savedGeometryRef.current;

  const draftAutosave = useDraftAutosave(hasUnsavedChanges);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  const viewportCenter = useMemo<Coordinate | null>(() => {
    if (!viewport) return null;
    const lng = (viewport as { longitude?: number }).longitude;
    const lat = (viewport as { latitude?: number }).latitude;
    if (typeof lng !== 'number' || typeof lat !== 'number') return null;
    return [lng, lat] as Coordinate;
  }, [viewport]);

  const viewportBbox = useMemo(() => {
    if (!viewport || !viewportCenter) return null;
    const zoom = Math.max(2, (viewport as { zoom?: number }).zoom ?? 12);
    const halfWidthDeg = 360 / Math.pow(2, zoom);
    const halfHeightDeg = halfWidthDeg * 0.6;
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
  useEffect(() => {
    if (isRun) setVisibility((prev) => (prev.stress || prev.bikeInfra ? { ...prev, stress: false, bikeInfra: false } : prev));
  }, [isRun]);

  const imageryOn = visibility.imagery && mapillaryEnabled();
  const [imagerySelection, setImagerySelection] = useState<MapillarySelection | null>(null);
  useEffect(() => {
    if (!imageryOn) setImagerySelection(null);
  }, [imageryOn]);

  const [errorDismissed, setErrorDismissed] = useState<string | null>(null);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [chatCollapsed, setChatCollapsed] = useState(() => isNarrowDesktop());
  const [elevationCollapsed, setElevationCollapsed] = useState(() => isShortDesktop());
  const [statsDetailsOpen, setStatsDetailsOpen] = useState(false);
  const [comfortOpen, setComfortOpen] = useState(false);
  const [editHintSeen, setEditHintSeen] = useLocalStorage<boolean>({
    key: DESKTOP_EDIT_HINT_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  const [railOpenId, setRailOpenId] = useState<string | null>(null);
  const [openSaveSignal, setOpenSaveSignal] = useState(0);
  const [mobileTab, setMobileTab] = useState<string | null>(null);
  const [basemapId, setBasemapId] = useLocalStorage<string>({
    key: 'rb2-basemap',
    defaultValue: 'light',
  });
  const basemapStyle =
    BASEMAP_STYLES.find((s: { id: string }) => s.id === basemapId)?.style ??
    BASEMAP_STYLES[0].style;
  const onDarkMap = basemapId === 'dark' || basemapId === 'satellite';
  const [generateExpanded, setGenerateExpanded] = useState(hasWorkout || arrivalInit.pendingNew);
  useEffect(() => {
    if (generateExpanded && !isMobile) setChatCollapsed(false);
  }, [generateExpanded, isMobile]);

  const formPanelRef = useRef<FormPanelHandle | null>(null);
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const formControl = useRef<FormPanelControl>({
    expand: () => {
      if (isMobileRef.current) {
        setMobileTab('build');
        formPanelRef.current?.expand();
      } else {
        setGenerateExpanded(true);
      }
    },
  });

  const hasRouteForChat =
    !!routeGeometry?.coordinates && routeGeometry.coordinates.length > 0;

  // Coach chat, AI generation, and Keep/Revert edit review (Batch C)
  const {
    chat,
    planAware,
    handlePlanAwareChange,
    chatPhase,
    pendingEditReview,
    setPendingEditReview,
    chatUnread,
    chatGuestCap,
    setChatGuestCap,
    coachSignupOpen,
    setCoachSignupOpen,
    chatCandidatesRef,
    lastAppliedRef,
    handleSelectRouteOption,
    handleKeepEdit,
    handleRevertEdit,
    handleChatAction,
    handleChatSubmit,
  } = useRouteCoachController({
    userId: user?.id ?? null,
    accessToken,
    routeIdFromUrl,
    isMobile: !!isMobile,
    mobileTab,
    isImperial,
    sport,
    isRun,
    hasWorkout,
    arrivalCtx,
    hasRouteForChat,
    routeStats,
    routeName,
    routeTypeFromStore,
    viewportCenter,
    userLocationCoord: userLocation.coord,
    weatherData: weather.weather,
    runThresholdPaceSec,
    trafficTolerance,
    comfortLevel,
    routeAvoid: routeAvoid ?? null,
    generation,
    setAiSuggestions,
    setRouteNameInStore,
    setRouteProfile,
    setRouteStatsInStore,
    setGenerateExpanded,
    formControlRef: formControl,
    correctionHooksRef,
    comfortSnapshotRef,
  });

  const clearPendingEditReview = useCallback(() => setPendingEditReview(null), [setPendingEditReview]);

  // Clip-tangent tool and Start-over undo toast (Batch B)
  const {
    clipMode,
    pendingClip,
    clipBusy,
    handleToggleClipMode,
    handleClipClick,
    handleCancelClip,
    handleConfirmClip,
    clearedRoute,
    handleClearRoute,
    handleUndoClear,
    canClearMap,
  } = useRouteClipAndClear({
    routeGeometry,
    waypoints,
    routeProfile,
    setRouteGeometryInStore,
    setRouteStatsInStore,
    clearRouteInStore,
    clearSuggestions: generation.clearSuggestions,
    discardDraft: draftAutosave.discardDraft,
    undoHistory: history.undo,
    lastAppliedRef,
    chatCandidatesRef,
    savedGeometryRef,
    clearPendingEditReview,
    setOverlayError,
  });

  // Hydration, activity/landing handoffs, cue backfill, and keyboard shortcuts (Batch B)
  const { loadRouteFromActivity } = useRouteEnrichment({
    userId: user?.id ?? null,
    searchParams,
    setSearchParams,
    routeGeometry,
    routeCues,
    routeStats,
    waypoints,
    setWaypointsInStore,
    setRouteInStore,
    fitBounds: map.fitBounds,
    clearPendingEditReview,
    undo: history.undo,
    redo: history.redo,
  });

  const handleSetSnap = (snap: boolean) => {
    if (snap === snapToRoads) return;
    setSnapToRoads(snap);
    trackRb2('snap_toggled', { snap_enabled: snap });
  };
  const handleChangeProfile = (profile: string) => {
    setRouteProfile(profile);
    trackRb2('route_profile_changed', { profile });
  };

  // Recompute geometry for existing waypoints when snap/profile/avoid changes.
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

  // Load a saved route when a routeId is in the URL. Runs once per id.
  const loadedRouteIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!routeIdFromUrl) return;
    if (loadedRouteIdRef.current === routeIdFromUrl) return;
    loadedRouteIdRef.current = routeIdFromUrl;
    void persistence.loadRoute(routeIdFromUrl).then((ok) => {
      if (ok) {
        savedGeometryRef.current = useRouteBuilderStore.getState().routeGeometry;
        clearCheckpoints();
        setPendingEditReview(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeIdFromUrl]);

  // Cross-device crash safety: pull autosaved server draft when builder opens empty.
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

  const handleLoaded = useCallback(
    (id: string) => {
      savedGeometryRef.current = useRouteBuilderStore.getState().routeGeometry;
      if (routeIdFromUrl !== id) {
        navigate(`/ride/${id}`, { replace: true });
      }
    },
    [navigate, routeIdFromUrl],
  );

  // Route discovery, public routes, and collections (Batch B)
  const discoverOpen = railOpenId === 'discover' || mobileTab === 'discover';
  const closeDiscoverPanels = useCallback(() => {
    setRailOpenId(null);
    setMobileTab(null);
  }, []);
  const {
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
  } = useDiscoverRoutes({
    userId: user?.id ?? null,
    discoverOpen,
    waypoints,
    viewportCenter,
    sport,
    isRun,
    routeProfile,
    runThresholdPaceSec,
    comfortLevel,
    arrivalCtx,
    nextPlanned: upcomingPlanned.workouts[0] ?? null,
    persistence,
    onLoaded: handleLoaded,
    onClosePanels: closeDiscoverPanels,
  });

  const handleSaved = useCallback(
    (id: string) => {
      savedGeometryRef.current = useRouteBuilderStore.getState().routeGeometry;
      draftAutosave.discardDraft();
      invalidateSavedList();
      endArrival();
      if (routeIdFromUrl !== id) {
        navigate(`/ride/${id}`, { replace: true });
      }
    },
    [navigate, routeIdFromUrl, draftAutosave, invalidateSavedList, endArrival],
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

  const handleArrivalNew = useCallback(
    (startLocation: string) => triggerArrivalNew(startLocation, () => formControl.current.expand()),
    [triggerArrivalNew],
  );

  const handleArrivalSaved = useCallback(() => {
    minimizeArrival();
    setDiscoverTab('mine');
    if (isMobileRef.current) setMobileTab('discover');
    else setRailOpenId('discover');
    trackRb2('workout_arrival_choice', { choice: 'saved' });
  }, [minimizeArrival, setDiscoverTab]);

  const handleArrivalPastPick = useCallback(
    (activityId: string) => {
      void loadRouteFromActivity(activityId).then((ok) => {
        if (ok) minimizeArrival();
      });
      trackRb2('workout_arrival_choice', { choice: 'past_ride' });
    },
    [loadRouteFromActivity, minimizeArrival],
  );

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

  const handleVisibilityToggle = (key: keyof LayerVisibilityState, next: boolean) => {
    setVisibility((prev) => ({ ...prev, [key]: next }));
    if (key === 'stress' && next) {
      setVisibility((prev) => ({ ...prev, stress: true, surface: false }));
    }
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

  const handleSelectWorkout = (
    workout: WorkoutDefinition,
    planned?: { targetDurationMinutes: number | null; targetDistanceKm: number | null },
  ) => {
    selectWorkout(workout, planned);
    setVisibility((prev) => ({ ...prev, intervals: true }));
    setGenerateExpanded(true);
    setRailOpenId(null);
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
  useEffect(() => {
    if (!errorRaw) setErrorDismissed(null);
  }, [errorRaw]);

  const geometryForLayers = useMemo(() => {
    if (!routeGeometry || !Array.isArray(routeGeometry.coordinates)) return null;
    return {
      type: 'LineString' as const,
      coordinates: routeGeometry.coordinates as Coordinate[],
    };
  }, [routeGeometry]);

  const openCoachForPrompt = useCallback(
    (prompt: string) => {
      if (isMobile) setMobileTab('chat');
      else setChatCollapsed(false);
      handleChatSubmit(prompt);
    },
    [isMobile, handleChatSubmit],
  );

  // Traffic stress, surface, comfort 1–5, road corrections & inspector (Batch C)
  const {
    stress,
    stressResult,
    roadCorrections,
    correctionHooks,
    surface,
    surfaceSegments,
    comfort,
    roadInspector,
    correctSignupOpen,
    setCorrectSignupOpen,
    handleReportCorrection,
    handleWithdrawCorrection,
    inspectedStretch,
    handleInspectLine,
    handleInspectKm,
    handleComfortStretch,
    handleSelectRange,
    handleSelectClimb,
    fitRouteSlice,
    handleAskCoachFixComfort,
    handleAskCoachAvoidRoad,
  } = useRoadInspectionAndComfort({
    geometryForLayers,
    userId: user?.id ?? null,
    routeIdFromUrl,
    isRun,
    isMobile: !!isMobile,
    isImperial,
    comfortLevel,
    routeCues: routeCues as RouteCueType[] | null,
    viewportZoom: (viewport as { zoom?: number } | null)?.zoom ?? 13,
    viewportLat: viewportCenter?.[1] ?? 40,
    fitBounds: map.fitBounds,
    onOpenCoachPrompt: openCoachForPrompt,
    correctionHooksRef,
    comfortSnapshotRef,
  });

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
    const railItems = buildDesktopRailItems({
      visibility,
      onVisibilityToggle: handleVisibilityToggle,
      onPoiLayerToggle: handlePoiLayerToggle,
      activePoiLayers: analysis.activeLayers,
      hasRideHistory,
      isGuest: !user,
      hasWorkout,
      sport,
      isRun,
      hasRoute,
      isImperial,
      onUnitsChange: (imperial) => void updateUnitsPreference(imperial ? 'imperial' : 'metric'),
      comfort,
      stressResult,
      surface,
      weather,
      windPlanner,
      viewportCenter,
      onFlyTo: map.flyTo,
      discoverPanel,
      plannedWorkouts: upcomingPlanned.workouts,
      pickedWorkoutId,
      onSelectWorkout: handleSelectWorkout,
      onClearWorkout: handleClearWorkout,
      waypointsForMap,
      onRemoveWaypoint: (idx) => void map.handleRemoveWaypoint(idx),
      onReorderWaypoints: (from, to) => void map.handleReorderWaypoints(from, to),
      routeCues: routeCues as RouteCueType[] | null,
      stageDaysCount: stageDays.length,
      stageNode,
      routeStats,
      raceDayGuideNode,
      roadPrefsNode,
      persistence,
      routeName,
      routeDescription,
      onSaved: handleSaved,
      onLoaded: handleLoaded,
      onImported: (coords) => map.fitBounds(coords),
      openSaveSignal,
      onSaveSignalConsumed: () => setOpenSaveSignal(0),
      onAddToCollection: setCollectSavedRoute,
    });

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
                items={railItems}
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
  const mobileTabs = buildMobileSheetTabs({
    mobileTab,
    onMobileTabChange: (v) => setMobileTab(v),
    limitsMissNode,
    limitsResultNode,
    comfortNode,
    stageNode,
    quickLoopNode,
    roadPrefsNode,
    raceDayGuideNode,
    discoverPanel,
    viewportCenter,
    onFlyTo: map.flyTo,
    formPanelRef,
    pickedWorkoutId,
    seedNonce,
    generation,
    userLocation,
    isImperial,
    formSeed,
    hasWorkout,
    arrivalChoseNew,
    hasRouteForChat,
    routeProfile,
    plannedWorkouts: upcomingPlanned.workouts,
    onSelectWorkout: handleSelectWorkout,
    onClearWorkout: handleClearWorkout,
    isRun,
    sport,
    visibility,
    onVisibilityToggle: handleVisibilityToggle,
    onPoiLayerToggle: handlePoiLayerToggle,
    analysis,
    hasRideHistory,
    isGuest: !user,
    workoutName,
    visibleCues,
    workoutIsInferred,
    attachedWorkoutName: attachedWorkout?.name ?? null,
    hasRoute,
    comfort,
    stressResult,
    surface,
    weather,
    windPlanner,
    shownStats,
    statsCardProps,
    onSelectClimb: handleSelectClimb,
    onSelectRange: handleSelectRange,
    onInspectKm: handleInspectKm,
    stageBands,
    persistence,
    routeName,
    routeDescription,
    onSaved: handleSaved,
    onLoaded: handleLoaded,
    onImported: (coords) => map.fitBounds(coords),
    openSaveSignal,
    onSaveSignalConsumed: () => setOpenSaveSignal(0),
    onAddToCollection: setCollectSavedRoute,
    routeStats,
    routeCues: routeCues as RouteCueType[] | null,
    chatUnread,
    persona: coach.persona,
    onPersonaChange,
    chatMessages: chat.messages,
    chatIsProcessing: chat.isProcessing,
    chatShowAfterRefuseHint: chat.showAfterRefuseHint,
    chatHydrated: chat.hydrated,
    onChatSubmit: handleChatSubmit,
    onSelectRouteOption: handleSelectRouteOption,
    planAware,
    onPlanAwareChange: handlePlanAwareChange,
    chatPhase,
    onChatAction: (id, action) => void handleChatAction(id, action),
  });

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

