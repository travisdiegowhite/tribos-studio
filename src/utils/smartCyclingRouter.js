/**
 * Smart cycling router that combines multiple routing services for optimal cycling routes
 *
 * Priority varies by profile:
 * - Gravel/MTB: BRouter (PRIMARY - has dedicated gravel profile) → Stadia Maps → Mapbox
 * - Road/Commuting: Stadia Maps (PRIMARY - excellent for paved roads) → BRouter → Mapbox
 */

import { getStadiaMapsRoute, isStadiaMapsAvailable } from './stadiaMapsRouter';
import { avoidOptionsOf } from './routeAvoid';
import { getBRouterDirections, selectBRouterProfile, BROUTER_PROFILES } from './brouter';
import { tribosParamsFor } from './brouterProfiles';
import {
  getGraphHopperCyclingDirections,
  isGraphHopperAvailable,
  GRAPHHOPPER_PROFILES,
} from './graphHopper';
import { trackRouteBuilder, truncateErrorMessage } from './routeBuilderTelemetry';
import { fnv1a32, stableJson } from './stableHash';
import { gatherCandidates, pickCalmest } from './routeAlternates';
import { computeRunRoute } from './smartRunningRouter';
import { isRunProfile } from './runProfiles';

/**
 * Phase 3c cutover flag: when VITE_BROUTER_PRIMARY_ROAD=true, road and
 * commuting routes try BRouter with the Tribos Comfort 1–5 profile FIRST
 * (falling back to Stadia Maps → Mapbox on failure or missing tile coverage).
 */
export function brouterPrimaryRoadEnabled() {
  return String(import.meta.env?.VITE_BROUTER_PRIMARY_ROAD).toLowerCase() === 'true';
}

// Response cache + in-flight dedup. Identical requests are common (a re-snap
// after a no-op toggle, AI candidates sharing segments, quick undo/redo) and
// each one otherwise burns provider quota (Stadia free tier is 10k/month).
// Roads don't change within minutes, so a short TTL is safe.
const ROUTE_CACHE_TTL_MS = 5 * 60 * 1000;
const ROUTE_CACHE_MAX = 30;
const routeCache = new Map(); // key → { at, route }
const inFlight = new Map(); // key → Promise

function routeCacheKey(waypoints, { profile, trainingGoal, preferences, userSpeed, useHills, alternates }) {
  const quantized = waypoints.map(([lng, lat]) => [
    Math.round(lng * 1e5) / 1e5,
    Math.round(lat * 1e5) / 1e5,
  ]);
  return fnv1a32(
    stableJson({
      quantized,
      profile,
      trainingGoal,
      preferences: preferences ?? null,
      userSpeed: userSpeed ?? null,
      useHills: useHills ?? null,
      alternates: alternates === true,
      brouterPrimaryRoad: brouterPrimaryRoadEnabled(),
    }),
  );
}

function routeCacheGet(key) {
  const entry = routeCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ROUTE_CACHE_TTL_MS) {
    routeCache.delete(key);
    return null;
  }
  // Refresh LRU position.
  routeCache.delete(key);
  routeCache.set(key, entry);
  return entry.route;
}

function routeCacheSet(key, route) {
  if (routeCache.has(key)) routeCache.delete(key);
  else if (routeCache.size >= ROUTE_CACHE_MAX) {
    const oldest = routeCache.keys().next().value;
    if (oldest !== undefined) routeCache.delete(oldest);
  }
  routeCache.set(key, { at: Date.now(), route });
}

/** Callers may append to coordinates — hand out a fresh array each time. */
function cloneRoute(route) {
  return {
    ...route,
    coordinates: Array.isArray(route.coordinates) ? route.coordinates.slice() : route.coordinates,
  };
}

/**
 * Get the best cycling route using multiple routing services
 *
 * @param {Array<[lon, lat]>} waypoints - Array of [longitude, latitude] coordinates
 * @param {Object} options - Routing options
 * @param {string} options.profile - Route profile: 'road', 'gravel', 'mountain', 'commuting'
 * @param {Object} options.preferences - User preferences
 * @param {string} options.trainingGoal - Training goal
 * @param {string} options.mapboxToken - Mapbox access token for fallback
 * @param {number} options.userSpeed - Optional personalized cycling speed
 * @returns {Promise<Object>} Route with coordinates, distance_m, duration_s, elevation
 */
export async function getSmartCyclingRoute(waypoints, options = {}) {
  const key = routeCacheKey(waypoints, options);
  const cached = routeCacheGet(key);
  if (cached) {
    console.log('♻️ Smart cycling router: cache hit');
    return cloneRoute(cached);
  }
  const pending = inFlight.get(key);
  if (pending) return pending.then(cloneRoute);

  const promise = computeSmartCyclingRoute(waypoints, options)
    .then((route) => {
      if (route && Array.isArray(route.coordinates) && route.coordinates.length > 0) {
        routeCacheSet(key, route);
      }
      return route;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise.then((route) => (route ? cloneRoute(route) : route));
}

/** Clear the routing cache (tests). */
export function clearSmartRouteCache() {
  routeCache.clear();
  inFlight.clear();
}

async function computeSmartCyclingRoute(waypoints, options = {}) {
  const {
    profile = 'road',
    preferences = null,
    trainingGoal = 'endurance',
    mapboxToken = null,
    userSpeed = null,
    // Explicit Valhalla use_hills override (0–1) from an elevation target.
    useHills = null,
    // Opt-in: gather alternate lines (Valhalla alternates, BRouter trekking /
    // safety) and keep the calmest the rider's traffic tolerance allows.
    // Off by default so per-leg callers (iterative loops, AI edits) don't
    // multiply BRouter calls.
    alternates = false
  } = options;

  // Runs never touch the bike chain below: every branch of it would quietly
  // turn an unknown profile into a road-bike route (multisport phase 2).
  if (isRunProfile(profile)) {
    return computeRunRoute(waypoints, { profile, trainingGoal, userSpeed, useHills, mapboxToken });
  }

  console.log('🧠 Smart cycling router: Finding optimal route...');
  console.log('📍 Waypoints:', waypoints.length);
  console.log('🎯 Profile:', profile);
  console.log('🎯 Training goal:', trainingGoal);

  const isGravelOrMTB = profile === 'gravel' || profile === 'mountain';

  // For GRAVEL/MTB routes: BRouter is PRIMARY (has dedicated profiles that actively seek unpaved roads)
  // For ROAD/COMMUTING routes: Stadia Maps is PRIMARY (excellent for paved cycling infrastructure)
  if (isGravelOrMTB) {
    // === GRAVEL/MTB ROUTING STRATEGY ===
    // GraphHopper's gravel custom_model is the strongest unpaved-surface
    // costing we have, but it needs an API key (VITE_GRAPHHOPPER_API_KEY)
    // and flexible mode requires a paid GH plan — so it leads the chain
    // only when configured, and the free BRouter path is unchanged
    // otherwise.

    // Strategy 0: GraphHopper when configured
    if (isGraphHopperAvailable()) {
      console.log('🌾 Gravel/MTB: trying GraphHopper first (custom gravel model)');
      const ghResult = await tryGraphHopperRouting(waypoints, { preferences });
      if (ghResult && ghResult.coordinates && ghResult.coordinates.length > 10) {
        console.log(`✅ GraphHopper provided ${profile} route`);
        return {
          ...ghResult,
          source: 'graphhopper_gravel',
          confidence: 1.0
        };
      }
      console.warn('⚠️ GraphHopper routing failed, falling back to BRouter');
      trackRouteBuilder('provider_fallback_chain_advanced', {
        from_provider: 'graphhopper',
        to_provider: 'brouter',
        failure_reason: 'graphhopper_no_route',
      });
    }

    // BRouter has dedicated gravel and MTB profiles that actively prioritize unpaved surfaces

    // Strategy 1: Try BRouter for gravel/MTB (the free specialist)
    console.log('🌾 Gravel/MTB route requested - using BRouter as PRIMARY (dedicated unpaved profiles)');
    const brouterProfile = profile === 'mountain' ? BROUTER_PROFILES.MTB : BROUTER_PROFILES.GRAVEL;
    const brouterResult = await tryBRouterRouting(waypoints, {
      profile: brouterProfile,
      preferences,
      trainingGoal,
      useHills,
    });

    if (brouterResult && brouterResult.coordinates && brouterResult.coordinates.length > 10) {
      console.log(`✅ BRouter provided ${profile} route - actively prioritizes unpaved roads`);
      return {
        ...brouterResult,
        source: 'brouter_gravel',
        confidence: 1.0 // Highest confidence for gravel - BRouter is the specialist
      };
    } else {
      console.warn('⚠️ BRouter routing failed, falling back to Stadia Maps');
      trackRouteBuilder('provider_fallback_chain_advanced', {
        from_provider: 'brouter',
        to_provider: 'stadia',
        failure_reason: 'brouter_no_route',
      });
    }

    // Strategy 2: Fall back to Stadia Maps for gravel
    if (isStadiaMapsAvailable()) {
      console.log('🗺️ Trying Stadia Maps as fallback for gravel route');
      const stadiaResult = await tryStadiaMapsRouting(waypoints, {
        profile,
        preferences,
        trainingGoal,
        userSpeed,
        useHills
      });

      if (stadiaResult && stadiaResult.coordinates && stadiaResult.coordinates.length > 10) {
        console.log('✅ Stadia Maps provided gravel route (fallback)');
        return {
          ...stadiaResult,
          source: 'stadia_maps',
          confidence: 0.8 // Lower confidence for gravel - Stadia allows but doesn't prefer gravel
        };
      }
    }
  } else if (brouterPrimaryRoadEnabled()) {
    // === ROAD/COMMUTING ROUTING STRATEGY (Phase 3c: BRouter Tribos Comfort PRIMARY) ===
    // Steers road clicks, drags, and generated legs directly by the rider's
    // Comfort 1–5 level (routing-profiles/tribos-road.brf) and returns exact
    // OSM way tags in the same call. Falls back to Stadia Maps → Mapbox.
    const avoid = avoidOptionsOf(preferences);
    const tribos = tribosParamsFor({
      surface: 'road',
      comfortLevel: comfortLevelOf(preferences),
      trafficTolerance: trafficToleranceOf(preferences),
      avoidMainRoads: avoid.mainRoads,
      avoidUnpaved: avoid.unpaved,
      useHills,
    });
    console.log(`🚴 Using BRouter Tribos Comfort ${tribos.comfort_level} as PRIMARY for ${profile}`);
    const brouterResult = await tryBRouterRouting(waypoints, {
      profile: BROUTER_PROFILES.TREKKING,
      preferences,
      trainingGoal,
      useHills,
      tribos,
      forceTribos: true,
    });

    if (brouterResult && brouterResult.coordinates && brouterResult.coordinates.length > 10) {
      console.log(`✅ BRouter Tribos provided ${profile} route (primary)`);
      return {
        ...brouterResult,
        source: 'brouter_road',
        confidence: 1.0,
      };
    }

    console.warn('⚠️ BRouter primary road routing failed, falling back to Stadia Maps');
    trackRouteBuilder('provider_fallback_chain_advanced', {
      from_provider: 'brouter',
      to_provider: 'stadia',
      failure_reason: 'brouter_no_route',
    });

    // Strategy 2: Fall back to Stadia Maps
    if (isStadiaMapsAvailable()) {
      const stadiaResult = await tryStadiaMapsRouting(waypoints, {
        profile,
        preferences,
        trainingGoal,
        userSpeed,
        useHills,
        alternates: alternates ? 2 : 0,
      });

      if (stadiaResult && stadiaResult.coordinates && stadiaResult.coordinates.length > 10) {
        console.log(`✅ Stadia Maps provided ${profile} route (fallback)`);
        return rerankByStress(
          waypoints,
          {
            ...stadiaResult,
            source: 'stadia_maps',
            confidence: 0.9,
          },
          { alternates, preferences },
        );
      }
    }
  } else {
    // === ROAD/COMMUTING ROUTING STRATEGY (legacy: Stadia Maps PRIMARY) ===
    // Stadia Maps (Valhalla) excels at paved cycling infrastructure
    // Training goal is now passed through to influence Valhalla costing parameters

    // Strategy 1: Try Stadia Maps FIRST for road/commuting
    if (isStadiaMapsAvailable()) {
      console.log(`🗺️ Using Stadia Maps as PRIMARY (training goal: ${trainingGoal})`);
      const stadiaResult = await tryStadiaMapsRouting(waypoints, {
        profile,
        preferences,
        trainingGoal,
        userSpeed,
        useHills,
        alternates: alternates ? 2 : 0
      });

      if (stadiaResult && stadiaResult.coordinates && stadiaResult.coordinates.length > 10) {
        const maneuverInfo = stadiaResult.maneuvers
          ? `, ${stadiaResult.maneuvers.turnsPerKm.toFixed(1)} turns/km`
          : '';
        console.log(`✅ Stadia Maps route optimized for ${trainingGoal}${maneuverInfo}`);
        return rerankByStress(
          waypoints,
          {
            ...stadiaResult,
            source: 'stadia_maps',
            confidence: 1.0
          },
          { alternates, preferences },
        );
      } else {
        console.warn('⚠️ Stadia Maps routing failed, falling back to BRouter');
        trackRouteBuilder('provider_fallback_chain_advanced', {
          from_provider: 'stadia',
          to_provider: 'brouter',
          failure_reason: 'stadia_no_route',
        });
      }
    }

    // Strategy 2: Fall back to BRouter with training-goal-aware profile selection
    // For recovery: use SAFETY profile (quietest roads)
    // For intervals/tempo: use FASTBIKE (smooth, fast roads)
    // For endurance: use TREKKING (balanced)
    const brouterProfile = selectBRouterProfile(
      trainingGoal,
      preferences?.surfaceType,
      trafficToleranceOf(preferences)
    );
    console.log(`🚴 Trying BRouter as fallback with profile: ${brouterProfile} (goal: ${trainingGoal})`);
    const brouterResult = await tryBRouterRouting(waypoints, {
      profile: brouterProfile,
      preferences,
      trainingGoal,
      useHills,
    });

    if (brouterResult && brouterResult.coordinates && brouterResult.coordinates.length > 10) {
      console.log('✅ BRouter provided cycling route (fallback)');
      return rerankByStress(
        waypoints,
        {
          ...brouterResult,
          source: 'brouter',
          confidence: 0.9
        },
        { alternates, preferences },
      );
    }
  }

  // Strategy 3: Try Mapbox as final fallback (for any profile)
  if (mapboxToken) {
    console.log('🔄 Falling back to Mapbox with cycling profile...');
    trackRouteBuilder('provider_fallback_chain_advanced', {
      from_provider: isGravelOrMTB || brouterPrimaryRoadEnabled() ? 'stadia' : 'brouter',
      to_provider: 'mapbox',
      failure_reason: 'primary_and_secondary_failed',
    });
    const mapboxResult = await tryMapboxRouting(waypoints, {
      preferences,
      trainingGoal,
      mapboxToken
    });

    if (mapboxResult && mapboxResult.coordinates && mapboxResult.coordinates.length > 10) {
      console.log('✅ Mapbox provided viable cycling route');
      return {
        ...mapboxResult,
        source: 'mapbox_fallback',
        confidence: 0.7 // Lowest confidence - basic cycling routing
      };
    }
  }

  console.warn('❌ All routing strategies failed');
  return null;
}

/** The rider's Comfort 1–5 from either preference shape, or null. */
function comfortLevelOf(preferences) {
  const level = preferences?.comfortLevel ?? preferences?.routingPreferences?.comfortLevel ?? null;
  return Number.isInteger(level) && level >= 1 && level <= 5 ? level : null;
}

/** The rider's traffic tolerance from either preference shape (flat or nested). */
function trafficToleranceOf(preferences) {
  return preferences?.routingPreferences?.trafficTolerance || preferences?.trafficTolerance || null;
}

/**
 * With `alternates` on and a tolerance below 'high', gather the alternate
 * lines for these waypoints (routeAlternates.ts), measure their stress and
 * keep the calmest within the detour allowance. The result carries
 * `alternate` metadata (which was chosen and what it gained) and the
 * chosen line's `stressSummary`. Any failure returns the primary untouched.
 */
async function rerankByStress(waypoints, primary, { alternates, preferences }) {
  const tolerance = trafficToleranceOf(preferences);
  if (!alternates || tolerance === 'high') return stripAlternates(primary);
  try {
    const candidates = await gatherCandidates(waypoints, primary, { tolerance });
    trackRouteBuilder('alternates_considered', {
      count: candidates.length,
      tolerance: tolerance ?? 'medium',
    });
    const pick = pickCalmest(candidates, tolerance);
    const chosen = candidates[pick.index];
    const alternate = {
      chosen_index: pick.index,
      considered: pick.considered,
      km_over_before: pick.km_over_before,
      km_over_after: pick.km_over_after,
      extra_km: pick.extra_km,
      source: chosen.source ?? null,
    };
    if (pick.index !== 0) {
      console.log(
        `🤫 Quieter line chosen (${chosen.source}): ${pick.km_over_before} → ${pick.km_over_after} km over tolerance, ${pick.extra_km >= 0 ? '+' : ''}${pick.extra_km} km`,
      );
      trackRouteBuilder('alternate_selected', {
        chosen_source: chosen.source ?? null,
        km_over_before: pick.km_over_before,
        km_over_after: pick.km_over_after,
        extra_km: pick.extra_km,
      });
    }
    return { ...stripAlternates(chosen), alternate, stressSummary: chosen.stressSummary ?? null };
  } catch (error) {
    console.warn('Alternate re-rank failed, keeping primary:', error?.message ?? error);
    return stripAlternates(primary);
  }
}

/** The alternates array is transport only; never cache or return it. */
function stripAlternates(route) {
  if (!route || !('alternates' in route)) return route;
  const { alternates: _drop, ...rest } = route;
  return rest;
}

/**
 * Try Stadia Maps routing (hosted Valhalla - PRIMARY for all cycling)
 */
async function tryStadiaMapsRouting(waypoints, options) {
  const { profile, preferences, trainingGoal, userSpeed, useHills = null, alternates = 0 } = options;
  const startMs = Date.now();
  trackRouteBuilder('generation_routing_called', {
    provider: 'stadia',
    profile,
    waypoint_count: waypoints?.length ?? 0,
  });

  try {
    console.log(`🗺️ Trying Stadia Maps with profile: ${profile}`);

    const result = await getStadiaMapsRoute(waypoints, {
      profile: profile,
      preferences: preferences,
      trainingGoal: trainingGoal,
      userSpeed: userSpeed,
      useHills: useHills,
      alternates
    });

    if (result && result.coordinates && result.coordinates.length > 0) {
      trackRouteBuilder('generation_routing_succeeded', {
        provider: 'stadia',
        duration_ms: Date.now() - startMs,
      });
      // T1.1: emit canonical suffixed fields. `distance` / `duration` are
      // kept as transitional aliases for callers that haven't migrated.
      const distance_m = result.distance_m ?? result.distance;
      const duration_s = result.duration_s ?? result.duration;
      return {
        coordinates: result.coordinates,
        distance_m,
        duration_s,
        distance: distance_m, // alias (deprecated)
        duration: duration_s, // alias (deprecated)
        elevationGain: result.elevationGain || 0,
        elevationLoss: result.elevationLoss || 0,
        confidence: result.confidence || 1.0,
        profile: profile,
        source: 'stadia_maps',
        maneuvers: result.maneuvers || null,
        trafficScore: result.trafficScore,
        quietnessScore: result.quietnessScore,
        roadClassification: result.roadClassification || null,
        infrastructureScore: result.infrastructureScore,
        // Valhalla alternates (two-location requests only), same shape.
        alternates: Array.isArray(result.alternates)
          ? result.alternates.map((alt) => ({
              ...alt,
              distance_m: alt.distance_m ?? alt.distance,
              duration_s: alt.duration_s ?? alt.duration,
              source: 'stadia_maps',
              profile,
            }))
          : []
      };
    }

    trackRouteBuilder('generation_routing_failed', {
      provider: 'stadia',
      duration_ms: Date.now() - startMs,
      failure_reason: 'empty_or_no_coordinates',
    });
    return null;
  } catch (error) {
    console.warn('Stadia Maps routing failed:', error);
    trackRouteBuilder('generation_routing_failed', {
      provider: 'stadia',
      duration_ms: Date.now() - startMs,
      failure_reason: truncateErrorMessage(error?.message ?? String(error)),
    });
    return null;
  }
}

/**
 * Try GraphHopper routing (keyed; the gravel custom_model aggressively
 * prefers unpaved surfaces). Both gravel and mountain map to the gravel
 * custom model — GH's dedicated mtb profile needs a paid plan.
 */
async function tryGraphHopperRouting(waypoints, options) {
  const { preferences } = options;
  const startMs = Date.now();
  trackRouteBuilder('generation_routing_called', {
    provider: 'graphhopper',
    profile: 'gravel',
    waypoint_count: waypoints?.length ?? 0,
  });

  try {
    const result = await getGraphHopperCyclingDirections(waypoints, {
      profile: GRAPHHOPPER_PROFILES.GRAVEL,
      preferences,
    });

    if (result && result.coordinates && result.coordinates.length > 0) {
      trackRouteBuilder('generation_routing_succeeded', {
        provider: 'graphhopper',
        duration_ms: Date.now() - startMs,
      });
      return {
        coordinates: result.coordinates,
        distance_m: result.distance_m,
        duration_s: result.duration_s,
        distance: result.distance_m,
        duration: result.duration_s,
        elevationGain: result.elevation?.ascent || 0,
        elevationLoss: result.elevation?.descent || 0,
        confidence: result.confidence || 0.9,
        profile: 'gravel',
        source: 'graphhopper'
      };
    }

    trackRouteBuilder('generation_routing_failed', {
      provider: 'graphhopper',
      duration_ms: Date.now() - startMs,
      failure_reason: 'empty_or_no_coordinates',
    });
    return null;
  } catch (error) {
    console.warn('GraphHopper routing failed:', error);
    trackRouteBuilder('generation_routing_failed', {
      provider: 'graphhopper',
      duration_ms: Date.now() - startMs,
      failure_reason: truncateErrorMessage(error?.message ?? String(error)),
    });
    return null;
  }
}

/**
 * Try BRouter routing (FREE, excellent for gravel/unpaved roads)
 */
async function tryBRouterRouting(waypoints, options) {
  const { profile, preferences, trainingGoal, useHills = null, tribos, forceTribos = false } = options;
  const brouterProfile =
    profile || selectBRouterProfile(trainingGoal, preferences?.surfaceType, trafficToleranceOf(preferences));
  const startMs = Date.now();
  trackRouteBuilder('generation_routing_called', {
    provider: 'brouter',
    profile: brouterProfile,
    waypoint_count: waypoints?.length ?? 0,
  });

  try {
    console.log(`🚴 Trying BRouter with profile: ${brouterProfile}`);
    const avoid = avoidOptionsOf(preferences);

    const result = await getBRouterDirections(waypoints, {
      profile: brouterProfile,
      // With Tribos profiles on, the named profile is rendered at the
      // rider's tolerance (brouter.js tribosForProfileName).
      tolerance: trafficToleranceOf(preferences),
      // Comfort 1–5 is finer than the tolerance; the Tribos profile uses it
      // when present (brouter.js tribosForProfileName).
      comfortLevel: comfortLevelOf(preferences),
      avoidMainRoads: avoid.mainRoads,
      avoidUnpaved: avoid.unpaved,
      useHills,
      ...(tribos ? { tribos } : {}),
      ...(forceTribos ? { forceTribos: true } : {}),
    });

    if (result && result.coordinates && result.coordinates.length > 0) {
      trackRouteBuilder('generation_routing_succeeded', {
        provider: 'brouter',
        duration_ms: Date.now() - startMs,
      });
      const distance_m = result.distance_m ?? result.distance;
      const duration_s = result.duration_s ?? result.duration;
      return {
        coordinates: result.coordinates,
        distance_m,
        duration_s,
        distance: distance_m,
        duration: duration_s,
        elevationGain: result.elevation?.ascent || 0,
        elevationLoss: result.elevation?.descent || 0,
        confidence: result.confidence || 0.9,
        profile: brouterProfile,
        source: 'brouter',
        // Per-segment OSM tags parsed from BRouter's messages table (see
        // wayTags.ts); [] when the instance didn't return them.
        taggedWays: result.taggedWays || []
      };
    }

    trackRouteBuilder('generation_routing_failed', {
      provider: 'brouter',
      duration_ms: Date.now() - startMs,
      failure_reason: 'empty_or_no_coordinates',
    });
    return null;
  } catch (error) {
    console.warn('BRouter routing failed:', error);
    trackRouteBuilder('generation_routing_failed', {
      provider: 'brouter',
      duration_ms: Date.now() - startMs,
      failure_reason: truncateErrorMessage(error?.message ?? String(error)),
    });
    return null;
  }
}

/**
 * Try Mapbox routing with cycling profile
 */
async function tryMapboxRouting(waypoints, options) {
  const { preferences, trainingGoal, mapboxToken } = options;
  const startMs = Date.now();
  trackRouteBuilder('generation_routing_called', {
    provider: 'mapbox',
    profile: 'cycling',
    waypoint_count: waypoints?.length ?? 0,
  });

  try {
    console.log('🗺️ Trying Mapbox Directions API...');

    // Format coordinates for Mapbox
    const coordinates = waypoints.map(([lon, lat]) => `${lon},${lat}`).join(';');

    // Ferries are forbidden, 100% — exclude them at request time (Mapbox
    // doesn't return per-segment way tags, so this is the only ferry defense
    // on the Mapbox path).
    const url = `https://api.mapbox.com/directions/v5/mapbox/cycling/${coordinates}?` +
      `geometries=geojson&overview=full&exclude=ferry&access_token=${mapboxToken}`;

    const response = await fetch(url);

    if (!response.ok) {
      console.error('Mapbox API error:', response.status);
      trackRouteBuilder('generation_routing_failed', {
        provider: 'mapbox',
        duration_ms: Date.now() - startMs,
        failure_reason: `http_${response.status}`,
      });
      return null;
    }

    const data = await response.json();

    if (!data.routes || data.routes.length === 0) {
      console.warn('No routes from Mapbox');
      trackRouteBuilder('generation_routing_failed', {
        provider: 'mapbox',
        duration_ms: Date.now() - startMs,
        failure_reason: 'empty_routes',
      });
      return null;
    }

    const route = data.routes[0];

    trackRouteBuilder('generation_routing_succeeded', {
      provider: 'mapbox',
      duration_ms: Date.now() - startMs,
    });
    return {
      coordinates: route.geometry.coordinates,
      distance_m: route.distance,
      duration_s: route.duration,
      distance: route.distance, // legacy alias (meters)
      duration: route.duration, // legacy alias (seconds)
      elevationGain: 0, // Mapbox basic doesn't include elevation
      elevationLoss: 0,
      confidence: 0.8,
      profile: 'cycling',
      source: 'mapbox'
    };

  } catch (error) {
    console.warn('Mapbox routing failed:', error);
    trackRouteBuilder('generation_routing_failed', {
      provider: 'mapbox',
      duration_ms: Date.now() - startMs,
      failure_reason: truncateErrorMessage(error?.message ?? String(error)),
    });
    return null;
  }
}

/**
 * Get routing strategy description for user feedback
 */
export function getRoutingStrategyDescription(route) {
  if (!route) return 'No route available';

  // Check for gravel profile first
  if (route.profile === 'gravel') {
    return 'Prioritized dirt roads, trails, and unpaved surfaces';
  }

  switch (route.source) {
    case 'stadia_maps':
      return 'Powered by Valhalla - optimized for bike paths and cycling infrastructure';
    case 'brouter':
    case 'brouter_gravel':
      return 'Optimized for gravel riding with unpaved surface preference';
    case 'mapbox_fallback':
      return 'Standard cycling route via Mapbox';
    default:
      return 'Standard routing';
  }
}

/**
 * Check if BRouter is available (public service, always available)
 */
export function isBRouterAvailable() {
  return true;
}

/**
 * Get human-readable label for a routing source identifier
 * @param {string} source - Routing source (e.g. 'stadia_maps', 'brouter')
 * @returns {string} Human-readable label
 */
export function getRoutingSourceLabel(source) {
  switch (source) {
    case 'stadia_maps': return 'Stadia Maps (Valhalla)';
    case 'brouter': return 'BRouter';
    case 'brouter_gravel': return 'BRouter Gravel';
    case 'mapbox_fallback': return 'Mapbox';
    case 'iterative_quarter_loop': return 'Iterative Builder (Loop)';
    case 'iterative_out_and_back': return 'Iterative Builder (Out & Back)';
    case 'iterative_point_to_point': return 'Iterative Builder (P2P)';
    case 'iterative_builder': return 'Iterative Builder';
    default: return source || 'Unknown';
  }
}

export default {
  getSmartCyclingRoute,
  getRoutingStrategyDescription,
  getRoutingSourceLabel,
  isBRouterAvailable
};
