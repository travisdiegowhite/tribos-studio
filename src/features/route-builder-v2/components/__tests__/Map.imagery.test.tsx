/**
 * Map.tsx click routing for street imagery: a click on a Mapillary image dot
 * opens the photo; any other click still adds a waypoint.
 */
import { render } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';

const captured: { props: Record<string, any> | null } = { props: null };

vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('react-map-gl', () => ({
  default: (props: Record<string, any>) => {
    captured.props = props;
    return <div>{props.children}</div>;
  },
  Marker: () => null,
  Source: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Layer: () => null,
}));
vi.mock('../../../../components/RouteBuilder', () => ({
  MAPBOX_TOKEN: 'pk.test',
  BASEMAP_STYLES: [{ id: 'light', style: 'mapbox://styles/mapbox/light-v11' }],
  WAYPOINT_COLORS: { start: '#000', end: '#000', waypoint: '#000' },
}));
vi.mock('../MapControls', () => ({ MapControls: () => null }));

import { Map } from '../Map';

function setup(withImagery: boolean) {
  const handleMapClick = vi.fn();
  const onImageryClick = vi.fn();
  const map = {
    viewport: { longitude: -105, latitude: 40, zoom: 14 },
    handleMapClick,
    handleAddWaypointAtClick: vi.fn(),
    setViewport: vi.fn(),
  } as any;
  render(
    <MantineProvider>
      <Map
        map={map}
        routeGeometry={null}
        waypoints={[]}
        imageryLayerId={withImagery ? 'rb2-mly-image' : null}
        onImageryClick={onImageryClick}
      />
    </MantineProvider>,
  );
  return { handleMapClick, onImageryClick };
}

const at = { lngLat: { lng: -105.1, lat: 40.1 } };

describe('Map — street imagery clicks', () => {
  it('makes the image layer clickable only when imagery is on', () => {
    setup(false);
    expect(captured.props?.interactiveLayerIds).toBeUndefined();
    setup(true);
    expect(captured.props?.interactiveLayerIds).toEqual(['rb2-mly-image']);
  });

  it('opens the photo for a click on an image dot', () => {
    const { handleMapClick, onImageryClick } = setup(true);
    captured.props!.onClick({
      ...at,
      features: [
        { layer: { id: 'rb2-mly-image' }, properties: { id: 99 }, geometry: { type: 'Point', coordinates: [-105.11, 40.11] } },
      ],
    });
    expect(onImageryClick).toHaveBeenCalledWith('99', [-105.11, 40.11]);
    expect(handleMapClick).not.toHaveBeenCalled();
  });

  it('still adds a waypoint for a click elsewhere', () => {
    const { handleMapClick, onImageryClick } = setup(true);
    captured.props!.onClick({ ...at, features: [] });
    expect(handleMapClick).toHaveBeenCalledWith([-105.1, 40.1]);
    expect(onImageryClick).not.toHaveBeenCalled();
  });
});

describe('Map — click on the route line inspects, drag reshapes', () => {
  function setupLine(withInspect: boolean) {
    const handleAddWaypointAtClick = vi.fn();
    const onInspectLine = vi.fn();
    const map = {
      viewport: { longitude: -105, latitude: 40, zoom: 14 },
      handleMapClick: vi.fn(),
      handleAddWaypointAtClick,
      setViewport: vi.fn(),
    } as any;
    render(
      <MantineProvider>
        <Map
          map={map}
          routeGeometry={{ type: 'LineString', coordinates: [[-105, 40], [-105.01, 40], [-105.02, 40]] }}
          waypoints={[
            { id: 'a', position: [-105, 40] },
            { id: 'b', position: [-105.02, 40] },
          ]}
          onInspectLine={withInspect ? onInspectLine : undefined}
        />
      </MantineProvider>,
    );
    return { handleAddWaypointAtClick, onInspectLine };
  }
  const onLine = (x: number) => ({
    lngLat: { lng: -105.01, lat: 40 },
    point: { x, y: 50 },
    features: [{ layer: { id: 'rb2-route-hit' } }],
    preventDefault: () => {},
  });

  it('a click (no movement) opens the inspector', () => {
    const { handleAddWaypointAtClick, onInspectLine } = setupLine(true);
    captured.props!.onMouseDown(onLine(100));
    captured.props!.onMouseUp(onLine(101));
    expect(onInspectLine).toHaveBeenCalledWith([-105.01, 40]);
    expect(handleAddWaypointAtClick).not.toHaveBeenCalled();
  });

  it('a small wobble (trackpad) still inspects rather than adding a point', () => {
    const { handleAddWaypointAtClick, onInspectLine } = setupLine(true);
    captured.props!.onMouseDown(onLine(100));
    captured.props!.onMouseUp(onLine(106));
    expect(onInspectLine).toHaveBeenCalledTimes(1);
    expect(handleAddWaypointAtClick).not.toHaveBeenCalled();
  });

  it('a drag still inserts a shaping point', () => {
    const { handleAddWaypointAtClick, onInspectLine } = setupLine(true);
    captured.props!.onMouseDown(onLine(100));
    captured.props!.onMouseUp(onLine(140));
    expect(handleAddWaypointAtClick).toHaveBeenCalledTimes(1);
    expect(onInspectLine).not.toHaveBeenCalled();
  });

  it('without an inspector a click inserts as before', () => {
    const { handleAddWaypointAtClick } = setupLine(false);
    captured.props!.onMouseDown(onLine(100));
    captured.props!.onMouseUp(onLine(100));
    expect(handleAddWaypointAtClick).toHaveBeenCalledTimes(1);
  });
});
