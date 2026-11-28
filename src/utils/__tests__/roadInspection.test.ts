import { describe, expect, it } from 'vitest';
import type { Coordinate } from '../../types/geo';
import type { TaggedWay } from '../wayTags';
import {
  allInspectionCopy,
  buildRouteInspection,
  explainStretch,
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

describe('copy rule: no absolutes', () => {
  it('holds for every inspector string', () => {
    const ABSOLUTES = /\b(never|always|guarantee[sd]?|guaranteed)\b/i;
    const insp = buildRouteInspection(route, ways, 1)!;
    const generated = insp.stretches.flatMap((s) => {
      const e = explainStretch(s, 1);
      return [e.title, ...e.lines, e.dataNote];
    });
    for (const s of [...allInspectionCopy(), ...generated]) expect(s).not.toMatch(ABSOLUTES);
  });
});
