import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../../types/geo';
import { followMapContainer, type ResizableMap } from '../mapResize';

/**
 * A fake map on a flat projection: one degree is 100 px, the centre stays
 * put on resize (as mapbox-gl's does), and the canvas only changes size when
 * resize() is called.
 */
function fakeMap(w: number, h: number) {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  const size = { w, h };
  const canvasSize = { w, h };
  Object.defineProperty(container, 'clientWidth', { get: () => size.w });
  Object.defineProperty(container, 'clientHeight', { get: () => size.h });
  Object.defineProperty(canvas, 'clientWidth', { get: () => canvasSize.w });
  Object.defineProperty(canvas, 'clientHeight', { get: () => canvasSize.h });
  container.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: size.w, bottom: size.h, width: size.w, height: size.h }) as DOMRect;
  const center = { lng: 0, lat: 0 };
  let easing = false;
  const moveend: Array<() => void> = [];
  const map = {
    getContainer: () => container,
    getCanvas: () => canvas,
    resize: vi.fn(() => {
      canvasSize.w = size.w;
      canvasSize.h = size.h;
    }),
    project: ([lng, lat]: [number, number]) => ({
      x: canvasSize.w / 2 + (lng - center.lng) * 100,
      y: canvasSize.h / 2 - (lat - center.lat) * 100,
    }),
    fitBounds: vi.fn(),
    isEasing: () => easing,
    once: (_: 'moveend', fn: () => void) => {
      moveend.push(fn);
    },
  } satisfies ResizableMap;
  return {
    map,
    setBox(nw: number, nh: number) {
      size.w = nw;
      size.h = nh;
    },
    setEasing(v: boolean) {
      easing = v;
    },
    endMove() {
      easing = false;
      moveend.splice(0).forEach((fn) => fn());
    },
  };
}

let observers: Array<{ cb: ResizeObserverCallback }> = [];
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  observers = [];
  frames = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
        observers.push(this);
      }
      observe() {}
      disconnect() {
        observers = observers.filter((o) => o !== this);
      }
    },
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function boxChanged() {
  observers.forEach((o) => o.cb([], o as unknown as ResizeObserver));
  frames.splice(0).forEach((f) => f(0));
}

// A route 4 x 2 degrees: 400 x 200 px around the centre.
const route: Coordinate[] = [
  [-2, -1],
  [2, 1],
];

describe('followMapContainer', () => {
  it('resizes the canvas when the box changes without a window resize', () => {
    const f = fakeMap(1000, 600);
    followMapContainer(f.map, () => null);
    f.setBox(1000, 300);
    boxChanged();
    expect(f.map.resize).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the box keeps its size', () => {
    const f = fakeMap(1000, 600);
    followMapContainer(f.map, () => route);
    boxChanged();
    expect(f.map.resize).not.toHaveBeenCalled();
    expect(f.map.fitBounds).not.toHaveBeenCalled();
  });

  it('fits the route again when a shrink cuts off a route that was in view', () => {
    const f = fakeMap(1000, 600);
    followMapContainer(f.map, () => route);
    f.setBox(1000, 150); // the elevation dock opened under the map
    boxChanged();
    expect(f.map.fitBounds).toHaveBeenCalledTimes(1);
    expect(f.map.fitBounds.mock.calls[0][0]).toEqual([
      [-2, -1],
      [2, 1],
    ]);
  });

  it('leaves the camera alone when the route still fits', () => {
    const f = fakeMap(1000, 600);
    followMapContainer(f.map, () => route);
    f.setBox(1000, 400);
    boxChanged();
    expect(f.map.resize).toHaveBeenCalled();
    expect(f.map.fitBounds).not.toHaveBeenCalled();
  });

  it('keeps a rider zoomed into the route where they are', () => {
    const f = fakeMap(300, 150); // the route was already bigger than the map
    followMapContainer(f.map, () => route);
    f.setBox(300, 100);
    boxChanged();
    expect(f.map.fitBounds).not.toHaveBeenCalled();
  });

  it('works out the old view when the map already resized itself', () => {
    const f = fakeMap(1000, 600);
    followMapContainer(f.map, () => route);
    f.setBox(1000, 150);
    f.map.resize(); // mapbox-gl's own window-resize handler got there first
    f.map.resize.mockClear();
    boxChanged();
    expect(f.map.resize).not.toHaveBeenCalled();
    expect(f.map.fitBounds).toHaveBeenCalledTimes(1);
  });

  it('lets a camera move in flight land, then fits if the route is cut off', () => {
    const f = fakeMap(1000, 600);
    followMapContainer(f.map, () => route);
    f.setEasing(true);
    f.setBox(1000, 150);
    boxChanged();
    expect(f.map.fitBounds).not.toHaveBeenCalled();
    f.endMove();
    expect(f.map.fitBounds).toHaveBeenCalledTimes(1);
  });

  it('stops watching when disposed', () => {
    const f = fakeMap(1000, 600);
    const stop = followMapContainer(f.map, () => route);
    stop();
    expect(observers).toHaveLength(0);
  });
});
