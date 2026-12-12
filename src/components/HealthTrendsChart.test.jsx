import { describe, it, expect, vi } from 'vitest';
import { cloneElement } from 'react';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import HealthTrendsChart, { personalBand } from './HealthTrendsChart';

vi.mock('recharts', async (importOriginal) => {
  const recharts = await importOriginal();
  return { ...recharts, ResponsiveContainer: ({ children }) => cloneElement(children, { width: 600, height: 80 }) };
});

const key = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('personalBand', () => {
  it('is mean ± 1 SD, and needs five days', () => {
    expect(personalBand([1, 2, 3])).toBeNull();
    const [lo, hi] = personalBand([50, 60, 70, 60, 60]);
    expect((lo + hi) / 2).toBeCloseTo(60);
    expect(hi - lo).toBeGreaterThan(0);
  });
});

describe('HealthTrendsChart', () => {
  it('gives each metric with data its own row and skips the rest', () => {
    const data = [0, 1, 2, 3, 4, 5].map((n) => ({ metric_date: key(n), sleep_hours: 7 + n / 10, hrv_ms: 60 + n }));
    render(
      <MantineProvider>
        <HealthTrendsChart data={data} />
      </MantineProvider>,
    );
    expect(screen.getByTestId('health-row-sleep')).toBeTruthy();
    expect(screen.getByTestId('health-row-hrv')).toBeTruthy();
    expect(screen.queryByTestId('health-row-rhr')).toBeNull();
    // Latest sleep is today's 7.0 h.
    expect(screen.getByTestId('health-row-sleep').textContent).toMatch(/7\.0/);
  });

  it('shows the check-in prompt with no data', () => {
    render(
      <MantineProvider>
        <HealthTrendsChart data={[]} onOpenCheckIn={() => {}} />
      </MantineProvider>,
    );
    expect(screen.getByText('Open body check-in')).toBeTruthy();
  });
});
