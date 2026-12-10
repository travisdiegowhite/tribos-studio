import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import {
  allInspectionCopy,
  buildRouteInspection,
  explainStretch,
  refineWithOsm,
  stretchFacts,
  approxSpeedText,
  INSPECTION_COPY,
  positionOnRoute,
  roadNameAt,
  stretchAt,
} from '../roadInspection';

const LAT = 40;
const STEP_DEG = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180)); // ~100 m per segment

function line(n: number, start = 0): Coordinate[] {
  return Array.from({ length: n + 1 }, (_, i) => [-105 + (start + i) * STEP_DEG, LAT] as Coordinate);
}

function way(id: number, from: number, to: number, tags: Record<string, string>): TaggedWay {
  return { id, geometry: line(to - from, from), tags };
}

// 30 segments: a quiet street, a fast county road, then an unmapped tertiary.
const route = line(30);
const ways: TaggedWay[] = [
  way(1, 0, 10, { highway: 'residential', name: 'Elm St' }),
  way(2, 10, 20, { highway: 'secondary', maxspeed: '50 mph', name: 'County Rd 7' }),
  way(3, 20, 30, { highway: 'tertiary', surface: 'gravel' }),
];

describe('buildRouteInspection', () => {
  const insp = buildRouteInspection(route, ways, 2)!;

  it('merges segments into one stretch per way', () => {
    expect(insp.stretches.map((s) => s.name)).toEqual(['Elm St', 'County Rd 7', null]);
    expect(insp.total_m).toBeCloseTo(3000, -1);
    const [a, b] = insp.stretches;
    expect(a.start_m).toBe(0);
    expect(a.end_m).toBeCloseTo(b.start_m, 6);
    expect(a.length_m).toBeCloseTo(1000, -1);
  });

  it('carries the same class, tone and data as the comfort check', () => {
    const [quiet, fast, gravel] = insp.stretches;
    expect(quiet.comfort?.cls).toBe(1);
    expect(quiet.tone).toBe('within');
    expect(fast.comfort?.cls).toBe(5);
    expect(fast.status).toBe('blocked');
    expect(fast.facility).toBe('none');
    expect(gravel.surface.category).toBe('gravel');
    expect(gravel.comfort?.reasons).toContain('gravel road, light traffic');
  });

  it('is null without way data', () => {
    expect(buildRouteInspection(route, [], 2)).toBeNull();
  });

  it('applies per-way overrides', () => {
    const slow = buildRouteInspection(route, ways, 2, {
      extrasForWay: (w) => (w.id === 2 ? { maxspeed_mph: 25 } : null),
    })!;
    expect(slow.stretches[1].comfort?.cls).toBe(2);
  });
});

describe('stretchAt / positionOnRoute', () => {
  const insp = buildRouteInspection(route, ways, 2)!;

  it('finds the stretch at a distance, clamped to the route', () => {
    expect(stretchAt(insp, 50)?.name).toBe('Elm St');
    expect(stretchAt(insp, 1500)?.name).toBe('County Rd 7');
    expect(stretchAt(insp, -10)?.index).toBe(0);
    expect(stretchAt(insp, 1e9)?.index).toBe(2);
  });

  it('projects a click onto the line', () => {
    const click: Coordinate = [-105 + 15.5 * STEP_DEG, LAT + 0.0001];
    const pos = positionOnRoute(route, click)!;
    expect(pos.segmentIdx).toBe(15);
    expect(pos.distance_m).toBeCloseTo(1550, -1);
    expect(pos.offRoute_m).toBeCloseTo(11, 0);
  });
});

describe('roadNameAt', () => {
  const cues = [
    { distance_km: 0, streetNames: ['Main St'] },
    { distance_km: 1.2, streetNames: [] },
    { distance_km: 2, streetNames: ['Lefthand Canyon Dr'] },
  ];
  it('uses the last named cue at or before the km', () => {
    expect(roadNameAt(cues, 0.5)).toBe('Main St');
    expect(roadNameAt(cues, 1.5)).toBe('Main St');
    expect(roadNameAt(cues, 2.5)).toBe('Lefthand Canyon Dr');
    expect(roadNameAt(null, 1)).toBeNull();
  });
});

describe('explainStretch', () => {
  const insp = buildRouteInspection(route, ways, 3)!;

  it('explains a road within the level', () => {
    const e = explainStretch(insp.stretches[0], 3);
    expect(e.title).toBe('Within your comfort');
    expect(e.classLine).toBe('Comfort class 1 · Paths and quiet streets');
    expect(e.reasons).toContain('quiet street');
  });

  it('explains a road above the level with its reasons', () => {
    const e = explainStretch(insp.stretches[1], 3);
    expect(e.title).toBe('Two levels above your comfort');
    expect(e.reasons).toContain('50 mph');
    expect(e.levelsAbove).toBe(2);
  });

  it('explains an unmatched stretch', () => {
    const e = explainStretch({ ...insp.stretches[0], way: null, comfort: null, status: 'unknown', tone: 'unknown' }, 3);
    expect(e.title).toBe('Road not confirmed');
    expect(e.classLine).toBeNull();
  });

  it('explains an unmapped speed limit', () => {
    const unmapped = buildRouteInspection(route, [way(9, 0, 30, { highway: 'unclassified', surface: 'asphalt' })], 2)!;
    const e = explainStretch(unmapped.stretches[0], 2);
    expect(e.title).toBe('Speed limit not mapped');
    expect(e.reasons).not.toContain('speed limit not mapped');
    expect(e.dataNote).toMatch(/not mapped/);
  });
});

describe('exact OSM tags over routing data', () => {
  // BRouter ways (negative ids) carry bucketed speeds: 60 covers 35 AND 40 mph.
  const bro = (tags: Record<string, string>) => [way(-1, 0, 30, { highway: 'tertiary', cycleway: 'lane', ...tags })];
  const osm = (tags: Record<string, string>): TaggedWay => way(555, 0, 30, { highway: 'tertiary', cycleway: 'lane', name: 'Nelson Rd', ...tags });
  const at = (tags: Record<string, string>, level: 1 | 2 | 3 | 4 | 5 = 2) => buildRouteInspection(route, bro(tags), level)!.stretches[0];

  it('keeps the check’s verdict but explains when the posted limit is a class better', () => {
    const s = at({ maxspeed: '60' });
    expect(s.comfort?.cls).toBe(3);
    const e = explainStretch(s, 2, osm({ maxspeed: '35 mph' }));
    expect(e.title).toBe(explainStretch(s, 2).title);
    expect(e.classLine).toMatch(/class 3/);
    expect(e.reasons).toContain('35 mph');
    expect(e.lines[e.lines.length - 1]).toBe('At the posted 35 mph this is class 2. The route check reads speed limits in steps and counts it as class 3.');
    expect(e.dataNote).toBe(INSPECTION_COPY.dataExact);
  });

  it('shows the exact speed with no extra line when the class is the same', () => {
    const s = at({ maxspeed: '60' });
    expect(explainStretch(s, 2).reasons).toContain('35 mph'); // the bucket, which read low
    const e = explainStretch(s, 2, osm({ maxspeed: '40 mph' }));
    expect(e.reasons).toContain('40 mph');
    expect(e.lines).toEqual(explainStretch(s, 2).lines);
  });

  it('fills in a speed limit the routing data lacked, and says the strip still shows it as unknown', () => {
    const s = at({ highway: 'secondary', lanes: '2' });
    expect(s.status).toBe('unknown');
    const e = explainStretch(s, 2, osm({ highway: 'secondary', maxspeed: '50 mph', lanes: '2' }));
    expect(e.title).toBe('Two levels above your comfort');
    expect(e.classLine).toMatch(/^Comfort class 4/);
    expect(e.reasons).toEqual(['50 mph', 'bike lane']);
    expect(e.lines).toEqual([INSPECTION_COPY.exactUnknownLine]);
  });

  it('ignores a lookup that found a different kind of road, or the same limit spelled differently', () => {
    const s = at({ maxspeed: '80' });
    expect(refineWithOsm(s, osm({ highway: 'footway', maxspeed: '35 mph' }))).toBeNull();
    expect(refineWithOsm(s, osm({ maxspeed: '50 mph' }))).toBeNull();
    expect(refineWithOsm(s, null)).toBeNull();
  });

  it('reads a looked-up way’s per-direction limits only when the routing data had no limit', () => {
    const dir = { 'maxspeed:forward': '50 mph', 'maxspeed:backward': '35 mph' };
    // No limit from routing: the lookup's higher direction fills it in.
    expect(stretchFacts(at({}), osm(dir)).maxspeed).toBe('50 mph');
    // Routing already resolved the travelled direction: keep it.
    expect(stretchFacts(at({ maxspeed: '60' }), osm(dir))).toMatchObject({ maxspeed: '60', maxspeedApprox: true });
    expect(refineWithOsm(at({ maxspeed: '60' }), osm(dir))).toBeNull();
  });

  it('refines with the same rider corrections the check used', () => {
    const insp = buildRouteInspection(route, bro({ maxspeed: '60' }), 2, { extrasForWay: () => ({ felt: 'harder' }) })!;
    const r = refineWithOsm(insp.stretches[0], osm({ maxspeed: '35 mph' }))!;
    expect(r.comfort.cls).toBe(3); // class 2 at 35 mph, one up for "felt harder"
    expect(r.changed).toEqual(['maxspeed']);
  });

  it('labels a routing-data speed as approximate until the exact one is known', () => {
    const s = at({ maxspeed: '60', lanes: '2' });
    expect(stretchFacts(s, null)).toEqual({ maxspeed: '60', maxspeedApprox: true, lanes: '2' });
    expect(stretchFacts(s, osm({ maxspeed: '40 mph', lanes: '3' }))).toEqual({ maxspeed: '40 mph', maxspeedApprox: false, lanes: '3' });
    // OSM lacks the tag: keep the routing data rather than "not mapped".
    expect(stretchFacts(s, osm({}))).toEqual({ maxspeed: '60', maxspeedApprox: true, lanes: '2' });
    expect(approxSpeedText('60', true)).toBe('About 35–40 mph');
    expect(approxSpeedText('80', false)).toBe('About 80 km/h');
    expect(approxSpeedText('50 mph', true)).toBeNull();
  });
});

describe('one stretch per run of identical facts', () => {
  // BRouter splits its rows wherever any tag changes, including the
  // environmental estimates the card never shows.
  const piece = (id: number, from: number, to: number, extra: Record<string, string> = {}) =>
    way(id, from, to, { highway: 'secondary', maxspeed: '90', lanes: '2', name: 'Nelson Rd', ...extra });

  it('merges consecutive BRouter pieces that read the same', () => {
    const insp = buildRouteInspection(route, [
      piece(-1, 0, 10, { estimated_noise_class: '3' }),
      piece(-2, 10, 20, { estimated_noise_class: '5' }),
      piece(-3, 20, 30),
    ], 3)!;
    expect(insp.stretches).toHaveLength(1);
    const s = insp.stretches[0];
    expect([s.startIdx, s.endIdx]).toEqual([0, 29]);
    expect(s.length_m).toBeCloseTo(insp.total_m, 0);
    expect(s.way?.id).toBe(-1);
  });

  it('splits where a fact the rider sees changes', () => {
    const insp = buildRouteInspection(route, [
      piece(-1, 0, 10),
      piece(-2, 10, 20, { maxspeed: '70' }),
      piece(-3, 20, 30, { maxspeed: '70', cycleway: 'lane' }),
    ], 3)!;
    expect(insp.stretches.map((s) => [s.startIdx, s.endIdx])).toEqual([[0, 9], [10, 19], [20, 29]]);
  });

  it('keeps two real OSM ways apart, since corrections attach by way id', () => {
    const insp = buildRouteInspection(route, [piece(101, 0, 15), piece(102, 15, 30)], 3)!;
    expect(insp.stretches.map((s) => s.way?.id)).toEqual([101, 102]);
  });

  it('does not merge across a different rider correction', () => {
    const insp = buildRouteInspection(route, [piece(-1, 0, 15), piece(-2, 15, 30)], 3, {
      extrasForWay: (w) => (w.id === -2 ? { felt: 'harder' } : null),
    })!;
    expect(insp.stretches).toHaveLength(2);
  });
});

describe('copy rule: no absolutes', () => {
  it('holds for every inspector string', () => {
    const ABSOLUTES = /\b(never|always|guarantee[sd]?|guaranteed)\b/i;
    const insp = buildRouteInspection(route, ways, 1)!;
    const generated = insp.stretches.flatMap((s) => {
      const e = explainStretch(s, 1);
      return [e.title, ...e.lines, e.dataNote];
    });
    const lane = (id: number, tags: Record<string, string>) => way(id, 0, 30, { highway: 'tertiary', cycleway: 'lane', ...tags });
    const refined = [['60', '35 mph'], ['60', '40 mph'], ['', '50 mph']].flatMap(([bucket, posted]) => {
      const s = buildRouteInspection(route, [lane(-1, bucket ? { maxspeed: bucket } : {})], 2)!.stretches[0];
      const e = explainStretch(s, 2, lane(9, { maxspeed: posted }));
      return [e.title, ...e.lines, e.dataNote];
    });
    for (const s of [...allInspectionCopy(), ...generated, ...refined]) expect(s).not.toMatch(ABSOLUTES);
  });
});

describe('bike space the map leaves blank', () => {
  const PRIMARY = { highway: 'primary', maxspeed: '45 mph', lanes: '2', name: 'North 95th Street' };
  const r = line(30);

  it('a blank piece between two mapped bike lanes reads as a likely lane, card and check alike', () => {
    const ws = [
      way(11, 0, 10, { ...PRIMARY, 'cycleway:both': 'lane' }),
      way(12, 10, 17, PRIMARY),
      way(13, 17, 30, { ...PRIMARY, 'cycleway:both': 'lane' }),
    ];
    const insp = buildRouteInspection(r, ws, 3)!;
    const gap = insp.stretches.find((s) => s.way?.id === 12)!;
    expect(gap.comfort?.cls).toBe(4);
    expect(gap.comfort?.bikeSpace).toBe('likely');
    expect(gap.facility).toBe('lane');
    expect(explainStretch(gap, 3).lines).toContain(INSPECTION_COPY.bikeSpaceLikelyLine);
  });

  it('a road with nothing mapped either side keeps the cautious class and says it is not mapped', () => {
    const insp = buildRouteInspection(r, [way(21, 0, 30, PRIMARY)], 3)!;
    const s = insp.stretches[0];
    expect(s.comfort?.cls).toBe(5);
    expect(s.comfort?.bikeSpace).toBe('unmapped');
    expect(explainStretch(s, 3).lines).toContain(INSPECTION_COPY.bikeSpaceUnmappedLine);
  });

  it('a rider shoulder report shows as a shoulder', () => {
    const insp = buildRouteInspection(r, [way(21, 0, 30, PRIMARY)], 3, { extrasForWay: () => ({ shoulder: 'yes' }) })!;
    const s = insp.stretches[0];
    expect(s.comfort?.cls).toBe(3);
    expect(s.facility).toBe('shoulder');
    expect(s.status).toBe('free');
  });
});
