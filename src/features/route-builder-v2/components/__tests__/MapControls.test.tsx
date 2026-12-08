import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RefObject } from 'react';
import type { MapRef } from 'react-map-gl';
import { MapControls } from '../MapControls';
import type { Coordinate } from '../../../../types/geo';

const easeTo = vi.fn();
const fitBounds = vi.fn();
const getZoom = vi.fn(() => 12);
const getContainer = vi.fn(() => document.createElement('div'));

function fakeRef(): RefObject<MapRef | null> {
  return {
    current: { getMap: () => ({ easeTo, fitBounds, getZoom, getContainer }) } as unknown as MapRef,
  };
}

const ROUTE = {
  coordinates: [
    [-105.0, 40.0],
    [-105.1, 40.1],
  ] as Coordinate[],
};

function renderControls(props: Partial<React.ComponentProps<typeof MapControls>> = {}) {
  const onGeolocate = props.onGeolocate ?? vi.fn();
  const onBasemapChange = props.onBasemapChange ?? vi.fn();
  const result = render(
    <MantineProvider>
      <MapControls
        mapRef={fakeRef()}
        bearing={0}
        pitch={0}
        latitude={40}
        zoom={12}
        routeGeometry={null}
        userLocation={null}
        onGeolocate={onGeolocate}
        basemapId="dark"
        onBasemapChange={onBasemapChange}
        {...props}
      />
    </MantineProvider>,
  );
  return { onGeolocate, onBasemapChange, unmount: result.unmount };
}

beforeEach(() => {
  easeTo.mockClear();
  fitBounds.mockClear();
  getZoom.mockClear();
});

describe('MapControls', () => {
  it('zoom in / out call easeTo relative to current zoom', () => {
    renderControls();
    fireEvent.click(screen.getByTestId('rb2-zoom-in'));
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 13 }));
    fireEvent.click(screen.getByTestId('rb2-zoom-out'));
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: 11 }));
  });

  it('compass resets bearing and pitch to north/flat', () => {
    renderControls({ bearing: 45, pitch: 30 });
    fireEvent.click(screen.getByTestId('rb2-compass'));
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ bearing: 0, pitch: 0 }));
  });

  it('fit-route shows only with a route, and fits it past the overlays', () => {
    const { unmount } = renderControls({ routeGeometry: null });
    expect(screen.queryByTestId('rb2-fit-route')).not.toBeInTheDocument();
    unmount();

    fitBounds.mockClear();
    renderControls({ routeGeometry: ROUTE });
    fireEvent.click(screen.getByTestId('rb2-fit-route'));
    expect(fitBounds).toHaveBeenCalledTimes(1);
    const [bounds, opts] = fitBounds.mock.calls[0];
    expect(bounds).toEqual([
      [-105.1, 40.0],
      [-105.0, 40.1],
    ]);
    // Per-side padding from mapFitPadding, not one number for every edge.
    expect(opts.padding).toEqual(expect.objectContaining({ top: expect.any(Number), right: expect.any(Number) }));
  });

  it('shows the compass only once the map is rotated or tilted', () => {
    const { unmount } = renderControls();
    expect(screen.queryByTestId('rb2-compass')).not.toBeInTheDocument();
    unmount();
    renderControls({ pitch: 40 });
    expect(screen.getByTestId('rb2-compass')).toBeInTheDocument();
  });

  it('marks the buttons as covering the map\'s right edge on desktop, not on a phone', () => {
    const { unmount } = renderControls();
    expect(screen.getByTestId('rb2-map-control-buttons')).toHaveAttribute('data-map-inset', 'right');
    unmount();
    renderControls({ isMobile: true });
    expect(screen.getByTestId('rb2-map-control-buttons')).not.toHaveAttribute('data-map-inset');
  });

  it('geolocate calls onGeolocate when no location, eases to it when known', () => {
    const { onGeolocate, unmount } = renderControls({ userLocation: null });
    fireEvent.click(screen.getByTestId('rb2-geolocate'));
    expect(onGeolocate).toHaveBeenCalledTimes(1);
    unmount();

    easeTo.mockClear();
    renderControls({ userLocation: [-105, 40] });
    fireEvent.click(screen.getByTestId('rb2-geolocate'));
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-105, 40] }));
  });

  it('selecting a basemap reports the choice', async () => {
    const { onBasemapChange } = renderControls();
    fireEvent.click(screen.getByTestId('rb2-basemap-menu'));
    fireEvent.click(await screen.findByTestId('rb2-basemap-satellite'));
    expect(onBasemapChange).toHaveBeenCalledWith('satellite');
  });

  it('scale bar label flips between metric and imperial', () => {
    const { unmount } = render(
      <MantineProvider>
        <MapControls
          mapRef={fakeRef()}
          bearing={0}
          pitch={0}
          latitude={40}
          zoom={12}
          routeGeometry={null}
          userLocation={null}
          onGeolocate={vi.fn()}
          basemapId="dark"
          onBasemapChange={vi.fn()}
          isImperial={false}
        />
      </MantineProvider>,
    );
    expect(screen.getByTestId('rb2-scale-bar').textContent).toMatch(/\b(m|km)\b/);
    unmount();

    render(
      <MantineProvider>
        <MapControls
          mapRef={fakeRef()}
          bearing={0}
          pitch={0}
          latitude={40}
          zoom={12}
          routeGeometry={null}
          userLocation={null}
          onGeolocate={vi.fn()}
          basemapId="dark"
          onBasemapChange={vi.fn()}
          isImperial
        />
      </MantineProvider>,
    );
    expect(screen.getByTestId('rb2-scale-bar').textContent).toMatch(/\b(ft|mi)\b/);
  });
});

describe('MapControls pointer area', () => {
  it('only the buttons take presses; the box around them (as wide as the scale bar) is map', () => {
    renderControls();
    expect(screen.getByTestId('rb2-map-controls')).toHaveStyle({ pointerEvents: 'none' });
    expect(screen.getByTestId('rb2-map-control-buttons')).toHaveStyle({ pointerEvents: 'auto' });
  });
});

describe('MapControls on a phone', () => {
  it('drops zoom buttons (pinch does it) and keeps geolocate and basemap', () => {
    renderControls({ isMobile: true });
    expect(screen.queryByTestId('rb2-zoom-in')).not.toBeInTheDocument();
    expect(screen.queryByTestId('rb2-zoom-out')).not.toBeInTheDocument();
    expect(screen.getByTestId('rb2-geolocate')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-basemap-menu')).toBeInTheDocument();
  });

  it('shows the compass only once the map is rotated or tilted', () => {
    const { unmount } = renderControls({ isMobile: true });
    expect(screen.queryByTestId('rb2-compass')).not.toBeInTheDocument();
    unmount();
    renderControls({ isMobile: true, bearing: 30 });
    expect(screen.getByTestId('rb2-compass')).toBeInTheDocument();
  });

  it('shows fit-route only with a route', () => {
    const { unmount } = renderControls({ isMobile: true });
    expect(screen.queryByTestId('rb2-fit-route')).not.toBeInTheDocument();
    unmount();
    renderControls({ isMobile: true, routeGeometry: ROUTE });
    expect(screen.getByTestId('rb2-fit-route')).toBeInTheDocument();
  });
});

describe('MapControls on a short desktop map', () => {
  function renderInMap(height: number) {
    const parent = document.createElement('div');
    Object.defineProperty(parent, 'clientHeight', { value: height });
    document.body.appendChild(parent);
    return render(
      <MantineProvider>
        <MapControls
          mapRef={fakeRef()}
          bearing={0}
          pitch={0}
          latitude={40}
          zoom={12}
          routeGeometry={ROUTE}
          userLocation={null}
          onGeolocate={vi.fn()}
          basemapId="dark"
          onBasemapChange={vi.fn()}
        />
      </MantineProvider>,
      { container: parent },
    );
  }

  it('keeps everything on a tall map', () => {
    renderInMap(600);
    expect(screen.getByTestId('rb2-zoom-in')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-scale-bar')).toBeInTheDocument();
  });

  it('drops zoom (the wheel does it) so the stack stays inside the map', () => {
    renderInMap(280);
    expect(screen.queryByTestId('rb2-zoom-in')).not.toBeInTheDocument();
    expect(screen.getByTestId('rb2-fit-route')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-scale-bar')).toBeInTheDocument();
  });

  it('drops the scale bar too on a very short map', () => {
    renderInMap(200);
    expect(screen.queryByTestId('rb2-scale-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('rb2-basemap-menu')).toBeInTheDocument();
  });
});
