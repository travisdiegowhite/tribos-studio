import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../../types/geo';
import type { TaggedWay } from '../../../../utils/wayTags';
import { buildRouteInspection } from '../../../../utils/roadInspection';
import { RoadInspectorCard, formatGrade } from '../RoadInspectorCard';
import type { RoadSelection } from '../../../../hooks/route-builder/useRoadInspector';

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
});
