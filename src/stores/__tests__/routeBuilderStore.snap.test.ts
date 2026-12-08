import { beforeEach, describe, expect, it } from 'vitest';
import { useRouteBuilderStore } from '../routeBuilderStore';

const LINE = { type: 'LineString', coordinates: [[-105.27, 40.01], [-105.28, 40.02]] };

// Freehand is persisted, so a rider who switched it on once used to start every
// later route as straight lines without knowing why. A fresh route snaps again.
describe('routeBuilderStore freehand (snapToRoads)', () => {
  beforeEach(() => {
    useRouteBuilderStore.getState().resetAll();
  });

  it('stays freehand while the route is being drawn', () => {
    useRouteBuilderStore.getState().setSnapToRoads(false);
    useRouteBuilderStore.setState({ routeGeometry: LINE });
    useRouteBuilderStore.getState().setRouteProfile('gravel');
    expect(useRouteBuilderStore.getState().snapToRoads).toBe(false);
  });

  it('Clear goes back to snapping to roads', () => {
    useRouteBuilderStore.getState().setSnapToRoads(false);
    useRouteBuilderStore.setState({ routeGeometry: LINE });
    useRouteBuilderStore.getState().clearRoute();
    expect(useRouteBuilderStore.getState().snapToRoads).toBe(true);
  });

  it('switching sport (a fresh route) goes back to snapping to roads', () => {
    useRouteBuilderStore.getState().setSnapToRoads(false);
    useRouteBuilderStore.getState().setSport('running');
    expect(useRouteBuilderStore.getState().snapToRoads).toBe(true);
  });
});
