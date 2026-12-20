import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import { LimitsMissCard, LimitsResultCard } from '../LimitsCards';
import type { LimitResult } from '../../../../utils/routeLimits';

const met: LimitResult = {
  passes: true,
  distanceError: 0.02,
  checks: [
    { kind: 'distance', ok: true, text: '61 km (asked 60 km)' },
    { kind: 'comfort', ok: true, text: 'Within Comfort 2' },
  ],
};
const missed: LimitResult = {
  passes: false,
  distanceError: 0.18,
  checks: [
    { kind: 'distance', ok: false, text: '71 km (asked 60 km)' },
    { kind: 'comfort', ok: true, text: 'Within Comfort 2' },
  ],
};

function wrap(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('LimitsResultCard', () => {
  it('lists each limit with a tick or cross', () => {
    wrap(<LimitsResultCard result={met} offLimits={false} />);
    expect(screen.getByTestId('rb2-limits-result')).toHaveTextContent('Meets your limits');
    const rows = screen.getByTestId('rb2-limits-checklist').querySelectorAll('li');
    expect([...rows].map((r) => r.getAttribute('data-ok'))).toEqual(['true', 'true']);
  });

  it('labels a route shown anyway', () => {
    wrap(<LimitsResultCard result={missed} offLimits />);
    expect(screen.getByTestId('rb2-limits-result')).toHaveTextContent('Doesn’t meet your limits');
    expect(screen.getByText('71 km (asked 60 km)').closest('li')).toHaveAttribute('data-ok', 'false');
  });
});

describe('LimitsMissCard', () => {
  it('says nothing met, and offers the closest and a comfort loop', () => {
    const onShowClosest = vi.fn();
    const onTryComfortLoop = vi.fn();
    const onChangeLimits = vi.fn();
    wrap(
      <LimitsMissCard
        closest={missed}
        comfortLoopEligible
        comfortLoopStatus="idle"
        onShowClosest={onShowClosest}
        onTryComfortLoop={onTryComfortLoop}
        onChangeLimits={onChangeLimits}
      />,
    );
    expect(screen.getByTestId('rb2-limits-miss')).toHaveTextContent('None of the routes met your limits.');
    fireEvent.click(screen.getByTestId('rb2-limits-show-closest'));
    fireEvent.click(screen.getByTestId('rb2-limits-comfort-loop'));
    fireEvent.click(screen.getByTestId('rb2-limits-change'));
    expect(onShowClosest).toHaveBeenCalled();
    expect(onTryComfortLoop).toHaveBeenCalled();
    expect(onChangeLimits).toHaveBeenCalled();
  });

  it('hides the comfort loop when not eligible and reports when it found none', () => {
    wrap(
      <LimitsMissCard closest={missed} comfortLoopEligible={false} comfortLoopStatus="none" onShowClosest={vi.fn()} onTryComfortLoop={vi.fn()} />,
    );
    expect(screen.queryByTestId('rb2-limits-comfort-loop')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/didn’t fit these limits either/);
  });
});

describe('LimitsMissCard on a route already shown', () => {
  const comfortMissed: LimitResult = {
    passes: false,
    distanceError: 0.16,
    checks: [
      { kind: 'distance', ok: false, text: '42 mi (asked 50 mi)' },
      { kind: 'comfort', ok: false, text: 'Uses roads well above Comfort 1' },
    ],
  };

  it('asks to fit it to the rider’s comfort level instead of offering it', () => {
    const onTryComfortLoop = vi.fn();
    const onKeep = vi.fn();
    wrap(
      <LimitsMissCard
        shown
        closest={comfortMissed}
        comfortLevel={1}
        comfortLoopEligible
        comfortLoopStatus="idle"
        onShowClosest={vi.fn()}
        onTryComfortLoop={onTryComfortLoop}
        onChangeLimits={vi.fn()}
        onKeep={onKeep}
      />,
    );
    const card = screen.getByTestId('rb2-limits-ask');
    expect(card).toHaveTextContent('This route doesn’t meet all your limits.');
    expect(card).toHaveTextContent('Want me to fit it to Comfort 1?');
    expect(card).not.toHaveTextContent('None of the routes met your limits.');
    expect(screen.queryByTestId('rb2-limits-show-closest')).toBeNull();
    fireEvent.click(screen.getByTestId('rb2-limits-fit-comfort'));
    fireEvent.click(screen.getByTestId('rb2-limits-keep'));
    expect(screen.getByTestId('rb2-limits-fit-comfort')).toHaveTextContent('Fit to Comfort 1');
    expect(onTryComfortLoop).toHaveBeenCalled();
    expect(onKeep).toHaveBeenCalled();
  });

  it('offers no comfort fit when comfort was met, or no comfort loop fits the ask', () => {
    const { unmount } = wrap(
      <LimitsMissCard shown closest={missed} comfortLevel={2} comfortLoopEligible comfortLoopStatus="idle" onShowClosest={vi.fn()} onTryComfortLoop={vi.fn()} onKeep={vi.fn()} />,
    );
    expect(screen.queryByTestId('rb2-limits-fit-comfort')).toBeNull();
    expect(screen.getByTestId('rb2-limits-keep')).toBeInTheDocument();
    unmount();
    wrap(
      <LimitsMissCard shown closest={comfortMissed} comfortLevel={1} comfortLoopEligible={false} comfortLoopStatus="idle" onShowClosest={vi.fn()} onTryComfortLoop={vi.fn()} onKeep={vi.fn()} />,
    );
    expect(screen.queryByTestId('rb2-limits-fit-comfort')).toBeNull();
  });
});
