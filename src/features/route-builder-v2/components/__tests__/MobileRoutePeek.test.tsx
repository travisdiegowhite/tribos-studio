import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi } from 'vitest';
import { MobileRoutePeek, peekHasProfile, type MobileRoutePeekProps } from '../MobileRoutePeek';

const STATS = { distance_km: 52.3, elevation_gain_m: 612, duration_s: 7300 };
const PROFILE = [
  { distance_km: 0, elevation_m: 1600 },
  { distance_km: 26, elevation_m: 2100 },
  { distance_km: 52.3, elevation_m: 1610 },
];

function renderPeek(props: Partial<MobileRoutePeekProps> = {}) {
  const all: MobileRoutePeekProps = {
    stats: STATS,
    onOpenDetails: vi.fn(),
    onPlan: vi.fn(),
    onSave: vi.fn(),
    ...props,
  };
  render(
    <MantineProvider>
      <MobileRoutePeek {...all} />
    </MantineProvider>,
  );
  return all;
}

describe('MobileRoutePeek', () => {
  it('before a route: says how to start and opens the planner', () => {
    const p = renderPeek({ stats: null });
    expect(screen.getByTestId('rb2-mobile-peek-empty')).toHaveTextContent(/tap the map/i);
    fireEvent.click(screen.getByTestId('rb2-mobile-plan'));
    expect(p.onPlan).toHaveBeenCalled();
    expect(screen.queryByTestId('rb2-mobile-peek-save')).not.toBeInTheDocument();
  });

  it('a ride: distance · climbing · time on one line, in the rider units', () => {
    renderPeek({ isImperial: true });
    expect(screen.getByTestId('rb2-mobile-peek-stats')).toHaveTextContent('32mi · 2008ft · 2h 1m');
  });

  it('a run adds the average pace', () => {
    renderPeek({ sport: 'running', stats: { distance_km: 4, elevation_gain_m: 0, duration_s: 1440 } });
    expect(screen.getByTestId('rb2-mobile-peek-stats')).toHaveTextContent('4.0km · 0m · 24m · 6:00/km');
  });

  it('tapping the summary opens the route details', () => {
    const p = renderPeek();
    fireEvent.click(screen.getByTestId('rb2-mobile-peek-summary'));
    expect(p.onOpenDetails).toHaveBeenCalled();
  });

  it('shows the miss against the target instead of the name when there is one', () => {
    renderPeek({
      routeName: 'Lunch loop',
      targetStatus: { mode: 'time', error: -0.07, label: '6 min under 90' },
    });
    expect(screen.getByTestId('rb2-mobile-peek-target')).toHaveTextContent('6 min under 90');
    expect(screen.queryByText('Lunch loop')).not.toBeInTheDocument();
  });

  it('Save reflects the save state and is inert while saving', () => {
    const p = renderPeek({ saveState: 'saving' });
    const save = screen.getByTestId('rb2-mobile-peek-save');
    expect(save).toHaveTextContent('Saving');
    fireEvent.click(save);
    expect(p.onSave).not.toHaveBeenCalled();
  });

  it('draws the elevation sparkline under the stats, and it opens the details too', () => {
    const p = renderPeek({ profile: PROFILE });
    const spark = screen.getByTestId('rb2-elevation-sparkline');
    expect(spark).toHaveAttribute('aria-hidden');
    fireEvent.click(spark);
    expect(p.onOpenDetails).toHaveBeenCalled();
  });

  it('draws no sparkline without a profile', () => {
    renderPeek({ profile: null });
    expect(screen.queryByTestId('rb2-elevation-sparkline')).not.toBeInTheDocument();
  });

  it('draws no sparkline before there is a route, even with a stale profile', () => {
    renderPeek({ stats: null, profile: PROFILE });
    expect(screen.queryByTestId('rb2-elevation-sparkline')).not.toBeInTheDocument();
  });
});

describe('peekHasProfile', () => {
  it('is true only with a route and a drawable profile', () => {
    expect(peekHasProfile(STATS, PROFILE)).toBe(true);
    expect(peekHasProfile(STATS, null)).toBe(false);
    expect(peekHasProfile(STATS, [PROFILE[0]])).toBe(false);
    expect(peekHasProfile(null, PROFILE)).toBe(false);
    expect(peekHasProfile({ ...STATS, distance_km: 0 }, PROFILE)).toBe(false);
  });
});
