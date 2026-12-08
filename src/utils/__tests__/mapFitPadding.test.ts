import { afterEach, describe, expect, it } from 'vitest';
import { coordsBounds, FIT_GAP_PX, mapFitPadding } from '../mapFitPadding';

type Rect = { left: number; top: number; width: number; height: number };

function box(rect: Rect, inset?: string): HTMLElement {
  const el = document.createElement('div');
  if (inset) el.setAttribute('data-map-inset', inset);
  el.getBoundingClientRect = () =>
    ({
      ...rect,
      x: rect.left,
      y: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('mapFitPadding', () => {
  it('is the plain gap when nothing is drawn over the map', () => {
    const map = box({ left: 0, top: 0, width: 1000, height: 600 });
    expect(mapFitPadding(map)).toEqual({ top: FIT_GAP_PX, right: FIT_GAP_PX, bottom: FIT_GAP_PX, left: FIT_GAP_PX });
  });

  it('reaches past each marked overlay on its own edge', () => {
    const map = box({ left: 100, top: 50, width: 1000, height: 600 });
    box({ left: 112, top: 62, width: 900, height: 48 }, 'top'); // covers 60 px of the top
    box({ left: 1040, top: 300, width: 48, height: 200 }, 'right'); // covers 60 px of the right
    const pad = mapFitPadding(map);
    expect(pad.top).toBe(FIT_GAP_PX + 60);
    expect(pad.right).toBe(FIT_GAP_PX + 60);
    expect(pad.bottom).toBe(FIT_GAP_PX);
    expect(pad.left).toBe(FIT_GAP_PX);
  });

  it('takes the deepest overlay on an edge', () => {
    const map = box({ left: 0, top: 0, width: 1000, height: 600 });
    box({ left: 12, top: 12, width: 400, height: 40 }, 'top');
    box({ left: 12, top: 12, width: 300, height: 120 }, 'top');
    expect(mapFitPadding(map).top).toBe(FIT_GAP_PX + 132);
  });

  it('ignores overlays that are hidden or off this map', () => {
    const map = box({ left: 0, top: 0, width: 1000, height: 600 });
    box({ left: 0, top: 0, width: 0, height: 0 }, 'top');
    box({ left: 1200, top: 0, width: 300, height: 300 }, 'left');
    expect(mapFitPadding(map)).toEqual({ top: FIT_GAP_PX, right: FIT_GAP_PX, bottom: FIT_GAP_PX, left: FIT_GAP_PX });
  });

  it('leaves room to fit on a short map', () => {
    // Mapbox ignores a fit whose padding is larger than the map.
    const map = box({ left: 0, top: 0, width: 800, height: 220 });
    box({ left: 12, top: 12, width: 600, height: 200 }, 'top');
    const pad = mapFitPadding(map);
    expect(pad.top + pad.bottom).toBeLessThanOrEqual(220 * 0.6);
    expect(pad.top).toBeGreaterThan(pad.bottom);
  });

  it('falls back to the gap without a container', () => {
    expect(mapFitPadding(null).left).toBe(FIT_GAP_PX);
  });
});

describe('coordsBounds', () => {
  it('spans the coordinates', () => {
    expect(
      coordsBounds([
        [-105.2, 40],
        [-105.1, 40.2],
        [-105.3, 39.9],
      ]),
    ).toEqual([
      [-105.3, 39.9],
      [-105.1, 40.2],
    ]);
  });

  it('is null for no coordinates', () => {
    expect(coordsBounds([])).toBeNull();
  });
});
