/**
 * Tunes Mapbox Light (light-v11) so the roads read (2026-12, "Light tuned").
 *
 * Stock Light draws white roads with pale grey casings on near-white land,
 * pale water and grey labels; riders found the network hard to read before
 * a route was on it. This darkens the road casings by class, tints water and
 * parks, and darkens the labels behind a white halo. Nothing else changes:
 * the route, markers and overlays are ours and draw above it.
 *
 * Rules key on Light's layer ids and types, so a layer Mapbox renames is
 * skipped rather than broken, and every property is set on its own in a
 * try/catch. It runs at each `style.load` and acts only when the loaded
 * style is Mapbox Light, so switching to Dark or Outdoors never picks up
 * these colours. Pure and testable: the map is an injected interface.
 */

export const LIGHT_TUNING = {
  land: '#F6F6F3',
  park: '#E1EDD8',
  water: '#C4DBEA',
  waterway: '#A9CDE6',
  caseMinor: '#D3D3DA',
  caseMajor: '#AEAEBB',
  caseHighway: '#8E8E9E',
  label: '#3C3C4A',
  place: '#0A0A14',
  halo: '#FFFFFF',
  haloWidth: 1.25,
} as const;

export interface StyleLayerLike {
  id: string;
  type: string;
  layout?: Record<string, unknown>;
}

export interface StyleLike {
  name?: string;
  sprite?: unknown;
  layers?: StyleLayerLike[];
}

export interface PaintableMap {
  getStyle(): StyleLike | undefined | null;
  setPaintProperty(layerId: string, name: string, value: unknown): unknown;
}

/** True for Mapbox Light (any light-v* version), and nothing else. */
export function isMapboxLight(style: StyleLike | undefined | null): boolean {
  if (!style) return false;
  if (typeof style.name === 'string' && /^mapbox light$/i.test(style.name.trim())) return true;
  return typeof style.sprite === 'string' && /\/mapbox\/light-v\d+/.test(style.sprite);
}

const ROAD_CASE = /^(road|bridge|tunnel)-.*-case$/;
const HIGHWAY = /motorway|trunk/;
const MAJOR = /primary|secondary|tertiary|major/;
const PLACE_LABEL = /^(settlement|state|country|continent)/;
// Shields and exits draw their text on an icon; water labels are blue by design.
const KEEP_LABEL = /shield|exit|^water|waterway/;

/** The paint changes for one Light layer (empty when it's left alone). */
export function lightTuningFor(layer: StyleLayerLike): Array<[string, unknown]> {
  const { id, type } = layer;
  const t = LIGHT_TUNING;
  if (type === 'background') return [['background-color', t.land]];
  if (type === 'fill' && id === 'water') return [['fill-color', t.water]];
  if (type === 'fill' && id === 'national-park') return [['fill-color', t.park]];
  if (type === 'line' && id === 'waterway') return [['line-color', t.waterway]];
  if (type === 'line' && ROAD_CASE.test(id)) {
    const color = HIGHWAY.test(id) ? t.caseHighway : MAJOR.test(id) ? t.caseMajor : t.caseMinor;
    return [['line-color', color]];
  }
  if (type === 'symbol' && layer.layout?.['text-field'] !== undefined && !KEEP_LABEL.test(id)) {
    return [
      ['text-color', PLACE_LABEL.test(id) ? t.place : t.label],
      ['text-halo-color', t.halo],
      ['text-halo-width', t.haloWidth],
    ];
  }
  return [];
}

/**
 * Applies the tuning when the map's current style is Mapbox Light. Returns
 * how many paint properties were set (0 for any other style).
 */
export function tuneLightBasemap(map: PaintableMap): number {
  let style: StyleLike | undefined | null;
  try {
    style = map.getStyle();
  } catch {
    return 0;
  }
  if (!isMapboxLight(style)) return 0;
  let applied = 0;
  for (const layer of style?.layers ?? []) {
    for (const [prop, value] of lightTuningFor(layer)) {
      try {
        map.setPaintProperty(layer.id, prop, value);
        applied += 1;
      } catch {
        // A layer or property Light no longer has: leave it as Mapbox drew it.
      }
    }
  }
  return applied;
}
