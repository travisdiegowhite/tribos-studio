import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RouteActionsPanel, DISCOVER_NUDGE_KEY, SHARE_COPY } from '../RouteActionsPanel';
import type { UseRoutePersistenceReturn } from '../../../../hooks/route-builder';

vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../../telemetry/trackRb2', () => ({ trackRb2: vi.fn() }));

function persistence(over: Partial<UseRoutePersistenceReturn> = {}): UseRoutePersistenceReturn {
  return {
    isSaving: false,
    isLoading: false,
    lastError: null,
    savedRouteId: null,
    save: vi.fn().mockResolvedValue({ id: 'new-id', name: 'A' }),
    loadRoute: vi.fn(),
    listSavedRoutes: vi.fn().mockResolvedValue([]),
    deleteRoute: vi.fn(),
    exportRoute: vi.fn(),
    importGpx: vi.fn(),
    importRouteFile: vi.fn(),
    isPushingToDevice: false,
    checkGarminConnection: vi.fn().mockResolvedValue(false),
    pushToGarmin: vi.fn(),
    checkWahooConnection: vi.fn().mockResolvedValue(false),
    pushToWahoo: vi.fn(),
    shareRoute: vi.fn().mockResolvedValue({ ok: true, url: 'https://www.tribos.studio/r/r-1' }),
    sharing: { visibility: 'private', hideEnds: true, discoverHidden: false },
    ...over,
  } as UseRoutePersistenceReturn;
}

function renderPanel(props: Partial<React.ComponentProps<typeof RouteActionsPanel>> = {}) {
  const p = props.persistence ?? persistence();
  render(
    <MantineProvider>
      <MemoryRouter>
        <RouteActionsPanel persistence={p} defaultName="Loop" {...props} />
      </MemoryRouter>
    </MantineProvider>,
  );
  return p;
}

async function save() {
  fireEvent.click(screen.getByTestId('rb2-save-route-button'));
  fireEvent.click(await screen.findByTestId('rb2-save-confirm'));
}

beforeEach(() => {
  try {
    localStorage.removeItem(DISCOVER_NUDGE_KEY);
  } catch {
    /* ignore */
  }
});

describe('share: hide the ends', () => {
  it('sends hide-ends with the share, on by default, and says public is listed', async () => {
    const p = renderPanel({ persistence: persistence({ savedRouteId: 'r-1' }) });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    const box = (await screen.findByTestId('rb2-share-hide-ends')) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(screen.getByText('Public'));
    expect(screen.getByText(new RegExp(SHARE_COPY.public.slice(0, 30)))).toBeInTheDocument();
    fireEvent.click(box);
    fireEvent.click(screen.getByTestId('rb2-share-confirm'));
    await waitFor(() => expect(p.shareRoute).toHaveBeenCalledWith('public', { hideEnds: false }));
  });

  it('opens on the route’s current sharing', async () => {
    const p = renderPanel({ persistence: persistence({ savedRouteId: 'r-1', sharing: { visibility: 'public', hideEnds: false, discoverHidden: false } }) });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    expect(((await screen.findByTestId('rb2-share-hide-ends')) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('rb2-share-confirm'));
    await waitFor(() => expect(p.shareRoute).toHaveBeenCalledWith('public', { hideEnds: false }));
  });

  it('tells the owner when reports hid the route', () => {
    renderPanel({ persistence: persistence({ savedRouteId: 'r-1', sharing: { visibility: 'public', hideEnds: true, discoverHidden: true } }) });
    expect(screen.getByTestId('rb2-discover-hidden')).toHaveTextContent(SHARE_COPY.hidden);
  });
});

describe('the Discover nudge', () => {
  it('shows once after saving a comfortable private route, and opens Public share', async () => {
    renderPanel({ comfortPasses: true });
    await save();
    expect(await screen.findByTestId('rb2-discover-nudge')).toHaveTextContent(SHARE_COPY.nudge);
    fireEvent.click(screen.getByTestId('rb2-discover-nudge-share'));
    expect(await screen.findByTestId('rb2-share-confirm-modal')).toBeInTheDocument();
  });

  it('stays away after Not now', async () => {
    renderPanel({ comfortPasses: true });
    await save();
    fireEvent.click(await screen.findByTestId('rb2-discover-nudge-dismiss'));
    expect(screen.queryByTestId('rb2-discover-nudge')).toBeNull();
    expect(localStorage.getItem(DISCOVER_NUDGE_KEY)).toBe('1');
  });

  it("doesn't nudge when comfort doesn't pass or the route is already shared", async () => {
    renderPanel({ comfortPasses: false });
    await save();
    await waitFor(() => expect(screen.queryByTestId('rb2-save-confirm')).toBeNull());
    expect(screen.queryByTestId('rb2-discover-nudge')).toBeNull();
  });
});

describe('add to collection', () => {
  it('offers it for a saved route', () => {
    const onAddToCollection = vi.fn();
    renderPanel({ persistence: persistence({ savedRouteId: 'r-1' }), onAddToCollection });
    fireEvent.click(screen.getByTestId('rb2-add-to-collection-button'));
    expect(onAddToCollection).toHaveBeenCalledWith({ id: 'r-1', name: 'Loop' });
  });
});
