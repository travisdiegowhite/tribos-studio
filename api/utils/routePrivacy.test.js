import { describe, it, expect } from 'vitest';
import { trimRouteEnds, publicView, publicThumbPolyline, normalizeComfortSummary, endsHiddenFor } from './routePrivacy.js';
import { haversineDistance } from './polylineDecode.js';

// A straight line north from (-105, 40), one point every ~50 m, n points.
function line(n, stepDeg = 0.00045) {
  return Array.from({ length: n }, (_, i) => [-105, 40 + i * stepDeg]);
}
const m = (a, b) => haversineDistance(a[1], a[0], b[1], b[0]) * 1000;

describe('trimRouteEnds', () => {
  it('cuts about 300 m off each end of a long route', () => {
    const coords = line(200); // ~10 km
    const out = trimRouteEnds(coords);
    expect(m(coords[0], out[0])).toBeGreaterThanOrEqual(300);
    expect(m(coords[0], out[0])).toBeLessThan(360);
    expect(m(coords[coords.length - 1], out[out.length - 1])).toBeGreaterThanOrEqual(300);
  });

  it('hides the block on a route that winds around near home', () => {
    // Out 150 m east, back west, then north: the straight-line rule keeps
    // trimming until the line is really 300 m away.
    const wiggle = [[-105, 40], [-104.9985, 40], [-105, 40.0001], ...line(200).slice(1)];
    const out = trimRouteEnds(wiggle);
    expect(m(wiggle[0], out[0])).toBeGreaterThanOrEqual(300);
  });

  it('caps each cut at 10% of the route', () => {
    const coords = line(30); // ~1.3 km
    const out = trimRouteEnds(coords);
    expect(out.length).toBeLessThan(coords.length);
    expect(m(coords[0], out[0])).toBeLessThanOrEqual(1300 * 0.1 + 50);
  });

  it('leaves very short routes and bad input alone', () => {
    const tiny = line(8); // ~315 m
    expect(trimRouteEnds(tiny)).toBe(tiny);
    expect(trimRouteEnds(null)).toBe(null);
    const bad = [[1, 2], ['x', 3], [4, 5]];
    expect(trimRouteEnds(bad)).toBe(bad);
  });
});

describe('publicView', () => {
  const coords = line(200);
  const route = {
    id: 'r1',
    hide_ends: true,
    geometry: { type: 'LineString', coordinates: coords },
    start_latitude: 40, start_longitude: -105,
    end_latitude: coords[199][1], end_longitude: -105,
    waypoints: [
      { id: 'a', position: coords[0], type: 'start' },
      { id: 'b', position: coords[100], type: 'via' },
      { id: 'c', position: coords[2], type: 'via' },
      { id: 'd', position: coords[199], type: 'end' },
      { lat: 40.00001, lng: -105 },
    ],
  };

  it('gives the owner everything', () => {
    const v = publicView(route, { isOwner: true });
    expect(v.geometry.coordinates).toBe(coords);
    expect(v.ends_hidden).toBe(false);
    expect(v.hide_ends).toBeUndefined();
  });

  it('trims for everyone else and moves the ends', () => {
    const v = publicView(route, { isOwner: false });
    const shown = v.geometry.coordinates;
    expect(v.ends_hidden).toBe(true);
    expect(shown.length).toBeLessThan(coords.length);
    expect([v.start_longitude, v.start_latitude]).toEqual(shown[0]);
    expect(v.end_latitude).toBe(shown[shown.length - 1][1]);
    expect(m(coords[0], [v.start_longitude, v.start_latitude])).toBeGreaterThanOrEqual(300);
  });

  it('moves the start and end waypoints and drops others near the ends', () => {
    const v = publicView(route, { isOwner: false });
    const shown = v.geometry.coordinates;
    expect(v.waypoints.map((w) => w.id)).toEqual(['a', 'b', 'd']);
    expect(v.waypoints[0].position).toEqual(shown[0]);
    expect(v.waypoints[2].position).toEqual(shown[shown.length - 1]);
  });

  it('respects hide_ends off', () => {
    const v = publicView({ ...route, hide_ends: false }, { isOwner: false });
    expect(v.geometry.coordinates).toBe(coords);
    expect(v.ends_hidden).toBe(false);
  });

  it('drops exact ends from a read with no geometry', () => {
    const { geometry: _g, ...noGeom } = route;
    const v = publicView(noGeom, { isOwner: false });
    expect(v.start_latitude).toBeUndefined();
    expect(v.waypoints).toBeUndefined();
    expect(v.ends_hidden).toBe(true);
  });

  it('treats a missing hide_ends (column absent) as hidden', () => {
    expect(endsHiddenFor({}, false)).toBe(true);
    expect(endsHiddenFor({}, true)).toBe(false);
  });
});

describe('publicThumbPolyline', () => {
  it('encodes the trimmed line unless hiding is off', () => {
    const coords = line(200);
    expect(publicThumbPolyline(coords, true)).not.toBe(publicThumbPolyline(coords, false));
    expect(publicThumbPolyline(null)).toBe(null);
  });
});

describe('normalizeComfortSummary', () => {
  it('keeps valid levels and clamps', () => {
    const s = normalizeComfortSummary({
      v: 1,
      levels: { 1: { within_pct: 55.55, passes: false }, 3: { within_pct: 120, passes: true }, 9: { within_pct: 1 }, 4: { within_pct: 'x' } },
      unknown_pct: 4,
      computed_at: '2026-11-29T10:00:00Z',
      extra: 'dropped',
    });
    expect(s).toEqual({
      v: 1,
      levels: { 1: { within_pct: 55.6, passes: false }, 3: { within_pct: 100, passes: true } },
      unknown_pct: 4,
      computed_at: '2026-11-29T10:00:00.000Z',
    });
  });

  it('rejects junk', () => {
    expect(normalizeComfortSummary(null)).toBe(null);
    expect(normalizeComfortSummary({ v: 2, levels: {} })).toBe(null);
    expect(normalizeComfortSummary({ v: 1, levels: { 1: {} } })).toBe(null);
  });
});
