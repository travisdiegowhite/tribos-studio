import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-map-gl', () => ({
  Source: ({ children }: { children?: React.ReactNode }) => <div data-testid="stage-source">{children}</div>,
  Layer: ({ id }: { id: string }) => <div data-testid={`layer-${id}`} />,
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

import { StageLayer } from '../StageLayer';
import type { PlannedDay } from '../../../../hooks/route-builder/useStagePlan';

const day = (index: number, over: Partial<PlannedDay> = {}): PlannedDay => ({
  index, start_km: index * 100, end_km: (index + 1) * 100, distance_km: 100, gain_m: 0, loss_m: 0,
  seconds: null, place: null, options: [], resupply: [], lookupFailed: false, isLast: false, ...over,
});

describe('StageLayer', () => {
  it('numbers each day’s end, names its stop, and highlights the selected day', () => {
    render(
      <StageLayer
        days={[day(0, { place: { id: 'p', name: 'Pine Lodge', category: 'lodging', lat: 40, lon: -105, km: 100, offRoute_m: 0 } }), day(1, { isLast: true })]}
        breakCoords={[[-105, 40]]}
        selectedLine={[[-105, 40], [-104.9, 40]]}
      />,
    );
    expect(screen.getAllByTestId('rb2-stage-end-marker').map((m) => m.textContent)).toEqual(['1']);
    expect(screen.getByTestId('rb2-stage-place-marker')).toHaveTextContent('Pine Lodge');
    expect(screen.getByTestId('layer-rb2-stage-day-line')).toBeInTheDocument();
  });

  it('draws nothing for a one-day route', () => {
    const { container } = render(<StageLayer days={[day(0, { isLast: true })]} breakCoords={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
