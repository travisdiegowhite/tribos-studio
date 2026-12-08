/**
 * Keep the map's canvas the size of its box.
 *
 * mapbox-gl 3 resizes its canvas only on a window resize. Route Builder 2's
 * layout changes the map's box without one: the elevation dock opening, the
 * chat collapsing, a rail panel opening beside the map. The canvas then kept
 * its old size: drawn past the bottom of the box (the route's lower half under
 * the elevation dock) or short of it. This watches the box, resizes the
 * canvas, and when a route that was fully in view no longer fits, fits it
 * again past the overlays.
 */

import type { Coordinate } from '../../../types/geo';
import { coordsBounds, mapFitPadding } from '../../../utils/mapFitPadding';

/** The slice of mapbox-gl's Map this needs. */
export interface ResizableMap {
  getContainer: () => HTMLElement;
  getCanvas: () => HTMLCanvasElement;
  resize: () => unknown;
  project: (lngLat: [number, number]) => { x: number; y: number };
  fitBounds: (
    bounds: [[number, number], [number, number]],
    opts: { padding: unknown; duration: number; maxZoom: number },
  ) => unknown;
  isEasing?: () => boolean;
  once?: (type: 'moveend', listener: () => void) => unknown;
}

const REFIT_MS = 300;
/** A route this close to the edge counts as cut off. */
const EDGE_PX = 1;

function corners(coords: readonly Coordinate[]): [number, number][] | null {
  const b = coordsBounds(coords);
  if (!b) return null;
  const [[w, s], [e, n]] = b;
  return [
    [w, s],
    [w, n],
    [e, s],
    [e, n],
  ];
}

function inBox(p: { x: number; y: number }, w: number, h: number): boolean {
  return p.x >= -EDGE_PX && p.y >= -EDGE_PX && p.x <= w + EDGE_PX && p.y <= h + EDGE_PX;
}

/**
 * Watch `map`'s container and keep the canvas matched to it. `getRoute` gives
 * the route on screen now (or null). Returns a function that stops watching.
 */
export function followMapContainer(
  map: ResizableMap,
  getRoute: () => readonly Coordinate[] | null,
): () => void {
  const container = map.getContainer();
  if (typeof ResizeObserver === 'undefined' || !container) return () => {};

  let last = { w: container.clientWidth, h: container.clientHeight };
  let frame = 0;
  let stopped = false;

  const fit = (coords: readonly Coordinate[]) => {
    const bounds = coordsBounds(coords);
    if (!bounds || stopped) return;
    map.fitBounds(bounds, {
      padding: mapFitPadding(container),
      duration: REFIT_MS,
      maxZoom: 15,
    });
  };

  const fitsNow = (coords: readonly Coordinate[], w: number, h: number) =>
    (corners(coords) ?? []).every((c) => inBox(map.project(c), w, h));

  const settle = () => {
    frame = 0;
    if (stopped) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w <= 0 || h <= 0) return;
    if (w === last.w && h === last.h) return;
    const before = last;
    last = { w, h };

    const canvas = map.getCanvas();
    if (canvas.clientWidth !== w || canvas.clientHeight !== h) map.resize();

    const coords = getRoute();
    const pts = coords && coords.length >= 2 ? corners(coords) : null;
    if (!coords || !pts) return;

    // A camera move in flight was aimed at the old box: let it land, then fit
    // the route if it ended up cut off.
    if (map.isEasing?.() && map.once) {
      map.once('moveend', () => {
        if (!stopped && !fitsNow(coords, container.clientWidth, container.clientHeight)) fit(coords);
      });
      return;
    }

    // resize() keeps the centre, so a point sat half the size change nearer
    // the top-left in the old box.
    const dx = (w - before.w) / 2;
    const dy = (h - before.h) / 2;
    const projected = pts.map((c) => map.project(c));
    const wasInView = projected.every((p) => inBox({ x: p.x - dx, y: p.y - dy }, before.w, before.h));
    const inView = projected.every((p) => inBox(p, w, h));
    // Only a route the rider could see whole is brought back. One they have
    // zoomed into stays as they left it.
    if (wasInView && !inView) fit(coords);
  };

  const observer = new ResizeObserver(() => {
    if (!frame) frame = requestAnimationFrame(settle);
  });
  observer.observe(container);

  return () => {
    stopped = true;
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
  };
}
