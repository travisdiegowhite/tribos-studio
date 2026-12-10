/**
 * Desktop: the road card has the right-hand column to itself. The route cards
 * (details, comfort check) step aside while it's open, and asking for one of
 * them from the top bar closes the road card. Stacked, the road card pushed
 * the corrections and the comfort check below the map.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { UseRoadInspectorReturn } from '../../hooks/route-builder/useRoadInspector';

vi.mock('../../contexts/AuthContext.jsx', () => ({
  useAuth: () => ({ user: null, isAuthenticated: false, loading: false, signOut: vi.fn() }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../../hooks/useGear.ts', () => ({ useGear: () => ({ alerts: [], dismissAlert: vi.fn() }) }));
vi.mock('../../hooks/useActivation.ts', () => ({
  useActivation: () => ({ isDismissed: false, isComplete: false, undismissGuide: vi.fn() }),
}));
vi.mock('../../hooks/useCoachCheckIn', () => ({
  useCoachCheckIn: () => ({ persona: 'pragmatist', savePersona: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('../../features/route-builder-v2/components/Map', () => ({
  Map: ({ children }: { children?: React.ReactNode }) => <div data-testid="rb2-map-stub">{children}</div>,
}));

const inspector = vi.hoisted(() => ({
  status: { state: 'idle' } as { state: 'idle' } | { state: 'loading' },
  clear: (() => {}) as () => void,
}));
vi.mock('../../hooks/route-builder/useRoadInspector', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/route-builder/useRoadInspector')>();
  return {
    ...actual,
    useRoadInspector: (): UseRoadInspectorReturn => ({
      selection: null,
      loading: inspector.status.state === 'loading',
      unavailable: false,
      status: inspector.status,
      inspectAtPoint: () => {},
      inspectAtDistance: () => {},
      retry: () => {},
      retryOsm: () => {},
      focusPart: () => {},
      clear: () => inspector.clear(),
    }),
  };
});

import RouteBuilder2 from '../RouteBuilder2';
import { useRouteBuilderStore } from '../../stores/routeBuilderStore';
import { UserPreferencesProvider } from '../../contexts/UserPreferencesContext.jsx';

const LINE: Array<[number, number]> = Array.from({ length: 30 }, (_, i) => [-105.27 + i * 0.002, 40.015]);

function renderPage() {
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={['/ride/new']}>
        <UserPreferencesProvider>
          <RouteBuilder2 />
        </UserPreferencesProvider>
      </MemoryRouter>
    </MantineProvider>,
  );
}

describe('RouteBuilder2 desktop road card', () => {
  beforeEach(() => {
    window.innerWidth = 1440;
    window.innerHeight = 900;
    inspector.status = { state: 'idle' };
    inspector.clear = vi.fn();
    useRouteBuilderStore.setState({
      sport: 'cycling',
      routeProfile: 'road',
      waypoints: [
        { id: 'a', position: LINE[0], type: 'start', name: '' },
        { id: 'b', position: LINE[LINE.length - 1], type: 'end', name: '' },
      ],
      routeGeometry: { type: 'LineString', coordinates: LINE },
      routeStats: { distance_km: 5, elevation_gain_m: 40, elevation_loss_m: 40, duration_s: 900 },
    } as never);
  });

  it('shows the route details card when no road card is open', () => {
    renderPage();
    fireEvent.click(screen.getByTestId('rb2-desktop-stats'));
    expect(screen.getByTestId('rb2-stats-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-desktop-stats')).toHaveAttribute('aria-expanded', 'true');
  });

  it('gives the column to the road card, and the details toggle reads closed', () => {
    const view = renderPage();
    fireEvent.click(screen.getByTestId('rb2-desktop-stats'));
    expect(screen.getByTestId('rb2-stats-overlay')).toBeInTheDocument();

    inspector.status = { state: 'loading' };
    act(() => {
      view.rerender(
        <MantineProvider>
          <MemoryRouter initialEntries={['/ride/new']}>
            <UserPreferencesProvider>
              <RouteBuilder2 />
            </UserPreferencesProvider>
          </MemoryRouter>
        </MantineProvider>,
      );
    });
    const column = screen.getByTestId('rb2-desktop-cards-right');
    expect(column).toContainElement(screen.getByTestId('rb2-road-inspector-status'));
    expect(screen.queryByTestId('rb2-stats-overlay')).toBeNull();
    expect(screen.getByTestId('rb2-desktop-stats')).toHaveAttribute('aria-expanded', 'false');

    // Asking for the details closes the road card rather than toggling a
    // card the rider can't see.
    fireEvent.click(screen.getByTestId('rb2-desktop-stats'));
    expect(inspector.clear).toHaveBeenCalledTimes(1);
  });
});
