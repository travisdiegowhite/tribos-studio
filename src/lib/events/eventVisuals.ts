/**
 * What the event list's colors and maps mean, in one place.
 *
 * One meaning per color (house rule: every visual carries real meaning):
 *   event type → the row's 4 px left bar and the map's state fill
 *   lime wash  → a race the rider is going to or has in their season
 *   ink band   → a month
 * Date status keeps its own chip styling (EventsTab STATUS_STYLE); nothing
 * here changes it.
 *
 * Map framing is pure arithmetic on the generated state boxes
 * (statePaths.generated.ts, 975×610 Albers USA plane), cached per region.
 */

import type { CSSProperties } from 'react';

export type TypeTone = 'race' | 'stage' | 'fondo' | 'ride' | 'bikepacking';

export interface TypeStyle {
  tone: TypeTone;
  label: string;
  /** Fill for the edge bar and the map's state. */
  fill: string;
  /** Outline drawn around a fill that is too light to stand on its own (lime). */
  outline: string | null;
}

const TONES: Record<TypeTone, TypeStyle> = {
  race: { tone: 'race', label: 'Race', fill: 'var(--color-signal)', outline: null },
  stage: { tone: 'stage', label: 'Stage race', fill: 'var(--color-done)', outline: null },
  fondo: { tone: 'fondo', label: 'Fondo / rally', fill: 'var(--color-easy)', outline: null },
  ride: { tone: 'ride', label: 'Ride', fill: 'var(--color-ink)', outline: null },
  bikepacking: { tone: 'bikepacking', label: 'Bikepacking', fill: 'var(--color-highlight)', outline: 'var(--color-ink)' },
};

/** Legend order. */
export const TYPE_LEGEND: TypeStyle[] = [TONES.race, TONES.stage, TONES.fondo, TONES.ride, TONES.bikepacking];

/**
 * The tone for an event_type. Running events (5K … Ultra, Trail race) are
 * races, so they share the race color rather than adding new ones.
 */
export function typeStyle(eventType: string | null | undefined): TypeStyle {
  switch (eventType) {
    case 'Stage race':
      return TONES.stage;
    case 'Fondo / rally':
      return TONES.fondo;
    case 'Ride':
      return TONES.ride;
    case 'Bikepacking':
      return TONES.bikepacking;
    default:
      return TONES.race;
  }
}

/** Styles for a type swatch (legend, row bar). Lime gets its ink outline. */
export function swatchStyle(t: TypeStyle): CSSProperties {
  return {
    background: t.fill,
    // A border, not a shadow: the design system has no shadows.
    border: t.outline ? `1px solid ${t.outline}` : undefined,
    boxSizing: 'border-box',
  };
}

// ─── Regions ────────────────────────────────────────────────────────────────

/** event_catalog.region → its states. Matches the seeds; AK, DE and DC added where they belong. */
export const REGION_STATES: Record<string, string[]> = {
  West: ['CA', 'OR', 'WA', 'HI', 'AK'],
  Mountain: ['AZ', 'CO', 'ID', 'MT', 'NM', 'NV', 'UT', 'WY'],
  'Texas & Plains': ['TX', 'OK', 'KS', 'NE', 'SD', 'ND', 'IA', 'MO'],
  Midwest: ['IL', 'IN', 'MI', 'MN', 'OH', 'WI'],
  Southeast: ['AL', 'AR', 'FL', 'GA', 'KY', 'LA', 'MS', 'NC', 'SC', 'TN'],
  'Mid-Atlantic': ['MD', 'NJ', 'NY', 'PA', 'VA', 'WV', 'DE', 'DC'],
  'New England': ['CT', 'MA', 'ME', 'NH', 'RI', 'VT'],
};

export const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky',
  LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

/** "Map: Emporia, Kansas, in the Texas & Plains region". */
export function mapLabel(e: { city: string | null; state: string; region: string }): string {
  const place = [e.city, STATE_NAMES[e.state] ?? e.state].filter(Boolean).join(', ');
  return `Map: ${place}, in the ${e.region} region`;
}

// ─── Framing ────────────────────────────────────────────────────────────────

export type Box = [number, number, number, number];

const OFFSHORE = new Set(['AK', 'HI']);

/**
 * The states to frame for an event: its region's mainland states, or just
 * its own state when that is Alaska or Hawaii (Albers USA draws those as
 * insets, so framing them with the West coast would show empty ocean).
 */
export function frameStates(state: string, region: string): string[] {
  if (OFFSHORE.has(state)) return [state];
  const list = (REGION_STATES[region] ?? [state]).filter((s) => !OFFSHORE.has(s));
  return list.includes(state) ? list : [...list, state];
}

export function unionBox(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  return boxes.reduce<Box>(
    (acc, b) => [Math.min(acc[0], b[0]), Math.min(acc[1], b[1]), Math.max(acc[2], b[2]), Math.max(acc[3], b[3])],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}

/**
 * A viewBox around `box` with `pad` (share of the larger side) on every edge,
 * widened or heightened to the target aspect so nothing stretches.
 */
export function fitViewBox(box: Box, aspect: number, pad = 0.06): Box {
  const [x0, y0, x1, y1] = box;
  let w = x1 - x0;
  let h = y1 - y0;
  const p = Math.max(w, h) * pad;
  w += 2 * p;
  h += 2 * p;
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return [cx - w / 2, cy - h / 2, w, h];
}

/** Do two boxes overlap? (viewBox is [x, y, w, h]; state boxes are [x0, y0, x1, y1].) */
export function intersects(view: Box, b: Box): boolean {
  return b[0] < view[0] + view[2] && b[2] > view[0] && b[1] < view[1] + view[3] && b[3] > view[1];
}
