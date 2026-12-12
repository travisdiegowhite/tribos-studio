import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import PersonalRecordsCard, { computeRecords } from './PersonalRecordsCard';

const fmtD = (km) => `${km.toFixed(1)} km`;
const fmtE = (m) => `${m} m`;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

const rides = [
  { distance_km: 120, total_elevation_gain: 1500, moving_time: 16000, average_watts: 210, start_date: daysAgo(5) },
  { distance_km: 60, total_elevation_gain: 400, moving_time: 7000, average_watts: 230, start_date: daysAgo(90) },
];
const runs = [{ distance_km: 12, total_elevation_gain: 150, moving_time: 4000, average_watts: 0, start_date: daysAgo(3) }];

const wrap = (ui) => render(<MantineProvider>{ui}</MantineProvider>);

describe('computeRecords', () => {
  it('finds lifetime bests and the ones set in the last 30 days', () => {
    const r = computeRecords(rides, { formatDistance: fmtD, formatElevation: fmtE });
    expect(r.lifetime.map((s) => s.label)).toEqual(['Longest ride', 'Most climbing', 'Avg power PR', 'Longest duration']);
    expect(r.recentPRs.map((p) => p.type)).toEqual(['Longest ride', 'Most climbing']);
  });

  it('has no power record for runs', () => {
    const r = computeRecords(runs, { isRun: true, formatDistance: fmtD, formatElevation: fmtE });
    expect(r.lifetime.map((s) => s.label)).not.toContain('Avg power PR');
  });
});

describe('PersonalRecordsCard', () => {
  it('shows one heading for rides and runs, with a group for each', () => {
    wrap(<PersonalRecordsCard rides={rides} runs={runs} formatDistance={fmtD} formatElevation={fmtE} />);
    expect(screen.getAllByText('Personal records')).toHaveLength(1);
    expect(screen.getByTestId('personal-records-ride')).toBeTruthy();
    expect(screen.getByTestId('personal-records-run')).toBeTruthy();
    expect(screen.getByText('Rides · lifetime bests')).toBeTruthy();
    expect(screen.getByText('Run · most climbing')).toBeTruthy();
    expect(screen.getByText('4 new PRs this month')).toBeTruthy();
  });

  it('reads as before with one sport', () => {
    wrap(<PersonalRecordsCard rides={rides} formatDistance={fmtD} formatElevation={fmtE} />);
    expect(screen.getByText('Lifetime bests')).toBeTruthy();
    expect(screen.queryByTestId('personal-records-run')).toBeNull();
  });
});
