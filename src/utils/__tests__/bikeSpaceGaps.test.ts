import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import { bikeSpaceGaps, MAX_GAP_M } from '../bikeSpaceGaps';
import { classifyRouteSegments } from '../comfortValidator';
import { REASONS } from '../comfortClass';

const M_PER_DEG = 111_320;
let nextId = -1;
function way(tags: Record<string, string>): TaggedWay {
  return { id: nextId--, tags, geometry: [] } as unknown as TaggedWay;
}

/** A route north from (-105.2, 40), one coordinate segment per `step_m`, matched to `pieces`. */
function northRoute(pieces: Array<[TaggedWay, number]>, step_m = 50, turnAt?: number) {
  const coords: Coordinate[] = [[-105.2, 40]];
  const matched: TaggedWay[] = [];
  let seg = 0;
  for (const [w, len] of pieces) {
    for (let d = 0; d < len; d += step_m) {
      const [lng, lat] = coords[coords.length - 1];
      const east = turnAt != null && seg >= turnAt;
      coords.push(east ? [lng + step_m / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)), lat] : [lng, lat + step_m / M_PER_DEG]);
      matched.push(w);
      seg++;
    }
  }
  return { coords, matched };
}

const ROAD = { highway: 'primary', maxspeed: '45 mph', lanes: '2' };

describe('bikeSpaceGaps', () => {
  it('bridges a blank piece between two mapped bike lanes on the same road (95th)', () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way(ROAD);
    const c = way({ ...ROAD, 'cycleway:both': 'lane' });
    const { coords, matched } = northRoute([[a, 1000], [gap, 650], [c, 1000]]);
    const out = bikeSpaceGaps(coords, matched);
    expect(out.get(gap)).toBe('lane');
    expect(out.size).toBe(1);
  });

  it('needs bike space mapped on both sides', () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way(ROAD);
    const c = way(ROAD);
    const { coords, matched } = northRoute([[a, 1000], [gap, 650], [c, 1000]]);
    expect(bikeSpaceGaps(coords, matched).size).toBe(0);
  });

  it('does not bridge an explicit "no"', () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way({ ...ROAD, 'cycleway:both': 'no' });
    const c = way({ ...ROAD, 'cycleway:both': 'lane' });
    const { coords, matched } = northRoute([[a, 1000], [gap, 650], [c, 1000]]);
    expect(bikeSpaceGaps(coords, matched).size).toBe(0);
  });

  it('only bridges the same road: class and name', () => {
    const a = way({ ...ROAD, name: 'North 95th Street', 'cycleway:both': 'lane' });
    const other = way({ ...ROAD, name: 'Lookout Road' });
    const c = way({ ...ROAD, name: 'North 95th Street', 'cycleway:both': 'lane' });
    let r = northRoute([[a, 1000], [other, 650], [c, 1000]]);
    expect(bikeSpaceGaps(r.coords, r.matched).size).toBe(0);

    const secondary = way({ ...ROAD, highway: 'secondary' });
    r = northRoute([[a, 1000], [secondary, 650], [c, 1000]]);
    expect(bikeSpaceGaps(r.coords, r.matched).size).toBe(0);

    // A BRouter piece with no name is the same road when the class matches.
    const unnamed = way(ROAD);
    r = northRoute([[a, 1000], [unnamed, 650], [c, 1000]]);
    expect(bikeSpaceGaps(r.coords, r.matched).get(unnamed)).toBe('lane');
  });

  it(`leaves gaps longer than ${MAX_GAP_M} m alone`, () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way(ROAD);
    const c = way({ ...ROAD, 'cycleway:both': 'lane' });
    const { coords, matched } = northRoute([[a, 1000], [gap, MAX_GAP_M + 200], [c, 1000]]);
    expect(bikeSpaceGaps(coords, matched).size).toBe(0);
  });

  it('does not bridge across a turn', () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way(ROAD);
    const c = way({ ...ROAD, 'cycleway:both': 'lane' });
    // Turns east where the gap starts (segment 20).
    const { coords, matched } = northRoute([[a, 1000], [gap, 650], [c, 1000]], 50, 20);
    expect(bikeSpaceGaps(coords, matched).size).toBe(0);
  });

  it('a lane on one side and a shoulder on the other counts the worse of the two', () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way(ROAD);
    const c = way({ ...ROAD, shoulder: 'both' });
    const { coords, matched } = northRoute([[a, 1000], [gap, 650], [c, 1000]]);
    // At 45 mph on two lanes a bike lane is class 4, a shoulder class 3.
    expect(bikeSpaceGaps(coords, matched).get(gap)).toBe('lane');
  });
});

describe('the comfort check and bike-space gaps', () => {
  it('classes the gap with the likely lane, and says so', () => {
    const a = way({ ...ROAD, 'cycleway:both': 'lane' });
    const gap = way(ROAD);
    const c = way({ ...ROAD, 'cycleway:both': 'lane' });
    const { coords, matched } = northRoute([[a, 1000], [gap, 650], [c, 1000]]);
    // Give each way a line along its own segments so matchRouteWays finds it.
    const lines = new Map<TaggedWay, Coordinate[]>();
    matched.forEach((w, i) => {
      const l = lines.get(w) ?? [coords[i]];
      l.push(coords[i + 1]);
      lines.set(w, l);
    });
    const ways = [...lines].map(([w, g]) => ({ ...w, geometry: g }) as TaggedWay);
    const classes = classifyRouteSegments(coords, ways)!;
    const mid = classes[25]!;
    expect(mid.cls).toBe(4);
    expect(mid.bikeSpace).toBe('likely');
    expect(mid.reasons).toContain(REASONS.laneLikely);
  });
});
