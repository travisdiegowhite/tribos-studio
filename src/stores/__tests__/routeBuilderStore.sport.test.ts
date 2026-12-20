import { beforeEach, describe, expect, it } from 'vitest';
import { RUN_SESSION_KEY, useRouteBuilderStore } from '../routeBuilderStore';

const LINE = { type: 'LineString', coordinates: [[-105.27, 40.01], [-105.28, 40.02]] };

describe('routeBuilderStore sport (multisport phase 2)', () => {
  beforeEach(() => {
    useRouteBuilderStore.getState().resetAll();
  });

  it('starts as a ride on the road profile', () => {
    const s = useRouteBuilderStore.getState();
    expect(s.sport).toBe('cycling');
    expect(s.routeProfile).toBe('road');
  });

  it('switching to Run moves to the run profile and clears the route', () => {
    useRouteBuilderStore.setState({ routeGeometry: LINE, routeName: 'Lunch loop' });
    useRouteBuilderStore.getState().setSport('running');
    const s = useRouteBuilderStore.getState();
    expect(s.sport).toBe('running');
    expect(s.routeProfile).toBe('run');
    expect(s.routeGeometry).toBeNull();
    expect(s.routeName).toBe('Untitled Route');
  });

  it('re-selecting the current sport keeps the route', () => {
    useRouteBuilderStore.getState().setSport('running');
    useRouteBuilderStore.setState({ routeGeometry: LINE, routeProfile: 'trail_run' });
    useRouteBuilderStore.getState().setSport('running');
    const s = useRouteBuilderStore.getState();
    expect(s.routeGeometry).toEqual(LINE);
    expect(s.routeProfile).toBe('trail_run');
  });

  it('setRouteProfile keeps sport consistent without clearing the route', () => {
    useRouteBuilderStore.setState({ routeGeometry: LINE });
    useRouteBuilderStore.getState().setRouteProfile('trail_run');
    expect(useRouteBuilderStore.getState().sport).toBe('running');
    useRouteBuilderStore.getState().setRouteProfile('gravel');
    expect(useRouteBuilderStore.getState().sport).toBe('cycling');
    expect(useRouteBuilderStore.getState().routeGeometry).toEqual(LINE);
  });

  it('persists the sport', () => {
    useRouteBuilderStore.getState().setSport('running');
    const persisted = JSON.parse(localStorage.getItem('tribos-route-builder') ?? '{}');
    expect(persisted.state.sport).toBe('running');
    expect(persisted.state.routeProfile).toBe('run');
  });

  describe('routes default to cycling', () => {
    // What an earlier visit left in localStorage: a run route mid-build.
    function persistRunRoute() {
      localStorage.setItem(
        'tribos-route-builder',
        JSON.stringify({
          state: { sport: 'running', routeProfile: 'run', routeGeometry: LINE, routeName: 'Lunch run' },
          version: 0,
        }),
      );
    }

    it('marks run mode for this tab only while Run is picked', () => {
      useRouteBuilderStore.getState().setSport('running');
      expect(sessionStorage.getItem(RUN_SESSION_KEY)).toBe('1');
      useRouteBuilderStore.getState().setSport('cycling');
      expect(sessionStorage.getItem(RUN_SESSION_KEY)).toBeNull();
      useRouteBuilderStore.getState().setRouteProfile('trail_run');
      expect(sessionStorage.getItem(RUN_SESSION_KEY)).toBe('1');
    });

    it('a new visit opens as a ride, not the run left from last time', async () => {
      persistRunRoute();
      sessionStorage.removeItem(RUN_SESSION_KEY);
      await useRouteBuilderStore.persist.rehydrate();
      const s = useRouteBuilderStore.getState();
      expect(s.sport).toBe('cycling');
      expect(s.routeProfile).toBe('road');
      // A route is built for one sport, so the unsaved run goes with it.
      expect(s.routeGeometry).toBeNull();
      expect(s.routeName).toBe('Untitled Route');
    });

    it('a reload in the tab that picked Run stays a run', async () => {
      persistRunRoute();
      sessionStorage.setItem(RUN_SESSION_KEY, '1');
      await useRouteBuilderStore.persist.rehydrate();
      const s = useRouteBuilderStore.getState();
      expect(s.sport).toBe('running');
      expect(s.routeProfile).toBe('run');
      expect(s.routeGeometry).toEqual(LINE);
    });
  });
});
