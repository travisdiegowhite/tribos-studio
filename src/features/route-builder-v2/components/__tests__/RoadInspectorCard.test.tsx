import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../../types/geo';
import type { TaggedWay } from '../../../../utils/wayTags';
import { buildRouteInspection } from '../../../../utils/roadInspection';
import { RoadInspectorCard, formatGrade, partRows, PARTS_SHOWN } from '../RoadInspectorCard';
import { roadAt, roadLegs } from '../../../../utils/roadSpans';
import type { RoadSelection, SelectedRoad } from '../../../../hooks/route-builder/useRoadInspector';

const LAT = 40;
const STEP = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const line = (n: number, from = 0): Coordinate[] =>
  Array.from({ length: n + 1 }, (_, i) => [-105 + (from + i) * STEP, LAT] as Coordinate);
const route = line(20);
const bro: TaggedWay = { id: -7, geometry: line(10), tags: { highway: 'secondary', maxspeed: '50 mph' } };
const lane: TaggedWay = { id: 42, geometry: line(10, 10), tags: { highway: 'tertiary', maxspeed: '30 mph', cycleway: 'lane', name: 'Iris Ave', surface: 'asphalt', lanes: '2' } };
const insp = buildRouteInspection(route, [bro, lane], 2)!;

function renderCard(sel: Partial<RoadSelection> & Pick<RoadSelection, 'stretch'>, extra: Record<string, unknown> = {}) {
  const onClose = vi.fn();
  const selection: RoadSelection = { line: route, source: 'map', osm: { status: 'none', way: null }, ...sel };
  render(
    <MantineProvider>
      <RoadInspectorCard selection={selection} level={2} onClose={onClose} {...extra} />
    </MantineProvider>,
  );
  return { onClose };
}

describe('RoadInspectorCard', () => {
  it('shows the road, why it is within comfort, and its facts', () => {
    renderCard({ stretch: insp.stretches[1], osm: { status: 'found', way: lane } });
    expect(screen.getByTestId('rb2-road-inspector-name')).toHaveTextContent('Iris Ave');
    expect(screen.getByTestId('rb2-road-inspector-title')).toHaveTextContent('At your comfort level');
    expect(screen.getByTestId('rb2-road-inspector-class')).toHaveTextContent('Comfort class 2');
    expect(screen.getByText('Bike lane')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-road-inspector-speed')).toHaveTextContent('30 mph');
    expect(screen.getByTestId('rb2-road-inspector-surface')).toHaveTextContent('Paved');
    expect(screen.getByTestId('rb2-road-inspector-osm')).toHaveAttribute('href', 'https://www.openstreetmap.org/way/42');
  });

  it('uses the looked-up OSM way for the name and exact speed of a BRouter stretch', () => {
    const real: TaggedWay = { id: 9001, geometry: line(10), tags: { highway: 'secondary', maxspeed: '45 mph', name: 'Hwy 7' } };
    renderCard({ stretch: insp.stretches[0], osm: { status: 'found', way: real } });
    expect(screen.getByTestId('rb2-road-inspector-name')).toHaveTextContent('Hwy 7');
    expect(screen.getByTestId('rb2-road-inspector-speed')).toHaveTextContent('45 mph');
    expect(screen.getByTestId('rb2-road-inspector-title')).toHaveTextContent('levels above your comfort');
  });

  it('marks a routing-data speed as approximate while the OSM lookup runs', () => {
    const bucketed: TaggedWay = { id: -8, geometry: line(20), tags: { highway: 'tertiary', maxspeed: '60', lanes: '2', cycleway: 'lane' } };
    const s = buildRouteInspection(route, [bucketed], 2)!.stretches[0];
    renderCard({ stretch: s, osm: { status: 'loading', way: null } }, { isImperial: true });
    expect(screen.getByTestId('rb2-road-inspector-speed')).toHaveTextContent('About 35–40 mph');
    expect(screen.getByTestId('rb2-road-inspector-lanes')).toHaveTextContent('2');
  });

  it('falls back to the turn-cue street name, and hides comfort for runs', () => {
    renderCard(
      { stretch: insp.stretches[0] },
      { cues: [{ distance_km: 0, streetNames: ['Broadway'] }], sport: 'running' },
    );
    expect(screen.getByTestId('rb2-road-inspector-name')).toHaveTextContent('Broadway');
    expect(screen.queryByTestId('rb2-road-inspector-title')).toBeNull();
    expect(screen.queryByTestId('rb2-road-inspector-speed')).toBeNull();
  });

  it('closes with the button and with Escape', () => {
    const { onClose } = renderCard({ stretch: insp.stretches[1] });
    fireEvent.click(screen.getByTestId('rb2-road-inspector-close'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows a max grade only when the road climbs', () => {
    expect(formatGrade({ avg_grade_pct: 1.7, max_grade_pct: 10.6 })).toBe('1.7% avg · 10.6% max');
    // A descent: the steepest climb inside it is 0, which read as "0.0% max".
    expect(formatGrade({ avg_grade_pct: -0.4, max_grade_pct: 0 })).toBe('-0.4% avg');
    // A short climb with no profile point inside it has no max to report.
    expect(formatGrade({ avg_grade_pct: 4.2, max_grade_pct: 0 })).toBe('4.2% avg');
  });

  it('puts the facts in two columns', () => {
    renderCard({ stretch: insp.stretches[1], osm: { status: 'found', way: lane } });
    expect(screen.getByTestId('rb2-road-inspector-facts').style.gridTemplateColumns).toBe('1fr 1fr');
  });

  describe('the whole road', () => {
    // One named road: 2 lanes at 45, 4 lanes at 45, 2 lanes at 55.
    const r = line(30);
    const parts = [
      { id: -1, geometry: line(8), tags: { highway: 'secondary', maxspeed: '70', lanes: '2' } },
      { id: -2, geometry: line(4, 8), tags: { highway: 'secondary', maxspeed: '70', lanes: '4' } },
      { id: -3, geometry: line(18, 12), tags: { highway: 'secondary', maxspeed: '90', lanes: '2' } },
    ];
    const i3 = buildRouteInspection(r, parts, 3)!;
    const span = roadAt(i3, roadLegs([{ distance_km: 0, streetNames: ['North 95th Street'] }], r, i3), 1000)!;
    const road = (focus: number, ways: SelectedRoad['ways'] = [null, null, null]): SelectedRoad => ({
      ...span,
      key: 'k',
      line: r,
      focus,
      ways,
      waysStatus: 'found',
    });

    it('names the road, gives its whole length, and lists its parts with the one in focus marked', () => {
      const onFocusPart = vi.fn();
      renderCard(
        { stretch: span.parts[1], road: road(1), osm: { status: 'loading', way: null } },
        { isImperial: true, onFocusPart },
      );
      expect(screen.getByTestId('rb2-road-inspector-name')).toHaveTextContent('North 95th Street');
      expect(screen.getByText(/^1\.9 mi · from 0\.0 mi to 1\.9 mi$/)).toBeInTheDocument();
      // The first two parts differ only in lanes: one row, lanes as a range.
      const rows = screen.getAllByTestId('rb2-road-inspector-part');
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent('0.7 mi · class 5 · about 45 mph · 2–4 lanes');
      expect(rows[0]).toHaveAttribute('aria-pressed', 'true');
      expect(rows[1]).toHaveTextContent('1.1 mi · class 5 · about 55 mph · 2 lanes');
      expect(screen.getByTestId('rb2-road-inspector-part-heading')).toHaveTextContent('This part · 0.2 mi · from 0.5 mi');
      fireEvent.click(rows[1]);
      expect(onFocusPart).toHaveBeenCalledWith(2);
      // A row opens on its longest part; the row in focus does nothing.
      fireEvent.click(rows[0]);
      expect(onFocusPart).toHaveBeenCalledTimes(1);
    });

    it('splits rows where the exact limits differ, once the OSM ways are known', () => {
      const way = (mph: string): TaggedWay => ({ id: 9, geometry: line(8), tags: { highway: 'secondary', name: 'North 95th Street', maxspeed: `${mph} mph` } });
      expect(partRows(road(0), true).map((x) => x.indices)).toEqual([[0, 1], [2]]);
      expect(partRows(road(0, [way('45'), way('40'), null]), true).map((x) => x.text)).toEqual([
        '0.5 mi · class 5 · 45 mph · 2 lanes',
        '0.2 mi · class 5 · 40 mph · 4 lanes',
        '1.1 mi · class 5 · about 55 mph · 2 lanes',
      ]);
      expect(partRows(road(0), false)[0].text).toBe('1.2 km · class 5 · about 70 km/h · 2–4 lanes');
    });

    it('is the plain stretch card for a one-part road', () => {
      const one = { ...road(0), parts: [span.parts[0]], ways: [null] };
      renderCard({ stretch: span.parts[0], road: one });
      expect(screen.queryByTestId('rb2-road-inspector-parts')).toBeNull();
      expect(screen.queryByTestId('rb2-road-inspector-part-heading')).toBeNull();
    });

    it('folds a long road after a few rows', () => {
      // Alternate the class so no two neighbours share a row.
      const n = PARTS_SHOWN + 3;
      const many = {
        ...road(0),
        parts: Array.from({ length: n }, (_, i) => ({ ...span.parts[i % 2 === 0 ? 0 : 2], start_m: i * 100 })),
        ways: [],
      };
      renderCard({ stretch: many.parts[0], road: many });
      expect(screen.getAllByTestId('rb2-road-inspector-part')).toHaveLength(PARTS_SHOWN);
      fireEvent.click(screen.getByTestId('rb2-road-inspector-parts-more'));
      expect(screen.getAllByTestId('rb2-road-inspector-part')).toHaveLength(n);
    });
  });
});

describe('bikeSpaceLabel', () => {
  it('says where bike space came from when it is not OSM’s own tag', async () => {
    const { bikeSpaceLabel } = await import('../RoadInspectorCard');
    expect(bikeSpaceLabel({ facility: 'none', comfort: { bikeSpace: 'unmapped' } })).toBe('None mapped');
    expect(bikeSpaceLabel({ facility: 'none', comfort: { bikeSpace: 'tagged' } })).toBe('None');
    expect(bikeSpaceLabel({ facility: 'lane', comfort: { bikeSpace: 'likely' } })).toBe('Bike lane (likely)');
    expect(bikeSpaceLabel({ facility: 'shoulder', comfort: { bikeSpace: 'reported' } })).toBe('Shoulder (riders)');
    expect(bikeSpaceLabel({ facility: 'lane', comfort: { bikeSpace: 'tagged' } })).toBe('Bike lane');
  });
});
