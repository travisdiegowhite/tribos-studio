import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import { buildRouteInspection } from '../roadInspection';
import { cueDistancesOnRoute, partAt, roadAt, roadLegs, type CueLike } from '../roadSpans';

const LAT = 40;
const STEP_DEG = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180)); // ~100 m per segment
const line = (n: number, start = 0): Coordinate[] =>
  Array.from({ length: n + 1 }, (_, i) => [-105 + (start + i) * STEP_DEG, LAT] as Coordinate);
const at = (i: number): [number, number] => [-105 + i * STEP_DEG, LAT];
const way = (id: number, from: number, to: number, tags: Record<string, string>): TaggedWay => ({
  id,
  geometry: line(to - from, from),
  tags,
});

// 3 km: a secondary road whose lanes and limit change twice, then a street.
const route = line(30);
const ways = [
  way(-1, 0, 8, { highway: 'secondary', maxspeed: '70', lanes: '2' }),
  way(-2, 8, 12, { highway: 'secondary', maxspeed: '70', lanes: '4' }),
  way(-3, 12, 20, { highway: 'secondary', maxspeed: '90', lanes: '2' }),
  way(-4, 20, 30, { highway: 'residential' }),
];
const insp = buildRouteInspection(route, ways, 3)!;
const r10 = (m: number) => Math.round(m / 10) * 10;
const cue = (km: number, names: string[], coordinate?: [number, number]): CueLike => ({ distance_km: km, streetNames: names, coordinate });

describe('cueDistancesOnRoute', () => {
  it('rescales the router’s distances to this route, then pins each cue to its point', () => {
    // The router measured 10% long: 2.2 km for the turn, 3.3 km in all.
    const cues = [cue(0, ['A']), cue(2.2, ['B']), cue(3.3, [])];
    const [, turn] = cueDistancesOnRoute(cues, route, insp.offsets_m, insp.total_m);
    expect(turn).toBeCloseTo(2000, -1);
    // A point on the line wins over the scaled distance.
    const pinned = cueDistancesOnRoute([cue(0, ['A']), cue(1.9, ['B'], at(21)), cue(3.3, [])], route, insp.offsets_m, insp.total_m);
    expect(pinned[1]).toBeCloseTo(2100, -1);
  });
});

describe('roadLegs', () => {
  it('is one leg per road: a continue on the same street merges', () => {
    const legs = roadLegs([cue(0, ['North 95th Street']), cue(1, ['North 95th Street']), cue(2, ['Elm St'])], route, insp);
    expect(legs.map((l) => [l.names[0], r10(l.start_m), r10(l.end_m)])).toEqual([
      ['North 95th Street', 0, 2000],
      ['Elm St', 2000, r10(insp.total_m)],
    ]);
  });

  it('merges legs that share any name (a road known by its name and its number)', () => {
    const legs = roadLegs([cue(0, ['Nelson Road', 'CR 34']), cue(1.5, ['CR 34']), cue(2, ['Elm St'])], route, insp);
    expect(legs).toHaveLength(2);
    expect(legs[0].names).toEqual(['Nelson Road', 'CR 34']);
  });

  it('is empty without cues', () => {
    expect(roadLegs(null, route, insp)).toEqual([]);
    expect(roadLegs([], route, insp)).toEqual([]);
  });
});

describe('roadAt', () => {
  const legs = roadLegs([cue(0, ['North 95th Street']), cue(2, ['Elm St'])], route, insp);

  it('gives the whole road from turn to turn, one part per change of facts', () => {
    const road = roadAt(insp, legs, 500)!;
    expect(road.name).toBe('North 95th Street');
    expect([r10(road.start_m), r10(road.end_m)]).toEqual([0, 2000]);
    expect(road.parts.map((p) => r10(p.length_m))).toEqual([800, 400, 800]);
    expect(road.parts.map((p) => p.lanes)).toEqual([2, 4, 2]);
    expect(partAt(road, 500)).toBe(0);
    expect(partAt(road, 1000)).toBe(1);
    expect(roadAt(insp, legs, 2500)!.parts).toHaveLength(1);
  });

  it('cuts a stretch that runs past the turn, keeping its verdict', () => {
    const mid = roadLegs([cue(0, ['North 95th Street']), cue(1.6, ['Elm St'])], route, insp);
    const a = roadAt(insp, mid, 500)!;
    expect(a.parts.map((p) => r10(p.length_m))).toEqual([800, 400, 400]);
    const b = roadAt(insp, mid, 1700)!;
    expect(b.parts.map((p) => r10(p.length_m))).toEqual([400, 1000]);
    expect(b.parts[0].status).toBe(insp.stretches[2].status);
    expect(b.parts[0].startIdx).toBe(16);
  });

  it('snaps a turn a few metres off a stretch boundary onto it, so no sliver part', () => {
    const near = roadLegs([cue(0, ['North 95th Street']), cue(1.97, ['Elm St'])], route, insp);
    const road = roadAt(insp, near, 500)!;
    expect(road.end_m).toBe(insp.stretches[2].end_m);
    expect(road.parts).toHaveLength(3);
  });

  it('is null on an unnamed leg, or with no cues', () => {
    const unnamed = roadLegs([cue(0, []), cue(2, ['Elm St'])], route, insp);
    expect(roadAt(insp, unnamed, 500)).toBeNull();
    expect(roadAt(insp, [], 500)).toBeNull();
  });
});
