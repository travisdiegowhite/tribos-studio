import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import { comfortClassForTags, REASONS } from '../comfortClass';
import { inferSurface } from '../surfaceInference';
import { validateComfortRoute } from '../comfortValidator';
import { analyzeRouteSurface } from '../roadAttributes';
import {
  bboxTiles,
  correctionHooks,
  correctionLine,
  extrasFromCorrection,
  wayMatchesCorrection,
  type RoadCorrection,
} from '../roadCorrections';

const LAT = 40;
const STEP = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180)); // ~100 m
const east = (n: number, from = 0, lat = LAT): Coordinate[] =>
  Array.from({ length: n + 1 }, (_, i) => [-105 + (from + i) * STEP, lat] as Coordinate);

const road = east(10);
const corr = (over: Partial<RoadCorrection>): RoadCorrection => ({
  osmWayId: 500,
  kind: 'surface',
  value: 'gravel',
  geometry: road as Array<[number, number]>,
  source: 'own',
  ...over,
});

describe('comfortClassForTags with rider reports', () => {
  it('a gravel report caps a paved road like a tagged unpaved one', () => {
    const tags = { highway: 'tertiary', maxspeed: '45 mph' };
    expect(comfortClassForTags(tags)!.cls).toBe(5);
    const r = comfortClassForTags(tags, { surface: 'gravel' })!;
    expect(r.cls).toBe(2);
    expect(r.reasons).toContain(REASONS.riderGravel);
  });

  it('"felt harder/easier" moves the class one step, clamped', () => {
    const tags = { highway: 'residential' }; // class 1
    expect(comfortClassForTags(tags, { felt: 'harder' })!.cls).toBe(2);
    expect(comfortClassForTags(tags, { felt: 'easier' })!.cls).toBe(1);
    expect(comfortClassForTags({ highway: 'secondary', maxspeed: '50 mph' }, { felt: 'harder' })!.cls).toBe(5);
    expect(comfortClassForTags({ highway: 'motorway' }, { felt: 'easier' })!.cls).toBe('X');
  });

  it('a felt report settles an unmapped speed limit', () => {
    const tags = { highway: 'unclassified', surface: 'asphalt' };
    expect(comfortClassForTags(tags)!.confidence).toBe('unknown');
    const r = comfortClassForTags(tags, { felt: 'easier' })!;
    expect(r.confidence).toBe('assumed');
    expect(r.worstCaseCls).toBe(r.cls);
    expect(r.reasons).not.toContain(REASONS.speedNotMapped);
  });

  it('inferSurface prefers a rider report', () => {
    expect(inferSurface({ highway: 'primary' }, 'gravel')).toMatchObject({ category: 'gravel', evidence: 'rider' });
    expect(inferSurface({ highway: 'primary' }).category).toBe('paved');
  });
});

describe('wayMatchesCorrection', () => {
  it('matches a real OSM way by id only', () => {
    expect(wayMatchesCorrection({ id: 500, geometry: east(2, 50), tags: {} }, corr({}))).toBe(true);
    expect(wayMatchesCorrection({ id: 501, geometry: road, tags: {} }, corr({}))).toBe(false);
  });

  it('matches a BRouter way running along the road', () => {
    const bro: TaggedWay = { id: -3, geometry: east(4, 2, LAT + 0.00005), tags: {} };
    expect(wayMatchesCorrection(bro, corr({}))).toBe(true);
  });

  it('does not match a parallel road 60 m away or a crossing street', () => {
    const parallel: TaggedWay = { id: -4, geometry: east(4, 2, LAT + 0.00055), tags: {} };
    expect(wayMatchesCorrection(parallel, corr({}))).toBe(false);
    const x = -105 + 5 * STEP;
    const crossing: TaggedWay = { id: -5, geometry: [[x, LAT - 0.0004], [x, LAT], [x, LAT + 0.0004]], tags: {} };
    expect(wayMatchesCorrection(crossing, corr({}))).toBe(false);
  });
});

describe('correctionHooks', () => {
  const bro: TaggedWay = { id: -1, geometry: east(10), tags: { highway: 'tertiary', maxspeed: '45 mph' } };

  it('own report beats consensus; "as shown" changes nothing', () => {
    const hooks = correctionHooks([
      corr({ source: 'consensus', value: 'paved' }),
      corr({ source: 'own', value: 'gravel' }),
      corr({ source: 'consensus', kind: 'comfort', value: 'as_shown' }),
    ])!;
    expect(hooks.correctionForWay(bro)).toMatchObject({ surface: 'gravel', surfaceSource: 'own', felt: 'as_shown' });
    expect(hooks.extrasForWay(bro)).toEqual({ surface: 'gravel', felt: null });
    expect(hooks.surfaceForWay(bro)?.category).toBe('gravel');
    expect(extrasFromCorrection({ surface: null, surfaceSource: null, felt: 'as_shown', feltSource: 'own' })).toBeNull();
    expect(correctionHooks([])).toBeNull();
  });

  it('a shoulder report reaches the comfort check (own beats consensus)', () => {
    const primary: TaggedWay = { id: -2, geometry: east(10), tags: { highway: 'primary', maxspeed: '45 mph', lanes: '2' } };
    const hooks = correctionHooks([
      corr({ source: 'consensus', kind: 'shoulder', value: 'no' }),
      corr({ source: 'own', kind: 'shoulder', value: 'yes' }),
    ])!;
    expect(hooks.correctionForWay(primary)).toMatchObject({ shoulder: 'yes', shoulderSource: 'own' });
    expect(hooks.extrasForWay(primary)).toEqual({ surface: null, felt: null, shoulder: 'yes' });
    const plain = validateComfortRoute(road, [primary], { level: 3 })!;
    const fixed = validateComfortRoute(road, [primary], { level: 3, extrasForWay: hooks.extrasForWay })!;
    expect(plain.withinPct).toBe(0);
    expect(fixed.withinPct).toBe(100);
  });

  it('feeds the comfort check and the surface analysis', () => {
    const hooks = correctionHooks([corr({ value: 'gravel' })])!;
    const plain = validateComfortRoute(road, [bro], { level: 2 })!;
    const fixed = validateComfortRoute(road, [bro], { level: 2, extrasForWay: hooks.extrasForWay })!;
    expect(plain.withinPct).toBe(0);
    expect(fixed.withinPct).toBe(100);
    const surface = analyzeRouteSurface(road, { ways: [bro], source: 'brouter' }, hooks.surfaceForWay)!;
    expect(surface.segments.every((c) => c === 'gravel')).toBe(true);
  });
});

describe('bboxTiles / correctionLine', () => {
  it('splits a long route into read tiles and gives up on huge ones', () => {
    expect(bboxTiles(east(10))).toHaveLength(1);
    const long: Coordinate[] = [[-105, 40], [-104.2, 40.1]];
    expect(bboxTiles(long)).toHaveLength(2);
    expect(bboxTiles([[-110, 30], [-100, 40]])).toEqual([]);
  });

  it('cuts a report line to 4 km and 200 points', () => {
    const long = east(100); // ~10 km, 101 points
    const cut = correctionLine(long);
    const dense = correctionLine(Array.from({ length: 500 }, (_, i) => [-105 + i * 0.00001, LAT] as Coordinate));
    expect(cut[0]).toEqual([-105, 40]);
    expect(cut[cut.length - 1][0]).toBeLessThan(-105 + 41 * STEP);
    expect(dense).toHaveLength(200);
  });
});
