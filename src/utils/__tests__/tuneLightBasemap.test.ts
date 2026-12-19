import { describe, it, expect, vi } from 'vitest';
import {
  LIGHT_TUNING,
  isMapboxLight,
  lightTuningFor,
  tuneLightBasemap,
  type StyleLike,
} from '../tuneLightBasemap';

const LIGHT_LAYERS = [
  { id: 'land', type: 'background' },
  { id: 'national-park', type: 'fill' },
  { id: 'water', type: 'fill' },
  { id: 'waterway', type: 'line' },
  { id: 'road-street-case', type: 'line' },
  { id: 'road-primary-case', type: 'line' },
  { id: 'bridge-motorway-trunk-case', type: 'line' },
  { id: 'road-street', type: 'line' },
  { id: 'road-label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } },
  { id: 'road-number-shield', type: 'symbol', layout: { 'text-field': ['get', 'ref'] } },
  { id: 'water-point-label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } },
  { id: 'settlement-major-label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } },
  { id: 'poi-icons', type: 'symbol', layout: { 'icon-image': 'x' } },
];

function fakeMap(style: StyleLike) {
  const set: Record<string, Record<string, unknown>> = {};
  return {
    set,
    getStyle: () => style,
    setPaintProperty: vi.fn((id: string, prop: string, value: unknown) => {
      if (id === 'road-street-case' && prop === 'line-color' && style.name === 'broken') {
        throw new Error('gone');
      }
      set[id] = { ...(set[id] ?? {}), [prop]: value };
    }),
  };
}

describe('isMapboxLight', () => {
  it('knows Light by its name or its sprite', () => {
    expect(isMapboxLight({ name: 'Mapbox Light' })).toBe(true);
    expect(isMapboxLight({ sprite: 'mapbox://sprites/mapbox/light-v11' })).toBe(true);
  });

  it('is false for the other basemaps', () => {
    expect(isMapboxLight({ name: 'Mapbox Dark', sprite: 'mapbox://sprites/mapbox/dark-v11' })).toBe(false);
    expect(isMapboxLight({ name: 'Mapbox Outdoors' })).toBe(false);
    expect(isMapboxLight({ name: 'CyclOSM' })).toBe(false);
    expect(isMapboxLight(null)).toBe(false);
  });
});

describe('lightTuningFor', () => {
  it('grades road casings by class', () => {
    expect(lightTuningFor({ id: 'road-street-case', type: 'line' })).toEqual([['line-color', LIGHT_TUNING.caseMinor]]);
    expect(lightTuningFor({ id: 'tunnel-primary-case', type: 'line' })).toEqual([['line-color', LIGHT_TUNING.caseMajor]]);
    expect(lightTuningFor({ id: 'bridge-motorway-trunk-case', type: 'line' })).toEqual([
      ['line-color', LIGHT_TUNING.caseHighway],
    ]);
  });

  it('leaves road fills, shields, water labels and icon-only symbols alone', () => {
    expect(lightTuningFor({ id: 'road-street', type: 'line' })).toEqual([]);
    expect(lightTuningFor({ id: 'road-number-shield', type: 'symbol', layout: { 'text-field': 'x' } })).toEqual([]);
    expect(lightTuningFor({ id: 'water-point-label', type: 'symbol', layout: { 'text-field': 'x' } })).toEqual([]);
    expect(lightTuningFor({ id: 'poi-icons', type: 'symbol', layout: { 'icon-image': 'x' } })).toEqual([]);
  });

  it('darkens labels behind a white halo, places darkest', () => {
    const road = Object.fromEntries(lightTuningFor({ id: 'road-label', type: 'symbol', layout: { 'text-field': 'x' } }));
    expect(road['text-color']).toBe(LIGHT_TUNING.label);
    expect(road['text-halo-color']).toBe('#FFFFFF');
    const town = Object.fromEntries(
      lightTuningFor({ id: 'settlement-major-label', type: 'symbol', layout: { 'text-field': 'x' } }),
    );
    expect(town['text-color']).toBe(LIGHT_TUNING.place);
  });
});

describe('tuneLightBasemap', () => {
  it('tunes Mapbox Light', () => {
    const m = fakeMap({ name: 'Mapbox Light', layers: LIGHT_LAYERS });
    expect(tuneLightBasemap(m)).toBeGreaterThan(0);
    expect(m.set.land['background-color']).toBe(LIGHT_TUNING.land);
    expect(m.set.water['fill-color']).toBe(LIGHT_TUNING.water);
    expect(m.set['national-park']['fill-color']).toBe(LIGHT_TUNING.park);
    expect(m.set.waterway['line-color']).toBe(LIGHT_TUNING.waterway);
    expect(m.set['road-primary-case']['line-color']).toBe(LIGHT_TUNING.caseMajor);
    expect(m.set['road-street']).toBeUndefined();
  });

  it('never touches another basemap', () => {
    const m = fakeMap({ name: 'Mapbox Dark', sprite: 'mapbox://sprites/mapbox/dark-v11', layers: LIGHT_LAYERS });
    expect(tuneLightBasemap(m)).toBe(0);
    expect(m.setPaintProperty).not.toHaveBeenCalled();
  });

  it('skips a layer that refuses a property and carries on', () => {
    const m = fakeMap({ name: 'broken', sprite: 'mapbox://sprites/mapbox/light-v11', layers: LIGHT_LAYERS });
    expect(() => tuneLightBasemap(m)).not.toThrow();
    expect(m.set['road-street-case']).toBeUndefined();
    expect(m.set['road-primary-case']['line-color']).toBe(LIGHT_TUNING.caseMajor);
  });

  it('does nothing before a style exists', () => {
    const m = { getStyle: () => undefined, setPaintProperty: vi.fn() };
    expect(tuneLightBasemap(m)).toBe(0);
    const throwing = {
      getStyle: () => {
        throw new Error('no style yet');
      },
      setPaintProperty: vi.fn(),
    };
    expect(tuneLightBasemap(throwing)).toBe(0);
  });
});
