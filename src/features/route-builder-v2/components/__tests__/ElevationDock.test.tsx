import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { ElevationDock, chartHeightForWindow, CHART_MAX_PX, CHART_MIN_PX } from '../ElevationDock';
import type { ElevationPoint } from '../../../../hooks/route-builder';

const PROFILE: ElevationPoint[] = [
  { distance_km: 0, elevation_m: 0 },
  { distance_km: 5, elevation_m: 50 },
  { distance_km: 10, elevation_m: 20 },
];

function Harness({ initialCollapsed = false }: { initialCollapsed?: boolean }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  return (
    <MantineProvider>
      <ElevationDock
        profile={PROFILE}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        onHoverKm={vi.fn()}
      />
    </MantineProvider>
  );
}

describe('ElevationDock', () => {
  it('renders nothing without a usable profile', () => {
    render(
      <MantineProvider>
        <ElevationDock profile={null} collapsed={false} onCollapsedChange={vi.fn()} />
      </MantineProvider>,
    );
    expect(screen.queryByTestId('rb2-elevation-dock')).toBeNull();
  });

  it('shows the chart when expanded', () => {
    render(<Harness />);
    expect(screen.getByTestId('rb2-elevation-dock')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-elevation-panel')).toBeInTheDocument();
  });

  it('hides the chart when collapsed', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('rb2-elevation-dock-toggle'));
    expect(screen.getByTestId('rb2-elevation-dock')).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-elevation-panel')).toBeNull();
  });

  it('puts the 28 px collapse button in the chart header, not a strip above it', () => {
    render(<Harness />);
    const toggle = screen.getByTestId('rb2-elevation-dock-toggle');
    expect(toggle.closest('[data-testid="rb2-elevation-panel"]')).not.toBeNull();
    expect(toggle).toHaveStyle({ width: '28px', height: '28px' });
  });
});

describe('ElevationDock sized to the window', () => {
  it('scales the chart with the window height, within limits', () => {
    expect(chartHeightForWindow(500)).toBe(CHART_MIN_PX);
    expect(chartHeightForWindow(860)).toBe(138);
    expect(chartHeightForWindow(1400)).toBe(CHART_MAX_PX);
  });

  it('shows the climbing total and the silhouette when collapsed', () => {
    render(<Harness initialCollapsed />);
    expect(screen.getByTestId('rb2-elevation-dock-gain')).toHaveTextContent('↑ 50 m');
    expect(screen.getByTestId('rb2-elevation-sparkline')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-elevation-dock-toggle')).toHaveAccessibleName(/50 m of climbing/);
  });
});
