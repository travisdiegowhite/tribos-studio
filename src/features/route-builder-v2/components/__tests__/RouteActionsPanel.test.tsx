import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { RouteActionsPanel } from '../RouteActionsPanel';
import type { UseRoutePersistenceReturn } from '../../../../hooks/route-builder';

const notifyShow = vi.fn();
vi.mock('@mantine/notifications', () => ({
  notifications: { show: (...args: unknown[]) => notifyShow(...args) },
}));

// Signed-in by default; the guest-gate tests override this.
const mockUseAuth = vi.fn<() => { user: { id: string } | null }>(() => ({
  user: { id: 'user-1' },
}));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function makePersistence(
  overrides: Partial<UseRoutePersistenceReturn> = {},
): UseRoutePersistenceReturn {
  // importGpx is kept as an alias of importRouteFile; share one mock.
  const importMock = vi.fn().mockResolvedValue([
    [-105.27, 40.01],
    [-105.28, 40.02],
  ]);
  return {
    isSaving: false,
    isLoading: false,
    lastError: null,
    savedRouteId: null,
    save: vi.fn().mockResolvedValue({ id: 'new-id', name: 'A' }),
    loadRoute: vi.fn().mockResolvedValue(true),
    listSavedRoutes: vi.fn().mockResolvedValue([
      { id: 'r-1', name: 'Morning Loop', distance_km: 30, elevation_gain_m: 500 },
      { id: 'r-2', name: 'Hill Repeats', distance_km: 15, elevation_gain_m: 800 },
    ]),
    deleteRoute: vi.fn().mockResolvedValue(true),
    exportRoute: vi.fn(),
    importGpx: importMock,
    importRouteFile: importMock,
    isPushingToDevice: false,
    checkGarminConnection: vi.fn().mockResolvedValue(false),
    pushToGarmin: vi.fn().mockResolvedValue({ ok: true, message: 'Sent.' }),
    checkWahooConnection: vi.fn().mockResolvedValue(false),
    pushToWahoo: vi.fn().mockResolvedValue({ ok: true, message: 'Sent.' }),
    shareRoute: vi.fn().mockResolvedValue({ ok: true, url: 'http://x/routes/r-1' }),
    sharing: { visibility: 'private', hideEnds: true, discoverHidden: false },
    ...overrides,
  };
}

function renderPanel(props: Partial<React.ComponentProps<typeof RouteActionsPanel>> = {}) {
  const persistence = props.persistence ?? makePersistence();
  return {
    persistence,
    ...render(
      <MantineProvider>
        <MemoryRouter>
          <RouteActionsPanel persistence={persistence} {...props} />
        </MemoryRouter>
      </MantineProvider>,
    ),
  };
}

describe('RouteActionsPanel', () => {
  it('renders Save / Load / Export buttons', () => {
    renderPanel();
    expect(screen.getByTestId('rb2-save-route-button')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-load-route-button')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-export-route-button')).toBeInTheDocument();
  });

  it('opens Save modal, calls persistence.save with the entered name + description, fires onSaved', async () => {
    const onSaved = vi.fn();
    const { persistence } = renderPanel({ defaultName: 'Test', onSaved });
    fireEvent.click(screen.getByTestId('rb2-save-route-button'));
    const input = await screen.findByTestId('rb2-save-name-input');
    fireEvent.change(input, { target: { value: 'My Loop' } });
    fireEvent.change(screen.getByTestId('rb2-save-description-input'), {
      target: { value: 'Quiet gravel out east' },
    });
    fireEvent.click(await screen.findByTestId('rb2-save-confirm'));
    await waitFor(() =>
      expect(persistence.save).toHaveBeenCalledWith('My Loop', 'Quiet gravel out east'),
    );
    expect(onSaved).toHaveBeenCalledWith('new-id');
  });

  it('pre-fills the description and shows "Update" when editing a saved route', async () => {
    renderPanel({
      defaultName: 'Existing',
      defaultDescription: 'Loaded notes',
      persistence: makePersistence({ savedRouteId: 'route-1' }),
    });
    fireEvent.click(screen.getByTestId('rb2-save-route-button'));
    expect(await screen.findByTestId('rb2-save-description-input')).toHaveValue('Loaded notes');
    expect(screen.getByTestId('rb2-save-confirm')).toHaveTextContent('Update');
  });

  it('opens Load modal, fetches list, and calls loadRoute on selection', async () => {
    const onLoaded = vi.fn();
    const { persistence } = renderPanel({ onLoaded });
    fireEvent.click(screen.getByTestId('rb2-load-route-button'));
    await waitFor(() => expect(persistence.listSavedRoutes).toHaveBeenCalled());
    const item = await screen.findByTestId('rb2-load-item-r-1');
    fireEvent.click(item);
    await waitFor(() => expect(persistence.loadRoute).toHaveBeenCalledWith('r-1'));
    expect(onLoaded).toHaveBeenCalledWith('r-1');
  });

  it('deletes a saved route on a two-click confirm', async () => {
    const { persistence } = renderPanel();
    fireEvent.click(screen.getByTestId('rb2-load-route-button'));
    const del = await screen.findByTestId('rb2-delete-route-r-1');
    fireEvent.click(del); // arm
    expect(persistence.deleteRoute).not.toHaveBeenCalled();
    fireEvent.click(del); // confirm
    await waitFor(() => expect(persistence.deleteRoute).toHaveBeenCalledWith('r-1'));
    await waitFor(() => expect(screen.queryByTestId('rb2-load-item-r-1')).not.toBeInTheDocument());
  });

  it('calls exportRoute with the chosen format', async () => {
    const { persistence } = renderPanel();
    fireEvent.click(screen.getByTestId('rb2-export-route-button'));
    const gpx = await screen.findByTestId('rb2-export-gpx');
    fireEvent.click(gpx);
    expect(persistence.exportRoute).toHaveBeenCalledWith('gpx');
  });

  it('imports a GPX file and fires onImported with the track coords', async () => {
    const onImported = vi.fn();
    const { persistence } = renderPanel({ onImported });
    const input = screen.getByTestId('rb2-import-gpx-input');
    const file = new File(['<gpx></gpx>'], 'ride.gpx', { type: 'application/gpx+xml' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(persistence.importGpx).toHaveBeenCalledWith(file));
    await waitFor(() =>
      expect(onImported).toHaveBeenCalledWith([
        [-105.27, 40.01],
        [-105.28, 40.02],
      ]),
    );
  });

  it('disables Save and Export when there is no route', () => {
    renderPanel({ hasRoute: false });
    expect(screen.getByTestId('rb2-save-route-button')).toBeDisabled();
    expect(screen.getByTestId('rb2-export-route-button')).toBeDisabled();
    // Load and Import remain available as entry points.
    expect(screen.getByTestId('rb2-load-route-button')).not.toBeDisabled();
    expect(screen.getByTestId('rb2-import-gpx-button')).not.toBeDisabled();
  });

  it('hides "Send to Garmin" when the account is not connected', async () => {
    const { persistence } = renderPanel();
    await waitFor(() => expect(persistence.checkGarminConnection).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('rb2-export-route-button'));
    await screen.findByTestId('rb2-export-gpx');
    expect(screen.queryByTestId('rb2-send-to-garmin')).not.toBeInTheDocument();
  });

  it('shows "Send to Garmin" when connected and pushes on click', async () => {
    notifyShow.mockClear();
    const { persistence } = renderPanel({
      persistence: makePersistence({
        checkGarminConnection: vi.fn().mockResolvedValue(true),
        pushToGarmin: vi.fn().mockResolvedValue({ ok: true, message: 'On its way.' }),
      }),
    });
    fireEvent.click(screen.getByTestId('rb2-export-route-button'));
    const send = await screen.findByTestId('rb2-send-to-garmin');
    fireEvent.click(send);
    await waitFor(() => expect(persistence.pushToGarmin).toHaveBeenCalled());
    await waitFor(() =>
      expect(notifyShow).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Sent to Garmin!' }),
      ),
    );
  });

  it('falls back to a TCX download when the Courses API is unavailable', async () => {
    const { persistence } = renderPanel({
      persistence: makePersistence({
        checkGarminConnection: vi.fn().mockResolvedValue(true),
        pushToGarmin: vi
          .fn()
          .mockResolvedValue({ ok: false, reason: 'courses_unavailable', message: 'nope' }),
      }),
    });
    fireEvent.click(screen.getByTestId('rb2-export-route-button'));
    const send = await screen.findByTestId('rb2-send-to-garmin');
    fireEvent.click(send);
    await waitFor(() => expect(persistence.exportRoute).toHaveBeenCalledWith('tcx'));
  });

  it('copies a share link after confirming, when the route is saved', async () => {
    notifyShow.mockClear();
    const { persistence } = renderPanel({
      persistence: makePersistence({
        savedRouteId: 'r-1',
        shareRoute: vi.fn().mockResolvedValue({ ok: true, url: 'http://x/routes/r-1' }),
      }),
    });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    // Sharing makes the route public, so a confirm modal gates it.
    const confirm = await screen.findByTestId('rb2-share-confirm');
    fireEvent.click(confirm);
    await waitFor(() => expect(persistence.shareRoute).toHaveBeenCalled());
    await waitFor(() =>
      expect(notifyShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'Link copied' })),
    );
  });

  it('shares unlisted by default, then offers the embed code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const { persistence } = renderPanel({
      persistence: makePersistence({
        savedRouteId: 'r-1',
        shareRoute: vi.fn().mockResolvedValue({ ok: true, url: 'https://www.tribos.studio/r/r-1' }),
      }),
    });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    fireEvent.click(await screen.findByTestId('rb2-share-confirm'));
    await waitFor(() => expect(persistence.shareRoute).toHaveBeenCalledWith('unlisted', { hideEnds: true }));
    expect(await screen.findByTestId('rb2-share-result')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-copy-embed'));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('src="https://www.tribos.studio/r/r-1/embed"')),
    );
  });

  it('can share publicly instead', async () => {
    const { persistence } = renderPanel({
      persistence: makePersistence({
        savedRouteId: 'r-1',
        shareRoute: vi.fn().mockResolvedValue({ ok: true, url: 'https://www.tribos.studio/r/r-1' }),
      }),
    });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    fireEvent.click(await screen.findByRole('radio', { name: 'Public' }));
    fireEvent.click(screen.getByTestId('rb2-share-confirm'));
    await waitFor(() => expect(persistence.shareRoute).toHaveBeenCalledWith('public', { hideEnds: true }));
  });

  it('shows an error and keeps the confirm open when sharing fails', async () => {
    notifyShow.mockClear();
    const { persistence } = renderPanel({
      persistence: makePersistence({
        savedRouteId: 'r-1',
        shareRoute: vi
          .fn()
          .mockResolvedValue({ ok: false, reason: 'error', message: 'Could not update route.' }),
      }),
    });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    fireEvent.click(await screen.findByTestId('rb2-share-confirm'));
    await waitFor(() => expect(persistence.shareRoute).toHaveBeenCalled());
    await waitFor(() =>
      expect(notifyShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'Share failed' })),
    );
  });

  it('prompts a save when sharing an unsaved route', async () => {
    const { persistence } = renderPanel({
      persistence: makePersistence({ savedRouteId: null }),
    });
    fireEvent.click(screen.getByTestId('rb2-share-route-button'));
    // Save modal opens so the user can name + save before sharing; the
    // visibility change never fires for an unsaved route.
    expect(await screen.findByTestId('rb2-save-modal')).toBeInTheDocument();
    expect(persistence.shareRoute).not.toHaveBeenCalled();
  });

  it('disables Share when there is no route', () => {
    renderPanel({ hasRoute: false });
    expect(screen.getByTestId('rb2-share-route-button')).toBeDisabled();
  });

  describe('guest gate', () => {
    afterEach(() => {
      mockUseAuth.mockImplementation(() => ({ user: { id: 'user-1' } }));
    });

    it('opens the guest signup modal instead of the save modal when there is no user', async () => {
      mockUseAuth.mockImplementation(() => ({ user: null }));
      const { persistence } = renderPanel();
      fireEvent.click(screen.getByTestId('rb2-save-route-button'));
      // Modal roots exist in the DOM even when closed — assert on content.
      expect(await screen.findByTestId('rb2-guest-modal-signup')).toBeInTheDocument();
      expect(screen.queryByTestId('rb2-save-name-input')).not.toBeInTheDocument();
      expect(persistence.save).not.toHaveBeenCalled();
    });

    it('offers guests Send to Garmin / Wahoo, which opens the signup prompt for sending', async () => {
      mockUseAuth.mockImplementation(() => ({ user: null }));
      const { persistence } = renderPanel();
      fireEvent.click(screen.getByTestId('rb2-export-route-button'));
      fireEvent.click(await screen.findByTestId('rb2-guest-send-to-device'));
      expect(await screen.findByText('Send this route to your Garmin or Wahoo')).toBeInTheDocument();
      expect(persistence.pushToGarmin).not.toHaveBeenCalled();
    });

    it('does not show the guest send item to signed-in riders', async () => {
      renderPanel();
      fireEvent.click(screen.getByTestId('rb2-export-route-button'));
      await screen.findByTestId('rb2-export-gpx');
      expect(screen.queryByTestId('rb2-guest-send-to-device')).not.toBeInTheDocument();
    });

    it('opens the normal save modal for signed-in users', async () => {
      renderPanel();
      fireEvent.click(screen.getByTestId('rb2-save-route-button'));
      expect(await screen.findByTestId('rb2-save-name-input')).toBeInTheDocument();
      expect(screen.queryByTestId('rb2-guest-modal-signup')).not.toBeInTheDocument();
    });
  });

  it('accepts GPX, TCX and FIT files for import', () => {
    renderPanel();
    const accept = screen.getByTestId('rb2-import-gpx-input').getAttribute('accept') ?? '';
    expect(accept).toContain('.gpx');
    expect(accept).toContain('.tcx');
    expect(accept).toContain('.fit');
  });

  it('Send to COROS downloads a GPX and shows how to import it', async () => {
    const { persistence } = renderPanel();
    fireEvent.click(screen.getByTestId('rb2-export-route-button'));
    fireEvent.click(await screen.findByTestId('rb2-send-guided-coros'));
    expect(persistence.exportRoute).toHaveBeenCalledWith('gpx');
    expect(await screen.findByText('Send this route to your COROS watch')).toBeInTheDocument();
  });

  it('Send to Hammerhead Karoo downloads a FIT and shows how to import it', async () => {
    const { persistence } = renderPanel();
    fireEvent.click(screen.getByTestId('rb2-export-route-button'));
    fireEvent.click(await screen.findByTestId('rb2-send-guided-hammerhead'));
    expect(persistence.exportRoute).toHaveBeenCalledWith('fit');
    expect(await screen.findByText(/dashboard\.hammerhead\.io/)).toBeInTheDocument();
  });
});
