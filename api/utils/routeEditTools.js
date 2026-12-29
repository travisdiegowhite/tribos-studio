// Route-edit tool definitions and validation for /api/route-coach.
//
// Unit 4 (PR-4A). The endpoint exposes a single tool, apply_route_edit,
// that constrains Claude to route-editing actions.
//
// Geometry mutation runs CLIENT-SIDE. The route-builder routing stack
// (Stadia/BRouter via src/utils/aiRouteEditService.js) is browser-coupled
// and cannot run inside a Vercel function, so the server's job is to
// validate Claude's tool call and return a normalized `editIntent`. The
// client (PR-4B) feeds that straight into v1's `applyRouteEdit`.
//
// `editIntent` mirrors the relevant fields of `classifyEditIntent`'s
// output in src/utils/aiRouteEditService.js — keep them in sync.

export const ROUTE_EDIT_TOOLS = [
  {
    name: 'apply_route_edit',
    description:
      "Apply a geometric change to the rider's current route. Use this " +
      "once you have decided on a specific modification the rider asked " +
      "for. Describe the change in prose first, then call this tool. The " +
      "structured parameters are mechanical instructions to the routing " +
      "engine, not user-facing copy.",
    input_schema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          enum: [
            'flatten',
            'add_climbing',
            'surface_gravel',
            'surface_paved',
            'scenic',
            'fit_comfort',
            'avoid_stretch',
            'faster',
            'shorter',
            'longer',
            'avoid',
            'detour',
            'reverse',
            'shift_direction',
            'add_waypoint',
            'restore_previous',
          ],
          description:
            'The editing operation to apply. What each one can and cannot do:\n' +
            '- flatten / add_climbing / surface_gravel / surface_paved / ' +
            'scenic / fit_comfort / faster: re-route the SAME corridor through anchors on ' +
            'the current route. They change road choice (quieter streets, ' +
            'gravel, less climbing) but CANNOT move the route to a ' +
            'different area.\n' +
            '- fit_comfort: re-routes the current corridor using the rider\'s ' +
            'Comfort 1–5 profile to reduce stretches above their comfort level.\n' +
            '- avoid_stretch: routes around a specific flagged or busy stretch ' +
            'on the current route using its midpoint coordinate (set stretch_coords, ' +
            'and optionally avoid_location for the road name).\n' +
            '- shift_direction: RELOCATES the body of the route toward a ' +
            'compass direction while keeping the start point and roughly ' +
            'the same distance (or target_distance_km when set — set it ' +
            'whenever the rider also named a new distance) — the ONLY ' +
            'intent that can move a route out ' +
            'of its current area. For "more rural", "get out of the city", ' +
            '"quieter area", or "less suburban" requests: pick the ' +
            'direction that leads toward open country using your knowledge ' +
            "of the geography around the route's start coordinates, and " +
            "set road_preference to 'quiet'.\n" +
            '- shorter / longer: change total distance (set ' +
            'target_distance_km).\n' +
            '- avoid / detour: route around or through a named place ' +
            '(set avoid_location).\n' +
            '- add_waypoint: route through an exact coordinate.\n' +
            '- reverse: ride the same route the other way around.\n' +
            '- restore_previous: undo — go back one version from this ' +
            'conversation (no other parameters needed).',
        },
        target_distance_km: {
          type: 'number',
          description:
            'For shorter/longer, and for shift_direction when the rider ' +
            'also asked for a new distance: the new TOTAL target distance ' +
            'in KILOMETERS (not the delta). Convert miles first: 70 mi is ' +
            '112.7 km, not 70.',
        },
        elevation_delta_m: {
          type: 'number',
          description:
            'For flatten/add_climbing: the elevation gain change the rider ' +
            'asked for, in meters (negative = flatten). Drives how ' +
            'aggressively the routing engine seeks or avoids hills — ' +
            'always set it when the rider gave an amount.',
        },
        avoid_location: {
          type: 'string',
          description:
            'For avoid/detour (and optional road label for avoid_stretch): ' +
            'free-text location or road name to route around or through.',
        },
        stretch_coords: {
          type: 'array',
          description:
            'For avoid_stretch: the [longitude, latitude] midpoint coordinate ' +
            'of the flagged stretch to route around (from the ROAD COMFORT block).',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
        },
        direction: {
          type: 'string',
          enum: [
            'north',
            'south',
            'east',
            'west',
            'northeast',
            'northwest',
            'southeast',
            'southwest',
          ],
          description: 'For shift_direction: which way to bias the route.',
        },
        road_preference: {
          type: 'string',
          enum: ['quiet', 'default'],
          description:
            "For shift_direction: 'quiet' biases the rebuilt route onto " +
            'low-traffic rural and residential roads. Set it whenever the ' +
            'rider asked for rural, quiet, or low-traffic riding.',
        },
        waypoint_coords: {
          type: 'array',
          description:
            'For add_waypoint: a [longitude, latitude] coordinate to ' +
            'route through.',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
        },
        reasoning: {
          type: 'string',
          description:
            'Brief internal note on why this edit fits the request ' +
            '(not shown to the rider).',
        },
      },
      required: ['intent', 'reasoning'],
    },
  },
];

// v1 intents the client's applyRouteEdit can execute today.
// restore_previous is executed by the chat layer's checkpoint stack
// (applyAIEditViaCoach) rather than the geometry engine.
const IMPLEMENTED_INTENTS = new Set([
  'flatten',
  'add_climbing',
  'surface_gravel',
  'surface_paved',
  'scenic',
  'fit_comfort',
  'avoid_stretch',
  'faster',
  'shorter',
  'longer',
  'avoid',
  'detour',
  'reverse',
  'shift_direction',
  'add_waypoint',
  'restore_previous',
]);

// Conversational-only intents — defined in the schema so Claude can
// reach for them, but not yet wired to geometry. normalizeRouteEdit
// rejects these so Claude recovers gracefully (picks a real intent or
// tells the rider it can't do that yet). Currently empty — all schema
// intents are implemented — but the guard stays for future deferrals.
const DEFERRED_INTENTS = new Set([]);

const VALID_DIRECTIONS = new Set([
  'north',
  'south',
  'east',
  'west',
  'northeast',
  'northwest',
  'southeast',
  'southwest',
]);

const SIMPLE_SUMMARY = {
  flatten: 'Re-route to minimize climbing',
  add_climbing: 'Re-route to add more climbing',
  surface_gravel: 'Shift the route toward gravel and unpaved paths',
  surface_paved: 'Shift the route toward paved surfaces',
  scenic: 'Prefer bike paths and quieter roads',
  fit_comfort: 'Re-route onto roads within your comfort level',
  faster: 'Find a more direct route',
  reverse: 'Reverse the route direction',
  restore_previous: 'Restore the previous version of the route',
};

const KM_PER_MI = 1.609344;

/**
 * Distances the rider gave in miles ("70 miles", "50mi"), unless they gave
 * the same number in km too.
 *
 * @param {string} message
 * @returns {number[]}
 */
export function riderMileFigures(message) {
  if (typeof message !== 'string' || !message) return [];
  const text = message.toLowerCase().replace(/,(?=\d{3})/g, '');
  const miles = [...text.matchAll(/(\d+(?:\.\d+)?)\s*-?\s*(?:mi|mile|miles)\b/g)].map((m) => Number(m[1]));
  const km = new Set(
    [...text.matchAll(/(\d+(?:\.\d+)?)\s*-?\s*(?:km|k|kms|kilometers?|kilometres?)\b/g)].map((m) => Number(m[1])),
  );
  return miles.filter((n) => Number.isFinite(n) && n > 0 && !km.has(n));
}

/**
 * The tool takes km. When the rider said "70 miles" and the call carries
 * target_distance_km: 70, the miles were never converted (2026-12: "make it
 * closer to 70 miles" built 40 mi). Convert it here rather than build the
 * wrong ride.
 *
 * @param {number} targetKm
 * @param {string} [message]
 * @returns {number}
 */
export function correctUnconvertedMiles(targetKm, message) {
  if (!Number.isFinite(targetKm) || targetKm <= 0) return targetKm;
  const hit = riderMileFigures(message).find((mi) => Math.abs(mi - targetKm) <= 0.5);
  return hit != null ? hit * KM_PER_MI : targetKm;
}

/**
 * Validate and normalize an apply_route_edit tool call into an editIntent
 * the client can pass to v1's applyRouteEdit.
 *
 * @param {object} input - The tool_use input from Claude.
 * @param {object} routeSnapshot - { stats: { distance_km, ... }, ... }
 * @param {{ message?: string }} [context] - The rider's message, used to
 *   catch a mile figure passed as km.
 * @returns {{ ok: true, intent: string, editIntent: object, reasoning: string, summary: string }
 *          | { ok: false, reason: string }}
 */
export function normalizeRouteEdit(input, routeSnapshot, context = {}) {
  if (!input || typeof input !== 'object') {
    return { ok: false, reason: 'missing tool input' };
  }

  const { intent } = input;
  if (typeof intent !== 'string' || !intent) {
    return { ok: false, reason: 'intent is required' };
  }
  if (DEFERRED_INTENTS.has(intent)) {
    return {
      ok: false,
      reason:
        `the "${intent}" edit is not available yet — describe it to the ` +
        'rider and offer a supported alternative instead',
    };
  }
  if (!IMPLEMENTED_INTENTS.has(intent)) {
    return { ok: false, reason: `unknown intent "${intent}"` };
  }

  const reasoning = typeof input.reasoning === 'string' ? input.reasoning : '';
  const targetKmIn = correctUnconvertedMiles(Number(input.target_distance_km), context?.message);

  switch (intent) {
    case 'flatten':
    case 'add_climbing': {
      const editIntent = { intent };
      let summary = SIMPLE_SUMMARY[intent];

      // Forward the rider's elevation target so the client can steer the
      // routing engine toward the implied gain instead of the extremes.
      const rawDeltaM = Number(input.elevation_delta_m);
      if (Number.isFinite(rawDeltaM) && rawDeltaM !== 0) {
        // flatten means LESS climbing — coerce the sign so a positive
        // "flatten by 300m" from Claude still reads as a reduction.
        const deltaM =
          intent === 'flatten' ? -Math.abs(rawDeltaM) : Math.abs(rawDeltaM);
        editIntent.elevationDeltaM = Math.round(deltaM);
        summary =
          intent === 'flatten'
            ? `Re-route to cut ~${Math.abs(editIntent.elevationDeltaM)} m of climbing`
            : `Re-route to add ~${editIntent.elevationDeltaM} m of climbing`;
      }

      if (Number.isFinite(targetKmIn) && targetKmIn > 0) {
        editIntent.targetDistanceKm = Number(targetKmIn.toFixed(1));
      }

      return { ok: true, intent, editIntent, reasoning, summary };
    }

    case 'surface_gravel':
    case 'surface_paved':
    case 'scenic':
    case 'fit_comfort':
    case 'faster':
    case 'reverse':
    case 'restore_previous':
      return {
        ok: true,
        intent,
        editIntent: { intent },
        reasoning,
        summary: SIMPLE_SUMMARY[intent],
      };

    case 'avoid_stretch': {
      const coords = input.stretch_coords;
      const lng = Array.isArray(coords) ? Number(coords[0]) : NaN;
      const lat = Array.isArray(coords) ? Number(coords[1]) : NaN;
      const validCoords =
        Array.isArray(coords) &&
        coords.length === 2 &&
        Number.isFinite(lng) &&
        Number.isFinite(lat) &&
        lng >= -180 &&
        lng <= 180 &&
        lat >= -90 &&
        lat <= 90;
      const location =
        typeof input.avoid_location === 'string' ? input.avoid_location.trim() : '';
      if (!validCoords && !location) {
        return {
          ok: false,
          reason:
            'the "avoid_stretch" edit needs stretch_coords ([longitude, latitude] ' +
            'from the ROAD COMFORT list) or avoid_location (road name)',
        };
      }
      const editIntent = {
        intent,
        ...(validCoords ? { stretchCoords: [lng, lat] } : {}),
        ...(location ? { location } : {}),
      };
      const summary = location
        ? `Route around the flagged stretch on ${location}`
        : 'Route around the flagged stretch';
      return { ok: true, intent, editIntent, reasoning, summary };
    }

    case 'shift_direction': {
      const direction =
        typeof input.direction === 'string' ? input.direction.trim().toLowerCase() : '';
      if (!VALID_DIRECTIONS.has(direction)) {
        return {
          ok: false,
          reason:
            'the "shift_direction" edit needs a compass direction — ask the ' +
            'rider which way to bias the route (e.g. north, southwest)',
        };
      }
      const editIntent = { intent, direction };
      let summary = `Shift the route toward the ${direction}`;
      if (input.road_preference === 'quiet') {
        editIntent.roadPreference = 'quiet';
        summary = `Shift the route toward the ${direction} on quieter roads`;
      }
      // A relocation rebuilds the loop, so it can be built at the new
      // distance outright; a separate longer/shorter after it often
      // couldn't stretch the rebuilt loop far enough.
      if (Number.isFinite(targetKmIn) && targetKmIn > 0) {
        editIntent.targetDistanceKm = Number(targetKmIn.toFixed(1));
        summary += ` at ~${targetKmIn.toFixed(0)} km`;
      }
      return { ok: true, intent, editIntent, reasoning, summary };
    }

    case 'add_waypoint': {
      const coords = input.waypoint_coords;
      const lng = Array.isArray(coords) ? Number(coords[0]) : NaN;
      const lat = Array.isArray(coords) ? Number(coords[1]) : NaN;
      const valid =
        Array.isArray(coords) &&
        coords.length === 2 &&
        Number.isFinite(lng) &&
        Number.isFinite(lat) &&
        lng >= -180 &&
        lng <= 180 &&
        lat >= -90 &&
        lat <= 90;
      if (!valid) {
        return {
          ok: false,
          reason:
            'the "add_waypoint" edit needs a valid [longitude, latitude] ' +
            'coordinate to route through',
        };
      }
      return {
        ok: true,
        intent,
        editIntent: { intent, waypoint: [lng, lat] },
        reasoning,
        summary: 'Route through the added waypoint',
      };
    }

    case 'shorter':
    case 'longer': {
      const currentKm = Number(routeSnapshot?.stats?.distance_km);
      const targetKm = targetKmIn;
      let resolvedIntent = intent;
      const editIntent = { intent: resolvedIntent };
      let summary = `Make the route ${resolvedIntent}`;

      if (Number.isFinite(targetKm) && targetKm > 0) {
        // The absolute target is what the rider actually said. The client
        // converges on it and reports what it delivered; the delta below is
        // kept for older clients that only understand distanceModifier.
        editIntent.targetDistanceKm = Number(targetKm.toFixed(1));
        if (Number.isFinite(currentKm) && currentKm > 0) {
          const delta = Math.abs(targetKm - currentKm);
          if (delta > 0) {
            // v1's applyShorter/LongerEdit treat distanceModifier as a
            // delta in km (amount to cut / add), not an absolute total.
            editIntent.distanceModifier = Number(delta.toFixed(1));
          }
          // Trust the numbers over the label: asking to go "longer" with a
          // target below the current distance means shorten, and vice versa.
          // The delta is an absolute value, so previously the label alone
          // decided direction and a mislabelled edit extended a route that
          // should have shrunk.
          resolvedIntent = targetKm < currentKm ? 'shorter' : 'longer';
          editIntent.intent = resolvedIntent;
        }
        summary =
          `${resolvedIntent === 'longer' ? 'Extend' : 'Shorten'} the route to ` +
          `~${targetKm.toFixed(0)} km`;
      }

      return { ok: true, intent: resolvedIntent, editIntent, reasoning, summary };
    }

    case 'avoid':
    case 'detour': {
      const location =
        typeof input.avoid_location === 'string'
          ? input.avoid_location.trim()
          : '';
      if (!location) {
        return {
          ok: false,
          reason:
            `the "${intent}" edit needs a location — ask the rider what ` +
            `to ${intent === 'avoid' ? 'avoid' : 'route through'}`,
        };
      }
      return {
        ok: true,
        intent,
        editIntent: { intent, location },
        reasoning,
        summary:
          intent === 'avoid'
            ? `Route around "${location}"`
            : `Detour through "${location}"`,
      };
    }

    default:
      return { ok: false, reason: `unhandled intent "${intent}"` };
  }
}

export default { ROUTE_EDIT_TOOLS, normalizeRouteEdit };
