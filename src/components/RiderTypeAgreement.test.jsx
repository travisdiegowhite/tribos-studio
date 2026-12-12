import { describe, it, expect, vi } from 'vitest';
import { cloneElement } from 'react';
import { render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import PowerDurationCurve from './PowerDurationCurve';
import AthleteBenchmarking from './AthleteBenchmarking';

vi.mock('recharts', async (importOriginal) => {
  const recharts = await importOriginal();
  return { ...recharts, ResponsiveContainer: ({ children }) => cloneElement(children, { width: 600, height: 200 }) };
});

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

// Recent rides are sprint-heavy; the all-time bests are threshold-led. The
// curve's 90-day window alone would have said "Sprinter".
const activities = [
  { start_date: daysAgo(10), average_watts: 200, power_curve_summary: { '5s': 900, '60s': 420, '300s': 250, '1200s': 215 } },
  { start_date: daysAgo(200), average_watts: 230, power_curve_summary: { '5s': 780, '60s': 430, '300s': 300, '1200s': 280 } },
];

const wrap = (ui) => render(<MantineProvider>{ui}</MantineProvider>);

describe('rider type', () => {
  it('reads the same on the power curve and in benchmarking', () => {
    wrap(
      <>
        <PowerDurationCurve activities={activities} ftp={270} weight={72} />
        <div data-testid="bench">
          <AthleteBenchmarking activities={activities} ftp={270} weight={72} />
        </div>
      </>,
    );
    const badge = screen.getByTestId('pdc-rider-type').textContent;
    expect(badge).toBe('TIME TRIALIST');
    expect(within(screen.getByTestId('bench')).getByText(badge)).toBeTruthy();
  });
});
