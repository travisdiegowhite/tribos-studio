import { describe, it, expect } from 'vitest';
import {
  ROUTE_EDIT_TOOLS,
  normalizeRouteEdit,
  correctUnconvertedMiles,
  riderMileFigures,
} from './routeEditTools.js';

const SNAPSHOT = { stats: { distance_km: 28, elevation_gain_m: 320, duration_s: 3600 } };

describe('ROUTE_EDIT_TOOLS', () => {
  it('exposes a single apply_route_edit tool with intent + reasoning required', () => {
    expect(ROUTE_EDIT_TOOLS).toHaveLength(1);
    const tool = ROUTE_EDIT_TOOLS[0];
    expect(tool.name).toBe('apply_route_edit');
    expect(tool.input_schema.required).toEqual(['intent', 'reasoning']);
  });
});

describe('normalizeRouteEdit — validation', () => {
  it('rejects missing input', () => {
    expect(normalizeRouteEdit(null, SNAPSHOT).ok).toBe(false);
  });

  it('rejects a missing intent', () => {
    expect(normalizeRouteEdit({ reasoning: 'x' }, SNAPSHOT).ok).toBe(false);
  });

  it('rejects an unknown intent', () => {
    const r = normalizeRouteEdit({ intent: 'teleport', reasoning: 'x' }, SNAPSHOT);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/unknown intent/);
  });

});

describe('normalizeRouteEdit — simple intents', () => {
  it('normalizes parameterless intents to a bare editIntent', () => {
    for (const intent of ['flatten', 'add_climbing', 'surface_gravel', 'surface_paved', 'scenic', 'faster', 'reverse', 'restore_previous']) {
      const r = normalizeRouteEdit({ intent, reasoning: 'because' }, SNAPSHOT);
      expect(r.ok).toBe(true);
      expect(r.editIntent).toEqual({ intent });
      expect(r.reasoning).toBe('because');
      expect(typeof r.summary).toBe('string');
    }
  });
});

describe('normalizeRouteEdit — elevation intents', () => {
  it('forwards elevation_delta_m for add_climbing', () => {
    const r = normalizeRouteEdit(
      { intent: 'add_climbing', elevation_delta_m: 600, reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'add_climbing', elevationDeltaM: 600 });
    expect(r.summary).toMatch(/600 m/);
  });

  it('coerces the sign for flatten (a positive amount still means a reduction)', () => {
    for (const raw of [300, -300]) {
      const r = normalizeRouteEdit(
        { intent: 'flatten', elevation_delta_m: raw, reasoning: 'x' },
        SNAPSHOT,
      );
      expect(r.ok).toBe(true);
      expect(r.editIntent.elevationDeltaM).toBe(-300);
    }
  });

  it('keeps add_climbing deltas positive even when Claude sends a negative', () => {
    const r = normalizeRouteEdit(
      { intent: 'add_climbing', elevation_delta_m: -600, reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent.elevationDeltaM).toBe(600);
  });

  it('forwards target_distance_km for elevation edits', () => {
    const r = normalizeRouteEdit(
      { intent: 'add_climbing', elevation_delta_m: 600, target_distance_km: 28.04, reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent.targetDistanceKm).toBe(28);
  });

  it('omits both fields when not provided', () => {
    const r = normalizeRouteEdit({ intent: 'add_climbing', reasoning: 'x' }, SNAPSHOT);
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'add_climbing' });
  });
});

describe('normalizeRouteEdit — restore_previous', () => {
  it('is in the tool schema enum', () => {
    const enumValues = ROUTE_EDIT_TOOLS[0].input_schema.properties.intent.enum;
    expect(enumValues).toContain('restore_previous');
  });

  it('normalizes with no parameters', () => {
    const r = normalizeRouteEdit({ intent: 'restore_previous', reasoning: 'rider asked to undo' }, SNAPSHOT);
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'restore_previous' });
    expect(r.summary).toMatch(/previous version/i);
  });
});

describe('normalizeRouteEdit — distance intents', () => {
  it('converts an absolute target into a delta distanceModifier', () => {
    const r = normalizeRouteEdit(
      { intent: 'longer', target_distance_km: 45, reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent.intent).toBe('longer');
    expect(r.editIntent.distanceModifier).toBeCloseTo(17, 5);
  });

  it('handles a shorter target', () => {
    const r = normalizeRouteEdit(
      { intent: 'shorter', target_distance_km: 20, reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent.distanceModifier).toBeCloseTo(8, 5);
  });

  it('omits distanceModifier when no target is given (v1 uses its 20% default)', () => {
    const r = normalizeRouteEdit({ intent: 'longer', reasoning: 'x' }, SNAPSHOT);
    expect(r.ok).toBe(true);
    expect(r.editIntent.distanceModifier).toBeUndefined();
  });

  it('omits distanceModifier when current distance is unknown', () => {
    const r = normalizeRouteEdit(
      { intent: 'longer', target_distance_km: 45, reasoning: 'x' },
      { stats: {} },
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent.distanceModifier).toBeUndefined();
  });
});

describe('normalizeRouteEdit — location intents', () => {
  it('carries the location through for avoid/detour', () => {
    const r = normalizeRouteEdit(
      { intent: 'avoid', avoid_location: '  Highway 7  ', reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'avoid', location: 'Highway 7' });
  });

  it('rejects avoid/detour without a location so Claude asks', () => {
    for (const intent of ['avoid', 'detour']) {
      const r = normalizeRouteEdit({ intent, reasoning: 'x' }, SNAPSHOT);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/needs a location/);
    }
  });
});

describe('normalizeRouteEdit — shift_direction', () => {
  it('carries a valid compass direction through (case-insensitive)', () => {
    const r = normalizeRouteEdit(
      { intent: 'shift_direction', direction: 'West', reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'shift_direction', direction: 'west' });
  });

  it("forwards road_preference 'quiet' and reflects it in the summary", () => {
    const r = normalizeRouteEdit(
      { intent: 'shift_direction', direction: 'west', road_preference: 'quiet', reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({
      intent: 'shift_direction',
      direction: 'west',
      roadPreference: 'quiet',
    });
    expect(r.summary).toMatch(/quieter roads/i);
  });

  it('ignores default/unknown road_preference values', () => {
    for (const road_preference of [undefined, 'default', 'loud', 42]) {
      const r = normalizeRouteEdit(
        { intent: 'shift_direction', direction: 'west', road_preference, reasoning: 'x' },
        SNAPSHOT,
      );
      expect(r.ok).toBe(true);
      expect(r.editIntent).toEqual({ intent: 'shift_direction', direction: 'west' });
    }
  });

  it('the schema teaches relocation semantics and exposes road_preference', () => {
    const schema = ROUTE_EDIT_TOOLS[0].input_schema;
    expect(schema.properties.road_preference.enum).toEqual(['quiet', 'default']);
    const intentDesc = schema.properties.intent.description;
    expect(intentDesc).toMatch(/RELOCATES/);
    expect(intentDesc).toMatch(/CANNOT move the route/i);
    expect(intentDesc).toMatch(/more rural/i);
  });

  it('rejects a missing or invalid direction so Claude asks', () => {
    for (const direction of [undefined, 'up', 'norteast']) {
      const r = normalizeRouteEdit(
        { intent: 'shift_direction', direction, reasoning: 'x' },
        SNAPSHOT,
      );
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/compass direction/);
    }
  });
});

describe('normalizeRouteEdit — add_waypoint', () => {
  it('carries a valid [lng, lat] coordinate through', () => {
    const r = normalizeRouteEdit(
      { intent: 'add_waypoint', waypoint_coords: [-105.27, 40.01], reasoning: 'x' },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'add_waypoint', waypoint: [-105.27, 40.01] });
  });

  it('rejects missing or out-of-range coordinates', () => {
    for (const waypoint_coords of [undefined, [200, 10], [-105], ['x', 'y']]) {
      const r = normalizeRouteEdit(
        { intent: 'add_waypoint', waypoint_coords, reasoning: 'x' },
        SNAPSHOT,
      );
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/longitude, latitude/);
    }
  });
});

describe('normalizeRouteEdit — distances the rider gave in miles', () => {
  const BOULDER = { stats: { distance_km: 65, elevation_gain_m: 270, duration_s: 9000 } };

  it('finds mile figures, not minutes or km', () => {
    expect(riderMileFigures('make it closer to 70 miles')).toEqual([70]);
    expect(riderMileFigures('a 50mi loop, about 90 minutes')).toEqual([50]);
    expect(riderMileFigures('80 km or 50 miles')).toEqual([50]);
    expect(riderMileFigures('make it 40 km')).toEqual([]);
  });

  it('converts a mile figure passed as km (2026-12: "70 miles" built 40 mi)', () => {
    const r = normalizeRouteEdit(
      { intent: 'longer', target_distance_km: 70, reasoning: 'x' },
      BOULDER,
      { message: 'make it closer to 70 miles' },
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent.targetDistanceKm).toBe(112.7);
    expect(r.editIntent.intent).toBe('longer');
  });

  it('leaves a converted target alone', () => {
    expect(correctUnconvertedMiles(112.7, 'make it 70 miles')).toBe(112.7);
    expect(correctUnconvertedMiles(70, 'make it 70 km')).toBe(70);
    expect(correctUnconvertedMiles(70, undefined)).toBe(70);
  });

  it('lets shift_direction carry the new distance', () => {
    const r = normalizeRouteEdit(
      { intent: 'shift_direction', direction: 'east', road_preference: 'quiet', target_distance_km: 70, reasoning: 'x' },
      BOULDER,
      { message: 'more rural, and make it 70 miles' },
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toMatchObject({ intent: 'shift_direction', direction: 'east', targetDistanceKm: 112.7 });
    expect(r.summary).toMatch(/~113 km/);
  });

  it('a shift without a distance keeps the current one', () => {
    const r = normalizeRouteEdit({ intent: 'shift_direction', direction: 'east', reasoning: 'x' }, BOULDER);
    expect(r.editIntent.targetDistanceKm).toBeUndefined();
  });
});

describe('normalizeRouteEdit — comfort edits (fit_comfort, avoid_stretch)', () => {
  it('accepts fit_comfort as a corridor comfort edit', () => {
    const r = normalizeRouteEdit({ intent: 'fit_comfort', reasoning: 'quieter roads' }, SNAPSHOT);
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({ intent: 'fit_comfort' });
    expect(r.summary).toMatch(/comfort/i);
  });

  it('accepts avoid_stretch with stretch_coords and optional road name', () => {
    const r = normalizeRouteEdit(
      {
        intent: 'avoid_stretch',
        stretch_coords: [-105.21, 40.02],
        avoid_location: 'US 36',
        reasoning: 'flagged busy stretch',
      },
      SNAPSHOT,
    );
    expect(r.ok).toBe(true);
    expect(r.editIntent).toEqual({
      intent: 'avoid_stretch',
      stretchCoords: [-105.21, 40.02],
      location: 'US 36',
    });
    expect(r.summary).toContain('US 36');
  });

  it('rejects avoid_stretch when neither stretch_coords nor avoid_location is provided', () => {
    const r = normalizeRouteEdit({ intent: 'avoid_stretch', reasoning: 'missing coords' }, SNAPSHOT);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/stretch_coords/i);
  });
});

