import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import { StagePlanPanel } from '../StagePlanPanel';
import type { PlannedDay, UseStagePlanReturn } from '../../../../hooks/route-builder/useStagePlan';

const day = (over: Partial<PlannedDay>): PlannedDay => ({
  index: 0,
  start_km: 0,
  end_km: 100,
  distance_km: 100,
  gain_m: 1200,
  loss_m: 900,
  seconds: 5 * 3600 + 20 * 60,
  place: null,
  options: [],
  resupply: [],
  lookupFailed: false,
  isLast: false,
  ...over,
});

function makePlan(over: Partial<UseStagePlanReturn> = {}): UseStagePlanReturn {
  return {
    active: true,
    stale: false,
    settings: { mode: 'days', value: 2, overnight: 'either' },
    days: [
      day({ place: { id: 'p', name: 'Pine Lodge', category: 'lodging', lat: 40, lon: -105, km: 100, offRoute_m: 800 }, options: [{ id: 'q', name: 'Creek Camp', category: 'camping', lat: 40, lon: -105, km: 96, offRoute_m: 300 }], resupply: [{ id: 'g', name: 'Corner Store', category: 'groceries', lat: 40, lon: -105, km: 92, offRoute_m: 50 }] }),
      day({ index: 1, start_km: 100, end_km: 190, distance_km: 90, isLast: true }),
    ],
    breaks_km: [100],
    placesStatus: 'ready',
    split: vi.fn(),
    clear: vi.fn(),
    findPlaces: vi.fn().mockResolvedValue(undefined),
    moveEnd: vi.fn(),
    exportDay: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

function renderPanel(plan: UseStagePlanReturn, extra: Partial<React.ComponentProps<typeof StagePlanPanel>> = {}) {
  const onSelectDay = vi.fn();
  render(
    <MantineProvider>
      <StagePlanPanel plan={plan} hasRoute isImperial={false} selectedDay={null} onSelectDay={onSelectDay} {...extra} />
    </MantineProvider>,
  );
  return { onSelectDay };
}

describe('StagePlanPanel', () => {
  it('shows each day with distance, climbing, time, stop and resupply', () => {
    renderPanel(makePlan());
    expect(screen.getByTestId('rb2-stage-day-0')).toHaveTextContent('100 km · ↑ 1,200 m · ~5h 20m');
    expect(screen.getByTestId('rb2-stage-day-0-end')).toHaveTextContent('Ends near Pine Lodge (lodging, 0.8 km off route)');
    expect(screen.getByTestId('rb2-stage-day-0')).toHaveTextContent('Resupply: Corner Store (92 km)');
    expect(screen.queryByTestId('rb2-stage-day-1-end')).toBeNull();
  });

  it('splits with the chosen mode and value', () => {
    const plan = makePlan();
    renderPanel(plan);
    fireEvent.change(screen.getByTestId('rb2-stage-value'), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('rb2-stage-split'));
    expect(plan.split).toHaveBeenLastCalledWith({ mode: 'days', value: 3, overnight: 'either' });
    fireEvent.click(screen.getByRole('radio', { name: 'Dist/day' }));
    expect(plan.split).toHaveBeenLastCalledWith({ mode: 'distance', value: 100, overnight: 'either' });
  });

  it('finds places, shows a day on the map, and clears', () => {
    const plan = makePlan();
    const { onSelectDay } = renderPanel(plan);
    fireEvent.click(screen.getByTestId('rb2-stage-find-places'));
    expect(plan.findPlaces).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('rb2-stage-day-1-show'));
    expect(onSelectDay).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByTestId('rb2-stage-clear'));
    expect(plan.clear).toHaveBeenCalled();
  });

  it('says when nothing was found, a lookup failed, or the route changed', () => {
    renderPanel(
      makePlan({
        stale: true,
        days: [day({}), day({ index: 1, lookupFailed: true }), day({ index: 2, isLast: true })],
      }),
    );
    expect(screen.getByTestId('rb2-stage-day-0-end')).toHaveTextContent('No lodging or camping found nearby.');
    expect(screen.getByTestId('rb2-stage-day-1-end')).toHaveTextContent('Couldn’t look up places here.');
    expect(screen.getByRole('status')).toHaveTextContent(/route changed/);
  });

  it('asks for a route first, and says a short route fits in a day', () => {
    const { unmount } = render(
      <MantineProvider>
        <StagePlanPanel plan={makePlan()} hasRoute={false} selectedDay={null} onSelectDay={vi.fn()} />
      </MantineProvider>,
    );
    expect(screen.getByTestId('rb2-stage-panel')).toHaveTextContent(/Build or load a route/);
    unmount();
    renderPanel(makePlan({ days: [day({ isLast: true })], breaks_km: [] }));
    expect(screen.getByTestId('rb2-stage-panel')).toHaveTextContent('fits in one day');
  });
});
