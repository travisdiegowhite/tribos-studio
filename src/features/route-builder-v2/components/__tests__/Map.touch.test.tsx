/**
 * Map.tsx line gestures: holding the route line on a touch screen picks it up
 * for reshaping; a swipe still pans and a tap is left to the click. Also the
 * click suppression after drags, which is time-boxed so it can't eat the
 * rider's next real click.
 */
import { act, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured: { props: Record<string, any> | null } = { props: null };

vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('react-map-gl', () => ({
  default: (props: Record<string, any>) => {
    captured.props = props;
    return <div>{props.children}</div>;
  },
  Marker: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Source: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Layer: () => null,
}));
vi.mock('../../../../components/RouteBuilder', () => ({
  MAPBOX_TOKEN: 'pk.test',
  BASEMAP_STYLES: [{ id: 'light', style: 'mapbox://styles/mapbox/light-v11' }],
  WAYPOINT_COLORS: { start: '#000', end: '#000', waypoint: '#000' },
}));
vi.mock('../MapControls', () => ({ MapControls: () => null }));

import { Map, LINE_HOLD_MS, TRAILING_CLICK_MS } from '../Map';

const ROUTE = {
  type: 'LineString' as const,
  coordinates: [
    [-105, 40],
    [-105, 40.02],
  ] as [number, number][],
};
const WAYPOINTS = [
  { id: 'a', position: [-105, 40] as [number, number] },
  { id: 'b', position: [-105, 40.02] as [number, number] },
];

function setup(extra: Record<string, unknown> = {}) {
  const map = {
    viewport: { longitude: -105, latitude: 40, zoom: 14 },
    handleMapClick: vi.fn(),
    handleAddWaypointAtClick: vi.fn(),
    handleWaypointDrag: vi.fn(),
    handleRemoveWaypoint: vi.fn(),
    setViewport: vi.fn(),
  } as any;
  const onInspectLine = vi.fn();
  render(
    <MantineProvider>
      <Map map={map} routeGeometry={ROUTE} waypoints={WAYPOINTS} onInspectLine={onInspectLine} {...extra} />
    </MantineProvider>,
  );
  return { map, onInspectLine };
}

const canvas = () => {
  const el = document.createElement('canvas');
  el.className = 'mapboxgl-canvas';
  return el;
};
const onLine = [{ layer: { id: 'rb2-route-hit' } }];

/** A one-finger touch event at screen (x, y) / map (lng, lat). */
function touchEvt(x: number, y: number, lat: number, opts: { fingers?: number; target?: Element; features?: unknown[] } = {}) {
  const fingers = opts.fingers ?? 1;
  return {
    point: { x, y },
    points: Array.from({ length: fingers }, () => ({ x, y })),
    lngLat: { lng: -105, lat },
    features: opts.features ?? onLine,
    originalEvent: { target: opts.target ?? canvas(), cancelable: true, preventDefault: vi.fn() },
  };
}
function mouseEvt(x: number, y: number, lat: number, opts: { target?: Element; features?: unknown[] } = {}) {
  return {
    point: { x, y },
    lngLat: { lng: -105, lat },
    features: opts.features ?? onLine,
    originalEvent: { target: opts.target ?? canvas() },
    preventDefault: vi.fn(),
  };
}

const call = (name: string, evt?: unknown) => act(() => captured.props![name](evt));
const ghost = () => screen.queryByTestId('rb2-line-drag-ghost');

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Map — touch: hold the line, then drag', () => {
  it('holding still picks the line up, and dropping it inserts a shaping point', () => {
    const { map } = setup();
    call('onTouchStart', touchEvt(100, 300, 40.01));
    expect(ghost()).toBeNull();
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS));
    expect(ghost()).toHaveAttribute('data-touch', 'true');

    const move = touchEvt(160, 280, 40.012);
    call('onTouchMove', move);
    // The page mustn't scroll or zoom under the drag.
    expect(move.originalEvent.preventDefault).toHaveBeenCalled();
    call('onTouchEnd');

    expect(map.handleAddWaypointAtClick).toHaveBeenCalledWith([-105, 40.012], 1);
    expect(ghost()).toBeNull();
  });

  it('moving before the hold elapses is a pan: nothing is picked up', () => {
    const { map } = setup();
    call('onTouchStart', touchEvt(100, 300, 40.01));
    call('onTouchMove', touchEvt(130, 300, 40.01));
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS * 2));
    expect(ghost()).toBeNull();
    call('onTouchEnd');
    expect(map.handleAddWaypointAtClick).not.toHaveBeenCalled();
  });

  it('a quick tap is left to the click, which inspects the road', () => {
    const { map } = setup();
    call('onTouchStart', touchEvt(100, 300, 40.01));
    act(() => vi.advanceTimersByTime(100));
    call('onTouchEnd');
    expect(map.handleAddWaypointAtClick).not.toHaveBeenCalled();
    expect(ghost()).toBeNull();
  });

  it('picked up and put back in place changes nothing, and its click is swallowed', () => {
    const { map } = setup();
    call('onTouchStart', touchEvt(100, 300, 40.01));
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS));
    call('onTouchMove', touchEvt(103, 301, 40.01));
    call('onTouchEnd');
    expect(map.handleAddWaypointAtClick).not.toHaveBeenCalled();
    // The browser may follow the hold with emulated mouse events and a click.
    call('onMouseDown', mouseEvt(103, 301, 40.01));
    call('onMouseUp', mouseEvt(103, 301, 40.01));
    call('onClick', mouseEvt(103, 301, 40.01, { features: [] }));
    expect(map.handleMapClick).not.toHaveBeenCalled();
    expect(map.handleAddWaypointAtClick).not.toHaveBeenCalled();
  });

  it('a second finger cancels a pick-up (it is a pinch)', () => {
    const { map } = setup();
    call('onTouchStart', touchEvt(100, 300, 40.01));
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS));
    expect(ghost()).not.toBeNull();
    call('onTouchStart', touchEvt(100, 300, 40.01, { fingers: 2 }));
    expect(ghost()).toBeNull();
    call('onTouchEnd');
    expect(map.handleAddWaypointAtClick).not.toHaveBeenCalled();
  });

  it('a touch that starts on a waypoint marker is left to the marker', () => {
    setup();
    call('onTouchStart', touchEvt(100, 300, 40.01, { target: document.createElement('div') }));
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS));
    expect(ghost()).toBeNull();
  });

  it('a touch off the line never picks anything up', () => {
    setup();
    call('onTouchStart', touchEvt(100, 300, 40.01, { features: [] }));
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS));
    expect(ghost()).toBeNull();
  });

  it('clip mode turns line pick-up off', () => {
    setup({ clipMode: true, onClipClick: vi.fn() });
    call('onTouchStart', touchEvt(100, 300, 40.01));
    act(() => vi.advanceTimersByTime(LINE_HOLD_MS));
    expect(ghost()).toBeNull();
  });
});

describe('Map — mouse line drag and the click after it', () => {
  it('a reshape swallows only its own click, not the rider\'s next one', () => {
    const { map } = setup();
    call('onMouseDown', mouseEvt(100, 300, 40.01));
    call('onMouseUp', mouseEvt(160, 300, 40.012));
    expect(map.handleAddWaypointAtClick).toHaveBeenCalledTimes(1);
    // Mapbox fires no click after a press that moved, so nothing arrives now.
    act(() => vi.advanceTimersByTime(TRAILING_CLICK_MS + 1000));
    call('onClick', mouseEvt(50, 500, 40.03, { features: [] }));
    expect(map.handleMapClick).toHaveBeenCalledWith([-105, 40.03]);
  });

  it('a click straight after the drag still belongs to it', () => {
    const { map } = setup();
    call('onMouseDown', mouseEvt(100, 300, 40.01));
    call('onMouseUp', mouseEvt(160, 300, 40.012));
    call('onClick', mouseEvt(160, 300, 40.012));
    expect(map.handleMapClick).not.toHaveBeenCalled();
  });

  it('a press that starts on a waypoint marker does not drag the line', () => {
    const { map, onInspectLine } = setup();
    call('onMouseDown', mouseEvt(100, 300, 40.01, { target: document.createElement('div') }));
    expect(ghost()).toBeNull();
    call('onMouseUp', mouseEvt(160, 300, 40.012));
    expect(map.handleAddWaypointAtClick).not.toHaveBeenCalled();
    expect(onInspectLine).not.toHaveBeenCalled();
  });

  it('a click on the line (no movement) inspects the road', () => {
    const { onInspectLine } = setup();
    call('onMouseDown', mouseEvt(100, 300, 40.01));
    call('onMouseUp', mouseEvt(101, 300, 40.01));
    expect(onInspectLine).toHaveBeenCalledWith([-105, 40.01]);
  });
});
