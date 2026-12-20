/**
 * RouteBuilder State Store
 *
 * Persists route builder state across tab switches, page navigations,
 * and browser sessions using Zustand with localStorage persistence.
 */

import { useState, useEffect } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { isRunProfile, sportOfProfile, defaultProfileFor } from '../utils/runProfiles';
import { isComfortLevel, comfortLevelFromTolerance, toleranceForComfortLevel } from '../utils/comfortLevels';

const STORAGE_KEY = 'tribos-route-builder';

// Run mode lasts for the browser tab it was chosen in. The builder always
// opens as a ride; it becomes a run only when the rider picks Run (or
// arrives for a run, or opens a saved run) in this tab. sessionStorage
// survives a reload of the same tab, so a mid-build reload stays a run, but
// a new visit starts on cycling again instead of the last sport used.
export const RUN_SESSION_KEY = 'tribos-route-builder-run';

function rememberRunChoice(isRun) {
  try {
    if (isRun) sessionStorage.setItem(RUN_SESSION_KEY, '1');
    else sessionStorage.removeItem(RUN_SESSION_KEY);
  } catch {
    // Storage blocked (private mode): run mode just won't survive a reload.
  }
}

/** True when the rider chose run mode in this tab. */
export function runChosenThisSession() {
  try {
    return sessionStorage.getItem(RUN_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

// What clearRoute (and a sport switch) resets; settings are kept.
const CLEARED_ROUTE = {
  routeGeometry: null,
  routeName: 'Untitled Route',
  routeDescription: '',
  routeStats: { distance_km: 0, elevation_gain_m: 0, duration_s: 0 },
  waypoints: [],
  routeCues: null,
  aiSuggestions: [],
  aiLimitCheck: null,
  stagePlan: null,
  routingSource: null,
  routeOrigin: null,
  explicitDistanceKm: null,
  routeTarget: null,
  selectedWorkoutId: null,
  raceType: null,
  raceDate: null,
  targetFinishMinutes: null,
  builderMode: 'ready',
  // Freehand is a choice for the route being drawn, not a standing setting:
  // kept through Clear, one accidental tap drew every later route as
  // straight lines.
  snapToRoads: true,
};

// Initial state values
const initialState = {
  // Route data
  routeGeometry: null,
  routeName: 'Untitled Route',
  routeDescription: '',
  // UNIT CONTRACT (see src/utils/distanceUnits.ts and CLAUDE.md):
  //   distance_km — KM. Always KM in this store. Router responses are
  //   meters; conversion happens at the boundary in useRouteManipulation
  //   and useRouteOperations using M_TO_KM.
  //   elevation_gain_m — METERS, matches DB column elevation_gain_m.
  //   duration_s — seconds.
  routeStats: { distance_km: 0, elevation_gain_m: 0, duration_s: 0 },
  waypoints: [],

  // Turn-by-turn cues from the routing provider (RouteCue[] from
  // src/utils/routeCues.ts). Only the Stadia/Valhalla path produces them;
  // null when the active geometry came from another provider or freehand.
  routeCues: null,

  // Where the current route came from, saved as routes.generated_by:
  // 'ai' when an AI generation (form or chat) produced it, else null (saved
  // as 'rb2'). Kept apart from routingSource so undo/history restores, which
  // go through setRoute, don't wipe it. Cleared with the route.
  routeOrigin: null,

  // "Avoid" toggles (src/utils/routeAvoid.ts): rider settings, like comfort,
  // so they survive clearing the route. Every router reads them.
  routeAvoid: { unpaved: false, mainRoads: false },

  // Planned ride start (ISO datetime) for forecast weather along the route;
  // null means "now" (current conditions). A setting, kept on clear.
  rideStartAt: null,

  // Map viewport
  viewport: {
    latitude: 37.7749,
    longitude: -122.4194,
    zoom: 12
  },

  // Route generation settings
  trainingGoal: 'endurance',
  timeAvailable: 60,
  routeType: 'loop',
  // 'cycling' | 'running' (multisport phase 2). Always agrees with
  // routeProfile: a run profile (runProfiles.js) means running.
  sport: 'cycling',
  routeProfile: 'road',
  // "Road comfort": low (quiet roads) | medium (balanced) | high (direct).
  // Mirrors user_road_preferences.traffic_tolerance (useRoadComfort syncs it);
  // persisted locally so the choice survives a reload before the server
  // answers, and works for guests.
  trafficTolerance: 'medium',
  // Comfort level 1–5 (migration 139, docs/COMFORT-ROUTING-SPEC.md). Null
  // until the rider or the server sets one; read it with
  // `state.comfortLevel ?? comfortLevelFromTolerance(state.trafficTolerance)`.
  // Kept in step with trafficTolerance: setting either updates the other
  // (1–2 low, 3 medium, 4–5 high), so routers that take three settings
  // agree with the level.
  comfortLevel: null,
  explicitDistanceKm: null, // When user specifies distance directly (e.g., "100km loop")

  // What the rider actually asked for on the last generation:
  //   { mode: 'time'|'distance', durationMinutes, distanceKm }
  // Kept as a live budget rather than a one-shot check — the stats card keeps
  // comparing against it while the route is hand-edited, so a rider shaping a
  // route toward "90 minutes" can watch it converge. Cleared with the route.
  routeTarget: null,

  // Race-specific fields (when trainingGoal === 'race')
  raceType: null,             // 'road_race', 'criterium', 'time_trial', etc.
  raceDate: null,             // ISO date string for race day
  targetFinishMinutes: null,  // User's target finish time in minutes

  // AI suggestions (the generated route options)
  aiSuggestions: [],

  // How the applied AI route measured against the rider's limits
  // ({ result: LimitResult, geomKey, offLimits }); not persisted.
  aiLimitCheck: null,

  // Multi-day split (stagePlanner.ts / useStagePlan): settings, places found
  // near the breaks, manual moves, and the geometry it was made for.
  // Persisted, and saved with the route (routes.stages).
  stagePlan: null,

  // Selected workout ID (we store ID, not the full object)
  selectedWorkoutId: null,

  // Builder mode: 'ready' | 'ai' | 'manual' | 'editing'
  builderMode: 'ready',

  // Snap-to-roads: true = auto-route along roads, false = freehand straight lines
  snapToRoads: true,

  // Routing source info
  routingSource: null,

  // Timestamp of last save (for debugging/expiry)
  lastSaved: null,
};

export const useRouteBuilderStore = create(
  persist(
    (set, get) => ({
      ...initialState,

      // === Route Data Actions ===
      setRouteGeometry: (geometry) => set({
        routeGeometry: geometry,
        lastSaved: Date.now()
      }),

      setRouteName: (name) => set({
        routeName: name,
        lastSaved: Date.now()
      }),

      setRouteDescription: (description) => set({
        routeDescription: description,
        lastSaved: Date.now()
      }),

      // Supports both direct object and functional updates: setRouteStats({...}) or setRouteStats(prev => ({...prev, ...}))
      setRouteStats: (statsOrUpdater) => set((state) => ({
        routeStats: typeof statsOrUpdater === 'function'
          ? statsOrUpdater(state.routeStats)
          : statsOrUpdater,
        lastSaved: Date.now()
      })),

      setWaypoints: (waypoints) => set({
        waypoints,
        lastSaved: Date.now()
      }),

      setRouteCues: (cues) => set({
        routeCues: Array.isArray(cues) && cues.length > 0 ? cues : null,
        lastSaved: Date.now()
      }),

      // === Viewport Actions ===
      // Supports both direct object and functional updates: setViewport({...}) or setViewport(prev => ({...prev, ...}))
      setViewport: (viewportOrUpdater) => set((state) => ({
        viewport: typeof viewportOrUpdater === 'function'
          ? viewportOrUpdater(state.viewport)
          : viewportOrUpdater,
        // Don't update lastSaved for viewport changes (too frequent)
      })),

      // === Route Settings Actions ===
      setTrainingGoal: (goal) => set({
        trainingGoal: goal,
        lastSaved: Date.now()
      }),

      setTimeAvailable: (time) => set({
        timeAvailable: time,
        lastSaved: Date.now()
      }),

      setRouteType: (type) => set({
        routeType: type,
        lastSaved: Date.now()
      }),

      setRouteTarget: (target) => set({
        routeTarget: target,
        lastSaved: Date.now()
      }),

      setRouteProfile: (profile) => {
        rememberRunChoice(isRunProfile(profile));
        set({
          routeProfile: profile,
          sport: sportOfProfile(profile),
          lastSaved: Date.now()
        });
      },

      // Switch between riding and running. A route built for one sport is
      // no route for the other, so a real switch clears it and moves the
      // profile to the sport's default; re-selecting the current sport is a
      // no-op.
      setSport: (sport) => {
        const next = sport === 'running' ? 'running' : 'cycling';
        rememberRunChoice(next === 'running');
        if (get().sport === next && sportOfProfile(get().routeProfile) === next) return;
        set({
          ...CLEARED_ROUTE,
          sport: next,
          routeProfile: defaultProfileFor(next),
          lastSaved: Date.now(),
        });
      },

      // A tolerance from the three-choice control keeps a level that already
      // maps to it (Comfort 1 stays 1 under "Quiet"); otherwise it moves the
      // level to the tolerance's mapped level.
      setTrafficTolerance: (tolerance) => set((state) => ({
        trafficTolerance: tolerance,
        comfortLevel:
          isComfortLevel(state.comfortLevel) && toleranceForComfortLevel(state.comfortLevel) === tolerance
            ? state.comfortLevel
            : comfortLevelFromTolerance(tolerance),
        lastSaved: Date.now()
      })),

      setComfortLevel: (level) => {
        if (!isComfortLevel(level)) return;
        set({
          comfortLevel: level,
          trafficTolerance: toleranceForComfortLevel(level),
          lastSaved: Date.now()
        });
      },

      setExplicitDistanceKm: (distance) => set({
        explicitDistanceKm: distance,
        lastSaved: Date.now()
      }),

      // === Race Settings Actions ===
      setRaceType: (type) => set({
        raceType: type,
        lastSaved: Date.now()
      }),

      setRaceDate: (date) => set({
        raceDate: date,
        lastSaved: Date.now()
      }),

      setTargetFinishMinutes: (minutes) => set({
        targetFinishMinutes: minutes,
        lastSaved: Date.now()
      }),

      // === AI Suggestions Actions ===
      setAiSuggestions: (suggestions) => set({
        aiSuggestions: suggestions,
        lastSaved: Date.now()
      }),
      setAiLimitCheck: (check) => set({ aiLimitCheck: check }),
      setStagePlan: (plan) => set({ stagePlan: plan, lastSaved: Date.now() }),

      // === Workout Actions ===
      setSelectedWorkoutId: (id) => set({
        selectedWorkoutId: id,
        lastSaved: Date.now()
      }),

      // === Builder Mode ===
      setBuilderMode: (mode) => set({ builderMode: mode }),

      // === Snap to Roads ===
      setSnapToRoads: (snap) => set({ snapToRoads: snap }),

      // === Avoid toggles ===
      setRouteAvoid: (partial) => set((state) => ({
        routeAvoid: {
          unpaved: !!(partial?.unpaved ?? state.routeAvoid?.unpaved),
          mainRoads: !!(partial?.mainRoads ?? state.routeAvoid?.mainRoads),
        },
      })),

      // === Planned start (forecast weather) ===
      setRideStartAt: (iso) => set({ rideStartAt: iso && Number.isFinite(Date.parse(iso)) ? iso : null }),

      // === Route Origin ===
      setRouteOrigin: (origin) => set({ routeOrigin: origin === 'ai' ? 'ai' : null }),

      // === Routing Source ===
      setRoutingSource: (source) => set({
        routingSource: source,
        lastSaved: Date.now()
      }),

      // === Bulk Actions ===

      // Set multiple route properties at once (for loading a route)
      setRoute: (routeData) => set({
        routeGeometry: routeData.geometry || null,
        routeName: routeData.name || 'Untitled Route',
        routeDescription: routeData.description || '',
        routeStats: routeData.stats || { distance_km: 0, elevation_gain_m: 0, duration_s: 0 },
        waypoints: routeData.waypoints || [],
        routeCues: Array.isArray(routeData.cues) && routeData.cues.length > 0 ? routeData.cues : null,
        routingSource: routeData.source || null,
        // A loaded route brings its saved multi-day split (routes.stages);
        // history restores and other callers leave the current one alone.
        ...(routeData.stagePlan !== undefined ? { stagePlan: routeData.stagePlan } : {}),
        // Only a caller that knows where the route came from (load, import,
        // draft restore) passes `origin`; history restores leave it alone.
        ...(routeData.origin !== undefined
          ? { routeOrigin: routeData.origin === 'ai' ? 'ai' : null }
          : {}),
        builderMode: 'editing',
        lastSaved: Date.now()
      }),

      // Clear the current route (but keep settings)
      clearRoute: () => set({
        ...CLEARED_ROUTE,
        lastSaved: Date.now()
      }),

      // Reset everything to initial state
      resetAll: () => {
        rememberRunChoice(false);
        set({
          ...initialState,
          lastSaved: Date.now()
        });
      },

      // Check if there's a saved route
      hasRoute: () => {
        const state = get();
        return state.routeGeometry !== null &&
               state.routeGeometry?.coordinates?.length > 0;
      },

      // Get time since last save (for potential expiry logic)
      getTimeSinceLastSave: () => {
        const { lastSaved } = get();
        if (!lastSaved) return Infinity;
        return Date.now() - lastSaved;
      },
    }),
    {
      name: STORAGE_KEY,
      // localStorage writes can throw (QuotaExceededError on a very long
      // snapped route, storage disabled in some private modes). An uncaught
      // throw inside zustand's persist breaks the setter that triggered it,
      // so degrade to in-memory-only instead.
      storage: createJSONStorage(() => ({
        getItem: (name) => {
          try {
            return localStorage.getItem(name);
          } catch (e) {
            console.warn('[route-builder] localStorage read failed:', e);
            return null;
          }
        },
        setItem: (name, value) => {
          try {
            localStorage.setItem(name, value);
          } catch (e) {
            console.warn(
              '[route-builder] localStorage write failed — route state will not survive a reload. Save the route to keep it.',
              e,
            );
          }
        },
        removeItem: (name) => {
          try {
            localStorage.removeItem(name);
          } catch (e) {
            console.warn('[route-builder] localStorage remove failed:', e);
          }
        },
      })),

      // Only persist these specific fields (not transient UI state)
      // Note: aiSuggestions are intentionally excluded — they contain large
      // coordinate arrays that would bloat localStorage. Users regenerate on demand.
      partialize: (state) => ({
        routeGeometry: state.routeGeometry,
        routeName: state.routeName,
        routeDescription: state.routeDescription,
        routeStats: state.routeStats,
        waypoints: state.waypoints,
        routeCues: state.routeCues,
        viewport: state.viewport,
        trainingGoal: state.trainingGoal,
        timeAvailable: state.timeAvailable,
        routeType: state.routeType,
        routeProfile: state.routeProfile,
        sport: state.sport,
        trafficTolerance: state.trafficTolerance,
        comfortLevel: state.comfortLevel,
        explicitDistanceKm: state.explicitDistanceKm,
        routeTarget: state.routeTarget,
        raceType: state.raceType,
        raceDate: state.raceDate,
        targetFinishMinutes: state.targetFinishMinutes,
        selectedWorkoutId: state.selectedWorkoutId,
        snapToRoads: state.snapToRoads,
        routingSource: state.routingSource,
        routeOrigin: state.routeOrigin,
        routeAvoid: state.routeAvoid,
        rideStartAt: state.rideStartAt,
        stagePlan: state.stagePlan,
        builderMode: state.builderMode,
        lastSaved: state.lastSaved,
      }),

      // Handle hydration (when loading from storage)
      onRehydrateStorage: () => (state) => {
        if (state) {
          console.log('🔄 Route builder state restored from storage');

          // Migrate legacy unsuffixed routeStats fields (T1.1 distance
          // unit contract). Old shape was { distance, elevation, duration }
          // where `distance` was km in the happy path but meters from the
          // canonical bug (3a). Heuristic: >1000 means it was the buggy
          // meters-as-km value; convert. Else it was already km.
          if (state.routeStats) {
            const s = state.routeStats;
            if (s.distance !== undefined && s.distance_km === undefined) {
              s.distance_km = s.distance > 1000 ? s.distance / 1000 : s.distance;
              delete s.distance;
            }
            if (s.elevation !== undefined && s.elevation_gain_m === undefined) {
              s.elevation_gain_m = s.elevation;
              delete s.elevation;
            }
            if (s.duration !== undefined && s.duration_s === undefined) {
              s.duration_s = s.duration;
              delete s.duration;
            }
          }

          // T1.2 coordinate format contract: normalize any waypoint
          // whose .position is missing or stored as a {lng,lat}/{lon,lat}
          // object back to the canonical [lng, lat] tuple. The current
          // writer (`useRouteManipulation`) already produces tuples, so
          // this is purely defensive for users with very old persisted
          // state.
          if (Array.isArray(state.waypoints)) {
            state.waypoints = state.waypoints
              .map((wp) => {
                if (!wp) return null;
                if (Array.isArray(wp.position) && wp.position.length === 2) {
                  return wp; // canonical
                }
                const lng = wp.position?.lng ?? wp.lng ?? wp.lon ?? wp.longitude;
                const lat = wp.position?.lat ?? wp.lat ?? wp.latitude;
                if (typeof lng === 'number' && typeof lat === 'number') {
                  return { ...wp, position: [lng, lat] };
                }
                console.warn('[coord-migrate] dropping malformed waypoint:', wp);
                return null;
              })
              .filter(Boolean);
          }

          // Multisport phase 2: state persisted before `sport` existed, or
          // a sport that disagrees with the profile, follows the profile.
          if (isRunProfile(state.routeProfile)) state.sport = 'running';
          else if (state.sport !== 'cycling') state.sport = 'cycling';

          // Routes default to cycling. Run mode left over from an earlier
          // visit doesn't carry into this one: back to a ride, and the
          // unsaved run route goes with it (a route is built for one sport;
          // saved runs reopen as runs from the library).
          if (state.sport === 'running' && !runChosenThisSession()) {
            Object.assign(state, CLEARED_ROUTE, {
              sport: 'cycling',
              routeProfile: defaultProfileFor('cycling'),
            });
          }

          // Optional: Check if state is too old (e.g., > 24 hours)
          const ONE_DAY = 24 * 60 * 60 * 1000;
          if (state.lastSaved && Date.now() - state.lastSaved > ONE_DAY) {
            console.log('⚠️ Saved route is over 24 hours old');
            // Could auto-clear here if desired
          }
        }
      },
    }
  )
);

// Export a hook to check if store has been hydrated from localStorage
export const useRouteBuilderHydrated = () => {
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    // Zustand persist sets this after hydration
    const unsubFinishHydration = useRouteBuilderStore.persist.onFinishHydration(() => {
      setHydrated(true);
    });

    // Check if already hydrated
    if (useRouteBuilderStore.persist.hasHydrated()) {
      setHydrated(true);
    }

    return () => {
      unsubFinishHydration();
    };
  }, []);

  return hydrated;
};
