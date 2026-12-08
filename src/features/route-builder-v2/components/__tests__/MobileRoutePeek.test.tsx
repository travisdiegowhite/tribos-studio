import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi } from 'vitest';
import { MobileRoutePeek, type MobileRoutePeekProps } from '../MobileRoutePeek';

const STATS = { distance_km: 52.3, elevation_gain_m: 612, duration_s: 7300 };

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
});
