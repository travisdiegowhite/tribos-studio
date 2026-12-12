import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import TrainingLoadChart, { PROJECTION_DAYS, buildLoadChartRows, readoutFor } from './TrainingLoadChart';
import { forecastFitness } from '../lib/training/session/forecast';

const history = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 9, 23 + i));
  return { date: d.toISOString().slice(0, 10), tss: 50, ctl: 40, atl: 45, tsb: -5 };
});

function renderChart(props) {
  return render(
    <MantineProvider>
      <TrainingLoadChart data={history} {...props} />
    </MantineProvider>,
  );
}

describe('TrainingLoadChart forecast', () => {
  it('labels the projection when the plan gives one', () => {
    const forecast = forecastFitness({
      from: { date: history[history.length - 1].date, ctl: 40, atl: 45 },
      planned: [{ scheduled_date: '2026-11-24', target_rss: 80 }],
      days: 14,
    });
    renderChart({ forecast });
    expect(screen.getByTestId('forecast-legend').textContent).toMatch(/Projected/);
  });

  it('shows no projection without a forecast', () => {
    renderChart({});
    expect(screen.queryByTestId('forecast-legend')).toBeNull();
  });
});

describe('buildLoadChartRows', () => {
  const forecast = Array.from({ length: 60 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 10, 22 + i)).toISOString().slice(0, 10),
    ctl: 40,
    atl: 40,
    tsb: 0,
    load: 50,
  }));

  it('never lets the projection outgrow the history it continues', () => {
    for (const [range, days] of Object.entries(PROJECTION_DAYS)) {
      const rows = buildLoadChartRows({ data: history, range, forecast });
      expect(rows.filter((r) => r.projected).length).toBe(days);
    }
  });

  it('joins the projection to the last real day', () => {
    const rows = buildLoadChartRows({ data: history, range: '30', forecast });
    const lastReal = rows.filter((r) => !r.projected).pop();
    expect(lastReal).toMatchObject({ ctl: 40, ctlF: 40, tsbF: -5 });
  });

  it('plots every row on a fixed range and ignores the forecast', () => {
    const rows = buildLoadChartRows({ data: history, range: '7', fixedRange: true, forecast });
    expect(rows.length).toBe(history.length);
  });
});

describe('readoutFor', () => {
  it('reads the projection on a projected day', () => {
    expect(readoutFor({ date: '2026-12-01', projected: true, ctlF: 50, atlF: 30, tsbF: 20, plannedTss: 80 })).toMatchObject({
      ctl: 50, atl: 30, tsb: 20, stress: 80, projected: true,
    });
    expect(readoutFor({ date: '2026-11-01', ctl: 40, atl: 45, tsb: -5, tss: 60 })).toMatchObject({ ctl: 40, tsb: -5, stress: 60 });
  });
});

describe('TrainingLoadChart readout', () => {
  it('rests on today', () => {
    renderChart({});
    expect(screen.getByTestId('load-readout-date').textContent).toBe('Today');
    expect(screen.getByTestId('load-readout').textContent).toMatch(/Fitness40/);
  });
});
