import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import { INSPECT_STATUS_COPY, RoadInspectorStatus } from '../RoadInspectorStatus';
import type { InspectStatus } from '../../../../hooks/route-builder/useRoadInspector';

function renderStatus(status: InspectStatus) {
  const onRetry = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <MantineProvider>
      <RoadInspectorStatus status={status} onRetry={onRetry} onClose={onClose} />
    </MantineProvider>,
  );
  return { onRetry, onClose, ...view };
}

describe('RoadInspectorStatus', () => {
  it('shows loading', () => {
    renderStatus({ state: 'loading' });
    expect(screen.getByText(INSPECT_STATUS_COPY.loading)).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-road-inspector-retry')).toBeNull();
  });

  it('shows a failure with retry and close', () => {
    const { onRetry, onClose } = renderStatus({ state: 'failed', reason: 'no_data' });
    expect(screen.getByText(INSPECT_STATUS_COPY.failed)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-road-inspector-retry'));
    expect(onRetry).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing when idle', () => {
    const { container } = renderStatus({ state: 'idle' });
    expect(container.querySelector('[data-testid="rb2-road-inspector-status"]')).toBeNull();
  });
});
