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
