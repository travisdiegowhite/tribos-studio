import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect } from 'vitest';
import { TrafficStressLegend } from '../TrafficStressLegend';

const summary = {
  totalKm: 10,
  knownKm: 9,
  kmByLts: { 0: 1, 1: 4, 2: 2.5, 3: 1.5, 4: 1 },
  quietPct: 72,
  unknownPct: 10,
  stressScore: 0.3,
  lts4Km: 1,
  maxContinuousLts4Km: 0.6,
};

describe('TrafficStressLegend', () => {
  it('renders the four bands without a summary', () => {
    render(
      <MantineProvider>
        <TrafficStressLegend />
      </MantineProvider>,
    );
    const legend = screen.getByTestId('rb2-stress-legend');
    expect(legend).toHaveTextContent('Calm');
    expect(legend).toHaveTextContent('High stress');
    expect(legend).not.toHaveTextContent('km');
  });

  it('shows km per band and the unmapped share with a summary', () => {
    render(
      <MantineProvider>
        <TrafficStressLegend summary={summary} />
      </MantineProvider>,
    );
    const legend = screen.getByTestId('rb2-stress-legend');
    expect(legend).toHaveTextContent('Calm · 4.0 km');
    expect(legend).toHaveTextContent('High stress · 1.0 km');
    expect(legend).toHaveTextContent('10% unmapped');
  });

  it('converts to miles when imperial', () => {
    render(
      <MantineProvider>
        <TrafficStressLegend summary={summary} isImperial />
      </MantineProvider>,
    );
    expect(screen.getByTestId('rb2-stress-legend')).toHaveTextContent('Calm · 2.5 mi');
  });

  it('renders Road comfort 1–5 tones when comfortValidation is provided', () => {
    render(
      <MantineProvider>
        <TrafficStressLegend
          comfortValidation={{
            level: 2,
            total_m: 16000,
            within_m: 13000,
            flagged_m: 1200,
            blocked_m: 0,
            unknown_m: 1800,
            withinPct: 81.25,
            unknownPct: 11.25,
            segments: [
              { length_m: 8000, tone: 'within', status: 'free', cls: 1, confidence: 'tagged', reasons: [] },
              { length_m: 5000, tone: 'at', status: 'free', cls: 2, confidence: 'tagged', reasons: [] },
              { length_m: 1200, tone: 'flagged', status: 'flagged', cls: 3, confidence: 'tagged', reasons: [] },
              { length_m: 1800, tone: 'unknown', status: 'unknown', cls: null, confidence: 'unknown', reasons: [] },
            ],
            flaggedStretches: [],
            blockedStretches: [],
            unknownStretches: [],
            longestFlagged_m: 1200,
            passes: false,
            failures: [],
            headsUps: [],
          }}
        />
      </MantineProvider>,
    );
    const legend = screen.getByTestId('rb2-stress-legend');
    expect(legend).toHaveTextContent('Road comfort · Comfort 2');
    expect(legend).toHaveTextContent('Within comfort · 8.0 km');
    expect(legend).toHaveTextContent('At Comfort 2 · 5.0 km');
    expect(legend).toHaveTextContent('Above comfort · 1.2 km');
    expect(legend).toHaveTextContent('Speed unmapped · 1.8 km');
  });
});
