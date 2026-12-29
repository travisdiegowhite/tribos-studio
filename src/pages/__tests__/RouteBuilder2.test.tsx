import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../contexts/AuthContext.jsx', () => ({
  useAuth: () => ({ user: null, isAuthenticated: false, loading: false, signOut: vi.fn() }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../../hooks/useGear.ts', () => ({
  useGear: () => ({ alerts: [], dismissAlert: vi.fn() }),
}));

vi.mock('../../hooks/useActivation.ts', () => ({
  useActivation: () => ({ isDismissed: false, isComplete: false, undismissGuide: vi.fn() }),
}));

vi.mock('../../hooks/useCoachCheckIn', () => ({
  useCoachCheckIn: () => ({
    persona: 'pragmatist',
    savePersona: vi.fn().mockResolvedValue(undefined),
  }),
}));

// Mapbox-gl tries to access browser APIs at import time. Stub the Map
// wrapper output so jsdom doesn't blow up. We still validate that the
// wrapper is rendered into the page via a data-testid.
vi.mock('../../features/route-builder-v2/components/Map', () => ({
  Map: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="rb2-map-stub">{children}</div>
  ),
}));

vi.mock('../../data/workoutLibrary', () => {
  const fake = {
    id: 'test_workout',
    name: 'Sweet Spot 3x12',
    category: 'sweet_spot',
    duration: 75,
    targetTSS: 80,
    structure: { warmup: null, main: [], cooldown: null },
  };
  return {
    WORKOUT_LIBRARY: { test_workout: fake },
    getWorkoutById: (id: string) => (id === 'test_workout' ? fake : null),
  };
});

import RouteBuilder2, { CLEARED_TOAST_MS } from '../RouteBuilder2';
import { useRouteBuilderStore } from '../../stores/routeBuilderStore';
import { UserPreferencesProvider } from '../../contexts/UserPreferencesContext.jsx';

function renderPage(initialPath = '/route-builder-2') {
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={[initialPath]}>
        <UserPreferencesProvider>
          <RouteBuilder2 />
        </UserPreferencesProvider>
      </MemoryRouter>
    </MantineProvider>,
  );
}

describe('RouteBuilder2 (P1.3)', () => {
  beforeEach(() => {
    // A wide desktop window: below 1200px the chat starts closed.
    window.innerWidth = 1440;
    window.innerHeight = 900;
    window.matchMedia =
      window.matchMedia ||
      ((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as unknown as typeof window.matchMedia;
  });

  it('renders the page root', () => {
    renderPage();
    expect(screen.getByTestId('rb2-page')).toBeInTheDocument();
  });

  it('renders the map wrapper', () => {
    renderPage();
    expect(screen.getByTestId('rb2-map-stub')).toBeInTheDocument();
  });

  it('renders the desktop control rail', () => {
    renderPage();
    expect(screen.getByTestId('rb2-control-rail')).toBeInTheDocument();
    // Layers lives behind the rail, not in a standing sidebar.
    expect(screen.getByTestId('rb2-rail-layers')).toBeInTheDocument();
  });

  it('exposes the in-builder Workout picker via the rail', () => {
    renderPage();
    // Workout is a tab under Plan.
    fireEvent.click(screen.getByTestId('rb2-rail-plan'));
    fireEvent.click(screen.getByTestId('rb2-rail-tab-workout'));
    expect(screen.getByTestId('rb2-rail-flyout')).toHaveAttribute('data-panel', 'workout');
  });

  it('the rail is six labelled groups', () => {
    renderPage();
    const rail = screen.getByTestId('rb2-control-rail');
    const buttons = Array.from(rail.querySelectorAll('nav > button'));
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Layers',
      'Plan',
      'Route',
      'Ride day',
      'Road prefs',
      'Routes',
    ]);
  });

  it('renders the generate bar collapsed by default', () => {
    renderPage();
    const toggle = screen.getByTestId('rb2-generate-bar-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders the chat dock open by default on desktop', () => {
    renderPage();
    expect(screen.getByTestId('rb2-chat-dock')).toBeInTheDocument();
  });

  it('starts the chat closed on a narrow window, and opens it with the generate form', () => {
    window.innerWidth = 1100;
    renderPage();
    expect(screen.getByTestId('rb2-chat-dock-rail')).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-chat-dock')).toBeNull();
    // The persona picker is in the chat's title bar, not over the map.
    expect(screen.queryByTestId('rb2-persona-dropdown')).toBeNull();
    fireEvent.click(screen.getByTestId('rb2-chat-dock-expand'));
    expect(screen.getByTestId('rb2-persona-dropdown')).toBeInTheDocument();
  });

  it('opens the chat when the generate form is opened from a workout on a narrow window', () => {
    window.innerWidth = 1100;
    renderPage('/route-builder-2?workoutId=test_workout');
    expect(screen.getByTestId('rb2-chat-dock')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-generate-bar-toggle')).toHaveAttribute('aria-expanded', 'true');
  });

  it('renders the empty state when there is no route', () => {
    renderPage();
    expect(screen.getByTestId('rb2-empty-state')).toBeInTheDocument();
  });

  describe('empty map, Start over and Undo (2026-12)', () => {
    const LINE: Array<[number, number]> = [
      [-105.27, 40.01],
      [-105.26, 40.02],
      [-105.25, 40.03],
    ];
    const seedRoute = () =>
      useRouteBuilderStore.setState({
        sport: 'cycling',
        routeProfile: 'road',
        routeName: 'Lefthand loop',
        waypoints: [
          { id: 'a', position: LINE[0], type: 'start', name: '' },
          { id: 'b', position: LINE[2], type: 'end', name: '' },
        ],
        routeGeometry: { type: 'LineString', coordinates: LINE },
        routeStats: { distance_km: 5, elevation_gain_m: 40, elevation_loss_m: 40, duration_s: 900 },
        routeCues: [{ km: 1, text: 'Left on Lefthand' }],
      } as never);

    afterEach(() => {
      act(() => useRouteBuilderStore.getState().clearRoute());
    });

    it('the hand note leaves at the first point, and the next-point hint takes over', () => {
      renderPage();
      expect(screen.getByTestId('rb2-empty-state')).toBeInTheDocument();
      expect(screen.queryByTestId('rb2-first-point-hint')).toBeNull();

      act(() => {
        useRouteBuilderStore.setState({
          waypoints: [{ id: 'a', position: LINE[0], type: 'start', name: '' }],
        } as never);
      });
      expect(screen.queryByTestId('rb2-empty-state')).toBeNull();
      expect(screen.getByTestId('rb2-first-point-hint')).toBeInTheDocument();

      act(() => {
        useRouteBuilderStore.setState({
          waypoints: [
            { id: 'a', position: LINE[0], type: 'start', name: '' },
            { id: 'b', position: LINE[2], type: 'end', name: '' },
          ],
        } as never);
      });
      expect(screen.queryByTestId('rb2-empty-state')).toBeNull();
      expect(screen.queryByTestId('rb2-first-point-hint')).toBeNull();
    });

    it('Start over clears the route, and Undo brings all of it back', () => {
      seedRoute();
      renderPage();
      expect(screen.queryByTestId('rb2-route-cleared-toast')).toBeNull();

      fireEvent.click(screen.getByTestId('rb2-start-over'));
      expect(useRouteBuilderStore.getState().routeGeometry).toBeNull();
      expect(useRouteBuilderStore.getState().waypoints).toHaveLength(0);
      expect(screen.getByTestId('rb2-route-cleared-toast')).toHaveTextContent('Route cleared');

      fireEvent.click(screen.getByTestId('rb2-route-cleared-undo'));
      const st = useRouteBuilderStore.getState();
      expect(st.routeGeometry?.coordinates).toEqual(LINE);
      expect(st.waypoints).toHaveLength(2);
      expect(st.routeName).toBe('Lefthand loop');
      // The history stack doesn't track cues; the toast's snapshot does.
      expect(st.routeCues).toEqual([{ km: 1, text: 'Left on Lefthand' }]);
      expect(screen.queryByTestId('rb2-route-cleared-toast')).toBeNull();
    });

    it('the Undo offer ends when the rider starts a new route', () => {
      seedRoute();
      renderPage();
      fireEvent.click(screen.getByTestId('rb2-start-over'));
      expect(screen.getByTestId('rb2-route-cleared-toast')).toBeInTheDocument();
      act(() => {
        useRouteBuilderStore.setState({
          waypoints: [{ id: 'n', position: LINE[1], type: 'start', name: '' }],
        } as never);
      });
      expect(screen.queryByTestId('rb2-route-cleared-toast')).toBeNull();
    });

    it('the Undo offer times out', () => {
      vi.useFakeTimers();
      try {
        seedRoute();
        renderPage();
        fireEvent.click(screen.getByTestId('rb2-start-over'));
        expect(screen.getByTestId('rb2-route-cleared-toast')).toBeInTheDocument();
        act(() => {
          vi.advanceTimersByTime(CLEARED_TOAST_MS + 10);
        });
        expect(screen.queryByTestId('rb2-route-cleared-toast')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('distance units are switched from the Layers panel', () => {
      renderPage();
      fireEvent.click(screen.getByTestId('rb2-rail-layers'));
      expect(screen.getByTestId('rb2-units-toggle')).toBeInTheDocument();
    });
  });

  it('sets the document title', () => {
    renderPage();
    expect(document.title).toBe('Route Builder 2.0 BETA — Tribos');
  });

  it('surfaces the workout overlay legend when arriving with ?workoutId', () => {
    renderPage('/route-builder-2?workoutId=test_workout');
    const legend = screen.getByTestId('rb2-workout-legend');
    expect(legend).toHaveTextContent('Sweet Spot 3x12');
  });

  it('does not surface the workout legend without a workoutId', () => {
    renderPage();
    expect(screen.queryByTestId('rb2-workout-legend')).toBeNull();
  });

  it('paints an arc-planned session that names no library workout', () => {
    // Arc-generated plan rows carry workout_type + duration and a null
    // workout_id, so the builder arrives with `goal`/`duration` only. It
    // shapes the overlay from the closest library workout rather than
    // dropping it.
    sessionStorage.clear();
    renderPage(
      '/route-builder-2?from=calendar&goal=sweet_spot&duration=75&workoutName=Sweet%20Spot%20Day',
    );
    const legend = screen.getByTestId('rb2-workout-legend');
    // The calendar's wording leads; the stand-in shape is named, not hidden.
    expect(legend).toHaveTextContent('Sweet Spot Day');
    expect(legend).toHaveTextContent('shaped as Sweet Spot 3x12');
  });

  it('does not invent a workout for a plan type with nothing to paint', () => {
    sessionStorage.clear();
    renderPage('/route-builder-2?from=calendar&goal=rest&duration=0&workoutName=Rest%20Day');
    expect(screen.queryByTestId('rb2-workout-legend')).toBeNull();
  });

  describe('calendar arrival (?from=calendar)', () => {
    const CALENDAR_PATH =
      '/route-builder-2?from=calendar&goal=endurance&duration=90&scheduledDate=2026-07-08&workoutName=Endurance%20Ride';

    beforeEach(() => {
      sessionStorage.clear();
    });

    it('shows the interactive arrival card, even without a library workoutId', () => {
      renderPage(CALENDAR_PATH);
      expect(screen.getByTestId('rb2-workout-arrival')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-workout-arrival-title')).toHaveTextContent(
        'Endurance Ride',
      );
      expect(screen.getByTestId('rb2-workout-arrival-new')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-workout-arrival-saved')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-workout-arrival-past')).toBeInTheDocument();
      // The card supersedes the generic empty state.
      expect(screen.queryByTestId('rb2-empty-state')).toBeNull();
    });

    it('does not show the arrival card on a plain visit', () => {
      renderPage();
      expect(screen.queryByTestId('rb2-workout-arrival')).toBeNull();
    });

    it('"build something new" opens the generate form seeded from the URL', () => {
      renderPage(CALENDAR_PATH);
      fireEvent.click(screen.getByTestId('rb2-workout-arrival-new'));
      expect(screen.queryByTestId('rb2-workout-arrival')).toBeNull();
      expect(screen.getByTestId('rb2-generate-bar-toggle')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      // duration=90 from the URL seeds the form (previously ignored without
      // a resolvable workoutId).
      expect(screen.getByDisplayValue('90')).toBeInTheDocument();
    });

    it('"use a saved route" opens the Discover panel', () => {
      renderPage(CALENDAR_PATH);
      fireEvent.click(screen.getByTestId('rb2-workout-arrival-saved'));
      expect(screen.queryByTestId('rb2-workout-arrival')).toBeNull();
      expect(screen.getByTestId('rb2-discover-panel')).toBeInTheDocument();
    });

    it('a choice minimizes the card to a pill that can reopen it', () => {
      renderPage(CALENDAR_PATH);
      fireEvent.click(screen.getByTestId('rb2-workout-arrival-saved'));
      // Not gone — minimized to a pill so the rider can change their mind.
      const pill = screen.getByTestId('rb2-workout-arrival-pill');
      expect(pill).toHaveTextContent('Endurance Ride');
      fireEvent.click(pill);
      expect(screen.getByTestId('rb2-workout-arrival')).toBeInTheDocument();
      expect(screen.queryByTestId('rb2-workout-arrival-pill')).toBeNull();
      // …and a different choice works the second time around.
      fireEvent.click(screen.getByTestId('rb2-workout-arrival-new'));
      expect(screen.getByTestId('rb2-generate-bar-toggle')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });

    it('persists the arrival session so it survives a remount', () => {
      const { unmount } = renderPage(CALENDAR_PATH);
      fireEvent.click(screen.getByTestId('rb2-workout-arrival-saved'));
      unmount();
      // Fresh mount with no calendar params — e.g. after navigating to
      // /ride/:id when a saved route was picked.
      renderPage('/route-builder-2');
      expect(screen.getByTestId('rb2-workout-arrival-pill')).toHaveTextContent(
        'Endurance Ride',
      );
    });

    it('dismissing the card ends the flow — no pill, storage cleared', () => {
      const { unmount } = renderPage(CALENDAR_PATH);
      fireEvent.click(screen.getByTestId('rb2-workout-arrival-dismiss'));
      expect(screen.queryByTestId('rb2-workout-arrival')).toBeNull();
      expect(screen.queryByTestId('rb2-workout-arrival-pill')).toBeNull();
      expect(screen.getByTestId('rb2-empty-state')).toBeInTheDocument();
      unmount();
      renderPage('/route-builder-2');
      expect(screen.queryByTestId('rb2-workout-arrival-pill')).toBeNull();
    });
  });

  describe('running (?sport=running, multisport phase 2)', () => {
    afterEach(() => {
      useRouteBuilderStore.getState().resetAll();
    });

    it('opens on Run and hides the bike-only rail panels', () => {
      renderPage('/route-builder-2?sport=running');
      expect(useRouteBuilderStore.getState().sport).toBe('running');
      expect(useRouteBuilderStore.getState().routeProfile).toBe('run');
      expect(screen.queryByTestId('rb2-rail-roadprefs')).toBeNull();
      // Ride day loses Fuel, leaving Weather on its own.
      expect(screen.queryByTestId('rb2-rail-rideday')).toBeNull();
      expect(screen.getByTestId('rb2-rail-weather')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-rail-layers')).toBeInTheDocument();
      // Plan keeps Search, Discover and Workout (Quick loop lives inside New route).
      fireEvent.click(screen.getByTestId('rb2-rail-plan'));
      expect(screen.getByTestId('rb2-rail-tab-workout')).toBeInTheDocument();
      expect(screen.queryByTestId('rb2-rail-tab-loop')).toBeNull();
    });

    it('a ride keeps bike-only panels and slimmed Road prefs', () => {
      renderPage('/route-builder-2');
      expect(useRouteBuilderStore.getState().sport).toBe('cycling');
      expect(screen.getByTestId('rb2-rail-roadprefs')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-rail-rideday')).toBeInTheDocument();
      // Road prefs shows compact Comfort + Avoid + Settings link without the heavy Settings card.
      fireEvent.click(screen.getByTestId('rb2-rail-roadprefs'));
      expect(screen.getByTestId('rb2-road-prefs')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-avoid-toggles')).toBeInTheDocument();
      expect(screen.getByTestId('rb2-road-prefs-settings-link')).toBeInTheDocument();
    });
  });
});

