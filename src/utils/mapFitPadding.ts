/**
 * Fitting a route into the part of the map that nothing is drawn over.
 *
 * Route Builder 2 draws its toolbar, stats and controls on top of the map, so
 * a uniform `fitBounds` padding put the route under them: at a common laptop
 * size the stats card covered a third of a fitted loop. Overlays that sit on
 * the map mark the edge they cover with `data-map-inset="top|right|bottom|left"`,
 * and the padding for that edge reaches past the overlay.
 *
 * Mapbox silently ignores a fit whose padding leaves no room, so the padding is
 * scaled back until at least `MIN_FREE_SHARE` of each axis is left.
 */

import type { Coordinate } from '../types/geo';

export const MAP_INSET_ATTR = 'data-map-inset';
export type MapInsetSide = 'top' | 'right' | 'bottom' | 'left';

export interface FitPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Clear space between the route and an overlay (or the map's edge). */
export const FIT_GAP_PX = 40;
/** Never pad away more than this share of the map on either axis. */
const MIN_FREE_SHARE = 0.4;

function shrinkPair(a: number, b: number, size: number): [number, number] {
  const maxTotal = size * (1 - MIN_FREE_SHARE);
  const total = a + b;
  if (total <= maxTotal || total <= 0) return [a, b];
  const k = maxTotal / total;
  return [Math.floor(a * k), Math.floor(b * k)];
}

/**
 * Padding for `fitBounds` on the map whose container is `container`: `gap`
 * from each edge, plus whatever a marked overlay covers on that edge.
 */
export function mapFitPadding(
  container: Element | null | undefined,
  gap: number = FIT_GAP_PX,
  root: ParentNode = typeof document !== 'undefined' ? document : (null as unknown as ParentNode),
): FitPadding {
  const pad: FitPadding = { top: gap, right: gap, bottom: gap, left: gap };
  if (!container || !root) return pad;
  const m = container.getBoundingClientRect();
  if (m.width <= 0 || m.height <= 0) return pad;

  const inset: FitPadding = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const el of Array.from(root.querySelectorAll(`[${MAP_INSET_ATTR}]`))) {
    const side = el.getAttribute(MAP_INSET_ATTR) as MapInsetSide | null;
    if (!side || !(side in inset)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    // Only overlays that actually sit on this map count.
    if (r.right <= m.left || r.left >= m.right || r.bottom <= m.top || r.top >= m.bottom) continue;
    const covered =
      side === 'top'
        ? r.bottom - m.top
        : side === 'bottom'
          ? m.bottom - r.top
          : side === 'left'
            ? r.right - m.left
            : m.right - r.left;
    inset[side] = Math.max(inset[side], Math.round(covered));
  }

  pad.top += inset.top;
  pad.bottom += inset.bottom;
  pad.left += inset.left;
  pad.right += inset.right;
  [pad.top, pad.bottom] = shrinkPair(pad.top, pad.bottom, m.height);
  [pad.left, pad.right] = shrinkPair(pad.left, pad.right, m.width);
  return pad;
}

/** [[minLng, minLat], [maxLng, maxLat]] of a coordinate list, or null when empty. */
export function coordsBounds(coords: readonly Coordinate[]): [[number, number], [number, number]] | null {
  if (!coords || coords.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}
