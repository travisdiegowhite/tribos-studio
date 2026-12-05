import { describe, it, expect } from 'vitest';
import { fitViewBox, frameStates, intersects, mapLabel, REGION_STATES, typeStyle, unionBox } from './eventVisuals';
import { STATE_SHAPES } from '../../components/events/map/statePaths.generated';

describe('typeStyle', () => {
  it('gives each event type one color', () => {
    expect(typeStyle('Race').fill).toBe('var(--color-signal)');
    expect(typeStyle('Stage race').fill).toBe('var(--color-done)');
    expect(typeStyle('Fondo / rally').fill).toBe('var(--color-easy)');
    expect(typeStyle('Ride').fill).toBe('var(--color-ink)');
    expect(typeStyle('Bikepacking')).toMatchObject({ fill: 'var(--color-highlight)', outline: 'var(--color-ink)' });
  });

  it('files running events with races', () => {
    for (const t of ['5K', 'Marathon', 'Ultra', 'Trail race']) expect(typeStyle(t).tone).toBe('race');
  });
});

describe('regions', () => {
  it('covers every state with an outline exactly once', () => {
    const all = Object.values(REGION_STATES).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(all)).toEqual(new Set(Object.keys(STATE_SHAPES)));
  });

  it('frames the mainland region, or an offshore state on its own', () => {
    expect(frameStates('CA', 'West')).toEqual(['CA', 'OR', 'WA']);
    expect(frameStates('HI', 'West')).toEqual(['HI']);
    expect(frameStates('KS', 'Texas & Plains')).toContain('KS');
    // A state filed under the wrong region still gets drawn.
    expect(frameStates('CO', 'West')).toContain('CO');
  });

  it('labels the map for screen readers', () => {
    expect(mapLabel({ city: 'Emporia', state: 'KS', region: 'Texas & Plains' })).toBe(
      'Map: Emporia, Kansas, in the Texas & Plains region',
    );
    expect(mapLabel({ city: null, state: 'VT', region: 'New England' })).toBe('Map: Vermont, in the New England region');
  });
});

describe('framing', () => {
  it('pads and fits the box to the aspect without stretching', () => {
    const [x, y, w, h] = fitViewBox([0, 0, 100, 50], 1, 0);
    expect([w, h]).toEqual([100, 100]);
    expect([x, y]).toEqual([0, -25]);
    const wide = fitViewBox([0, 0, 100, 100], 2, 0.1);
    expect(wide[2] / wide[3]).toBeCloseTo(2);
  });

  it('finds overlapping states for context', () => {
    const view = fitViewBox(unionBox(frameStates('VT', 'New England').map((s) => STATE_SHAPES[s].bbox))!, 1);
    expect(intersects(view, STATE_SHAPES.NY.bbox)).toBe(true);
    expect(intersects(view, STATE_SHAPES.CA.bbox)).toBe(false);
  });
});
