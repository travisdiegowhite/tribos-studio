import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { GenerateBar } from '../GenerateBar';
import type { UseAIGenerationReturn } from '../../../../hooks/route-builder';
import type { Coordinate } from '../../../../types/geo';

vi.mock('../../../../utils/geocoding.js', () => ({
  geocodeWaypoint: vi.fn(),
}));

import { geocodeWaypoint } from '../../../../utils/geocoding.js';

const mockedGeocode = geocodeWaypoint as unknown as ReturnType<typeof vi.fn>;

function makeGen(overrides: Partial<UseAIGenerationReturn> = {}): UseAIGenerationReturn {
  return {
    isGenerating: false,
    lastError: null,
    guestCapHit: false,
    suggestions: [],
    generate: vi.fn().mockResolvedValue(undefined),
    selectSuggestion: vi.fn(),
    clearSuggestions: vi.fn(),
    limitMiss: null,
    showClosest: vi.fn(),
    tryComfortLoop: vi.fn(),
    comfortLoopStatus: 'idle',
    reportLimitMiss: vi.fn(),
    dismissLimitMiss: vi.fn(),
    ...overrides,
  };
}

function Harness({
  generation,
  defaultStart = [-105.27, 40.01] as Coordinate,
  initialExpanded = false,
  isImperial = false,
}: {
  generation: UseAIGenerationReturn;
  defaultStart?: Coordinate | null;
  initialExpanded?: boolean;
  isImperial?: boolean;
}) {
  const [expanded, setExpanded] = useState(initialExpanded);
  return (
    <MantineProvider>
      <GenerateBar
        generation={generation}
        defaultStart={defaultStart}
        expanded={expanded}
        onExpandedChange={setExpanded}
        isImperial={isImperial}
      />
    </MantineProvider>
  );
}

beforeEach(() => {
  mockedGeocode.mockReset();
});

describe('GenerateBar', () => {
  it('is collapsed by default, hiding the form controls', () => {
    render(<Harness generation={makeGen()} />);
    expect(screen.getByTestId('rb2-generate-bar-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByTestId('rb2-generate-bar-submit')).toBeNull();
  });

  it('expands on toggle click', () => {
    render(<Harness generation={makeGen()} />);
    fireEvent.click(screen.getByTestId('rb2-generate-bar-toggle'));
    expect(screen.getByTestId('rb2-generate-bar-submit')).toBeInTheDocument();
  });

  it('generates with defaultStart when no address is typed', async () => {
    const generation = makeGen();
    render(<Harness generation={generation} initialExpanded />);
    fireEvent.click(screen.getByTestId('rb2-generate-bar-submit'));
    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    const [arg] = (generation.generate as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(arg.start_coord).toEqual([-105.27, 40.01]);
  });

  it('surfaces a generation error', () => {
    render(<Harness generation={makeGen({ lastError: 'Boom' })} initialExpanded />);
    expect(screen.getByTestId('rb2-generate-bar-error')).toHaveTextContent('Boom');
  });

  it('labels inputs in miles and stores a typed value as canonical km', async () => {
    const generation = makeGen();
    render(<Harness generation={generation} initialExpanded isImperial />);
    expect(screen.getByText(/Distance \(mi\)/)).toBeInTheDocument();
    expect(screen.getByText('Elevation (ft)')).toBeInTheDocument();

    // Distance is only editable when it's the binding target.
    fireEvent.click(screen.getByText('Distance', { selector: 'label *' }));
    fireEvent.change(screen.getByTestId('rb2-distance-input'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('rb2-generate-bar-submit'));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    const [arg] = (generation.generate as ReturnType<typeof vi.fn>).mock.calls[0];
    // 30 mi → ~48.3 km stored canonically.
    expect(arg.distance_km).toBeCloseTo(48.28, 1);
  });

  it('sends only the binding target, so the two numbers cannot fight', async () => {
    const generation = makeGen();
    render(<Harness generation={generation} initialExpanded />);

    // Default is time: distance goes as undefined even though the field
    // shows a derived estimate.
    fireEvent.click(screen.getByTestId('rb2-generate-bar-submit'));
    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(1));
    const [timeArg] = (generation.generate as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(timeArg.target_mode).toBe('time');
    expect(timeArg.duration_minutes).toBe(60);
    expect(timeArg.distance_km).toBeUndefined();

    // Switching to distance flips which one binds.
    fireEvent.click(screen.getByText('Distance', { selector: 'label *' }));
    fireEvent.change(screen.getByTestId('rb2-distance-input'), { target: { value: '40' } });
    fireEvent.click(screen.getByTestId('rb2-generate-bar-submit'));

    await waitFor(() => expect(generation.generate).toHaveBeenCalledTimes(2));
    const [distArg] = (generation.generate as ReturnType<typeof vi.fn>).mock.calls[1];
    expect(distArg.target_mode).toBe('distance');
    expect(distArg.distance_km).toBe(40);
    // Duration still travels, as the derived estimate rather than a target.
    expect(distArg.duration_minutes).toBeGreaterThan(0);
  });

  it('switches between AI Route and Quick loop when quickLoop is provided', () => {
    const generation = makeGen();
    render(
      <MantineProvider>
        <GenerateBar
          generation={generation}
          defaultStart={[-105.27, 40.01]}
          expanded
          onExpandedChange={() => {}}
          quickLoop={<div data-testid="embedded-quick-loop">Quick loop body</div>}
        />
      </MantineProvider>,
    );
    expect(screen.getByTestId('rb2-generate-mode')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-generate-bar-submit')).toBeInTheDocument();
    expect(screen.queryByTestId('embedded-quick-loop')).toBeNull();

    fireEvent.click(screen.getByText('Quick loop', { selector: 'label *' }));
    expect(screen.getByTestId('embedded-quick-loop')).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-generate-bar-submit')).toBeNull();
  });
});
