/**
 * RouteActionsPanel — Route Builder 2.0 Save / Load / Export controls.
 *
 * Sits below the WaypointListPanel in the overlay column. Visible only
 * when a route exists. Save opens a Modal collecting a name; Load opens
 * a Modal listing the user's saved routes; Export is a Menu with
 * GPX / TCX / FIT items wired to `useRoutePersistence.exportRoute`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Box,
  Button,
  Checkbox,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { embedCodeFor, copyText } from '../../../utils/routeEmbed';
import { DEVICE_GUIDES, type GuidedDevice } from './deviceGuides';
import type { ShareVisibility } from '../../../hooks/route-builder/useRoutePersistence';
import { notifications } from '@mantine/notifications';
import {
  CaretDown,
  Check,
  CloudArrowUp,
  DownloadSimple,
  FloppyDisk,
  FolderOpen,
  ShareNetwork,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { trackRb2 } from '../telemetry/trackRb2';
import { useAuth } from '../../../contexts/AuthContext';
import { GuestSaveModal } from './GuestSaveModal';
import type { Coordinate } from '../../../types/geo';
import type {
  UseRoutePersistenceReturn,
  SavedRouteSummary,
  ExportFormat,
} from '../../../hooks/route-builder';

export interface RouteActionsPanelProps {
  persistence: UseRoutePersistenceReturn;
  defaultName?: string;
  /** Pre-fills the description field in the Save modal (from the loaded route). */
  defaultDescription?: string;
  /** Whether a route currently exists. Save/Export require one; Load/Import don't. */
  hasRoute?: boolean;
  /** Called after a save succeeds with the new id (e.g. to update URL). */
  onSaved?: (id: string) => void;
  /** Called after a load succeeds with the loaded id. */
  onLoaded?: (id: string) => void;
  /** Called after a GPX import succeeds, with the track coords (to frame the map). */
  onImported?: (coords: Coordinate[]) => void;
  /**
   * Increment to open the Save modal from outside (the stats-card quick-save
   * for a route that doesn't have a name yet).
   */
  openSaveSignal?: number;
  /**
   * Called once the panel has acted on openSaveSignal, so the page can reset
   * it. The panel remounts whenever its sheet or flyout reopens, and an
   * unreset signal would reopen the Save dialog every time.
   */
  onSaveSignalConsumed?: () => void;
  isMobile?: boolean;
  /**
   * The route passes its comfort check at the rider's level: after a save of
   * a private route, offer once to share it to Discover.
   */
  comfortPasses?: boolean;
  /** Put the saved route in a collection (Discover). */
  onAddToCollection?: (route: { id: string; name: string }) => void;
}

/** Remembered per browser: the rider said "Not now" to the Discover nudge. */
export const DISCOVER_NUDGE_KEY = 'rb2.discoverNudgeDismissed';

function nudgeDismissed(): boolean {
  try {
    return localStorage.getItem(DISCOVER_NUDGE_KEY) === '1';
  } catch {
    return false;
  }
}

function dismissNudge() {
  try {
    localStorage.setItem(DISCOVER_NUDGE_KEY, '1');
  } catch {
    /* private window: it just comes back next session */
  }
}

export const SHARE_COPY = {
  public: 'Public routes appear in Discover for riders nearby, and anyone can view them.',
  unlisted: 'Only people you send the link to can view this route. No account needed.',
  hideEnds: 'Hide the first and last 300 m',
  hideEndsHelp: 'Other riders see the route start and finish a little way from where you do.',
  nudge: 'Share to Discover? Riders nearby could ride it.',
  hidden: 'Hidden from Discover after rider reports; an admin will review it. The link still works.',
} as const;

const buttonStyles = {
  root: {
    borderRadius: 0,
    borderColor: RB2.border,
    color: RB2.textSecondary,
    fontFamily: RB2_FONT.heading,
    letterSpacing: '0.08em',
    textTransform: 'uppercase' as const,
    fontSize: 12,
    height: 32,
    paddingLeft: 10,
    paddingRight: 10,
  },
};

export function RouteActionsPanel({
  persistence,
  defaultName,
  defaultDescription,
  hasRoute = true,
  onSaved,
  onLoaded,
  onImported,
  openSaveSignal = 0,
  onSaveSignalConsumed,
  isMobile = false,
  comfortPasses = false,
  onAddToCollection,
}: RouteActionsPanelProps) {
  const { user } = useAuth() as { user: { id: string } | null };
  const [saveOpen, setSaveOpen] = useState(false);
  const [guestModalOpen, setGuestModalOpen] = useState(false);
  const [guestTrigger, setGuestTrigger] = useState<'save' | 'send'>('save');
  const [loadOpen, setLoadOpen] = useState(false);
  const [name, setName] = useState(defaultName ?? '');
  const [description, setDescription] = useState(defaultDescription ?? '');
  // Editing a saved route → "Update"; otherwise "Save".
  const isUpdate = !!persistence.savedRouteId;
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [garminConnected, setGarminConnected] = useState(false);
  const [wahooConnected, setWahooConnected] = useState(false);
  const [shareConfirmOpen, setShareConfirmOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Unlisted (anyone with the link) is the default; public is opt-in.
  const [shareVisibility, setShareVisibility] = useState<ShareVisibility>('unlisted');
  const [sharedUrl, setSharedUrl] = useState<string | null>(null);
  const routeSharing = persistence.sharing ?? { visibility: 'private', hideEnds: true, discoverHidden: false };
  const [hideEnds, setHideEnds] = useState(routeSharing.hideEnds);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Check device connections once on mount so the "Send to …" items only
  // appear for connected users (mirrors v1's RouteExportMenu).
  useEffect(() => {
    let cancelled = false;
    persistence.checkGarminConnection().then((connected) => {
      if (!cancelled) setGarminConnected(connected);
    });
    persistence.checkWahooConnection().then((connected) => {
      if (!cancelled) setWahooConnected(connected);
    });
    return () => {
      cancelled = true;
    };
  }, [persistence]);

  const handleImportClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // Reset so re-selecting the same file fires change again.
      e.target.value = '';
      if (!file) return;
      const ext = (file.name.split('.').pop() || 'gpx').toUpperCase();
      trackRb2('import_gpx_selected', { file_size: file.size, source: ext.toLowerCase() });
      const importFile = persistence.importRouteFile ?? persistence.importGpx;
      const coords = await importFile(file);
      if (coords) {
        if (onImported) onImported(coords);
      } else {
        notifications.show({
          title: 'Import failed',
          message: persistence.lastError || `That ${ext} file couldn't be read.`,
          color: 'red',
          autoClose: 6000,
        });
      }
    },
    [persistence, onImported],
  );

  useEffect(() => {
    if (defaultName && !name) setName(defaultName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultName]);

  const handleOpenSave = useCallback(() => {
    trackRb2('save_clicked', { is_guest: !user });
    if (!user) {
      // Guests can't save — the signup prompt IS the conversion moment.
      // The in-progress route stays mounted (and persisted) behind it.
      setGuestTrigger('save');
      setGuestModalOpen(true);
      return;
    }
    setName(defaultName ?? '');
    setDescription(defaultDescription ?? '');
    setSaveOpen(true);
    trackRb2('save_modal_opened', {});
  }, [defaultName, defaultDescription, user]);

  // External quick-save trigger (stats card) — 0 is the initial no-op value.
  useEffect(() => {
    if (openSaveSignal > 0) {
      handleOpenSave();
      onSaveSignalConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSaveSignal]);

  const handleConfirmSave = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const saved = await persistence.save(trimmed, description);
    if (saved) {
      setSaveOpen(false);
      if (onSaved) onSaved(saved.id);
      // Cold start for Discover: a comfortable private route is worth offering.
      if (comfortPasses && routeSharing.visibility === 'private' && !nudgeDismissed()) {
        setNudgeOpen(true);
        trackRb2('discover_nudge_shown', {});
      }
    }
  }, [name, description, persistence, onSaved, comfortPasses, routeSharing.visibility]);

  const handleOpenLoad = useCallback(async () => {
    setLoadOpen(true);
    setLoadingList(true);
    setConfirmDeleteId(null);
    trackRb2('load_modal_opened', {});
    const rows = await persistence.listSavedRoutes();
    setSavedRoutes(rows);
    setLoadingList(false);
  }, [persistence]);

  const handlePickRoute = useCallback(
    async (id: string) => {
      const ok = await persistence.loadRoute(id);
      if (ok) {
        setLoadOpen(false);
        if (onLoaded) onLoaded(id);
      }
    },
    [persistence, onLoaded],
  );

  // Two-click delete: first click arms (turns red), second confirms.
  const handleDeleteRoute = useCallback(
    async (id: string) => {
      if (confirmDeleteId !== id) {
        setConfirmDeleteId(id);
        return;
      }
      const ok = await persistence.deleteRoute(id);
      setConfirmDeleteId(null);
      if (ok) {
        setSavedRoutes((prev) => prev.filter((r) => r.id !== id));
        notifications.show({ title: 'Route deleted', message: '', color: 'gray' });
      } else {
        notifications.show({
          title: 'Delete failed',
          message: persistence.lastError || 'Could not delete the route.',
          color: 'red',
        });
      }
    },
    [confirmDeleteId, persistence],
  );

  const handleExport = useCallback(
    (format: ExportFormat) => {
      persistence.exportRoute(format);
    },
    [persistence],
  );

  // COROS and Hammerhead: download the right file, then show how to import it.
  const [guideDevice, setGuideDevice] = useState<GuidedDevice | null>(null);
  const handleGuidedSend = useCallback(
    (device: GuidedDevice) => {
      persistence.exportRoute(DEVICE_GUIDES[device].format);
      setGuideDevice(device);
      trackRb2('device_send_guided', { device });
    },
    [persistence],
  );

  const handleSendToGarmin = useCallback(async () => {
    trackRb2('send_to_garmin_clicked', {});
    const result = await persistence.pushToGarmin();
    if (result.ok) {
      notifications.show({
        title: 'Sent to Garmin!',
        message: result.message,
        color: 'green',
        icon: <Check size={16} />,
        autoClose: 5000,
      });
      return;
    }
    if (result.reason === 'courses_unavailable') {
      // Auto-fallback to a TCX download, same as v1.
      notifications.show({
        title: 'Direct send not available yet',
        message: 'Downloading as TCX instead. Import it at connect.garmin.com → Courses → Import.',
        color: 'yellow',
        autoClose: 8000,
      });
      persistence.exportRoute('tcx');
      return;
    }
    notifications.show({
      title: result.reason === 'reconnect' ? 'Garmin Connection Issue' : 'Send Failed',
      message: result.message,
      color: result.reason === 'reconnect' ? 'yellow' : 'red',
      autoClose: 10000,
    });
  }, [persistence]);

  const handleSendToWahoo = useCallback(async () => {
    trackRb2('send_to_wahoo_clicked', {});
    const result = await persistence.pushToWahoo();
    if (result.ok) {
      notifications.show({
        title: 'Sent to Wahoo!',
        message: result.message,
        color: 'green',
        icon: <Check size={16} />,
        autoClose: 5000,
      });
      return;
    }
    if (result.reason === 'reconnect') {
      notifications.show({
        title: 'Wahoo Connection Issue',
        message: result.message,
        color: 'yellow',
        autoClose: 10000,
      });
      return;
    }
    // Fail-soft: hand the user the same FIT file as a download.
    notifications.show({
      title: 'Direct send failed',
      message: 'Downloading the FIT file instead — import it in the Wahoo app.',
      color: 'yellow',
      autoClose: 8000,
    });
    void persistence.exportRoute('fit');
  }, [persistence]);

  const handleShare = useCallback(() => {
    trackRb2('share_clicked', {});
    if (!persistence.savedRouteId) {
      // Not saved yet — prompt a save so the route has a shareable URL.
      notifications.show({
        title: 'Save first',
        message: 'Save your route to get a shareable link.',
        color: 'yellow',
      });
      handleOpenSave();
      return;
    }
    // Reopen on what the route already is, so a public route isn't flipped back.
    setShareVisibility(routeSharing.visibility === 'public' ? 'public' : 'unlisted');
    setHideEnds(routeSharing.hideEnds);
    setShareConfirmOpen(true);
  }, [persistence, handleOpenSave, routeSharing.visibility, routeSharing.hideEnds]);

  const handleNudgeShare = useCallback(() => {
    setNudgeOpen(false);
    trackRb2('discover_nudge_share', {});
    setShareVisibility('public');
    setHideEnds(routeSharing.hideEnds);
    setShareConfirmOpen(true);
  }, [routeSharing.hideEnds]);

  const handleShareConfirm = useCallback(async () => {
    setSharing(true);
    try {
      const result = await persistence.shareRoute(shareVisibility, { hideEnds });
      if (result.ok) {
        // Stay open on the result: the link, plus the embed code.
        setSharedUrl(result.url);
        notifications.show({
          title: 'Link copied',
          message:
            shareVisibility === 'public'
              ? 'This route is public: riders nearby can find it in Discover.'
              : 'Anyone with the link can view this route.',
          color: 'green',
          icon: <Check size={16} />,
        });
        return;
      }
      notifications.show({
        title: 'Share failed',
        message:
          result.reason === 'error'
            ? result.message
            : 'Save your route to get a shareable link.',
        color: 'red',
      });
    } finally {
      setSharing(false);
    }
  }, [persistence, shareVisibility, hideEnds]);

  const handleCopyEmbed = useCallback(async () => {
    if (!sharedUrl) return;
    const ok = await copyText(embedCodeFor(sharedUrl, defaultName || 'Route'));
    trackRb2('route_embed_copied', { ok });
    notifications.show(
      ok
        ? { title: 'Embed code copied', message: 'Paste it into your page or blog.', color: 'green' }
        : { title: 'Couldn’t copy', message: 'Copy the embed code from the box instead.', color: 'red' },
    );
  }, [sharedUrl, defaultName]);

  const closeShare = useCallback(() => {
    setShareConfirmOpen(false);
    setSharedUrl(null);
  }, []);

  return (
    <>
      <Box
        data-testid="rb2-route-actions-panel"
        style={{
          backgroundColor: RB2.cardBg,
          border: `1px solid ${RB2.border}`,
          borderRadius: 0,
          padding: '10px 12px',
          boxShadow: RB2.shadowCard,
          width: isMobile ? '100%' : 320,
        }}
      >
        <Text
          style={{
            fontFamily: RB2_FONT.mono,
            fontSize: 10,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            color: RB2.textTertiary,
            marginBottom: 8,
          }}
        >
          Route Actions
        </Text>
        {/* Three labelled buttons don't fit a phone's width: let them wrap. */}
        <Group gap={6} wrap={isMobile ? 'wrap' : 'nowrap'}>
          <Button
            data-testid="rb2-save-route-button"
            variant="outline"
            leftSection={<FloppyDisk size={14} />}
            onClick={handleOpenSave}
            disabled={persistence.isSaving || !hasRoute}
            styles={buttonStyles}
          >
            {persistence.isSaving ? <Loader size="xs" /> : 'Save'}
          </Button>
          <Button
            data-testid="rb2-load-route-button"
            variant="outline"
            leftSection={<FolderOpen size={14} />}
            onClick={handleOpenLoad}
            disabled={persistence.isLoading}
            styles={buttonStyles}
          >
            Load
          </Button>
          <Menu position="bottom-end" withinPortal shadow="sm" radius={0}>
            <Menu.Target>
              <Button
                data-testid="rb2-export-route-button"
                variant="outline"
                leftSection={<DownloadSimple size={14} />}
                rightSection={<CaretDown size={12} />}
                disabled={!hasRoute}
                styles={buttonStyles}
              >
                Export
              </Button>
            </Menu.Target>
            <Menu.Dropdown style={{ borderRadius: 0 }}>
              {!user && (
                <>
                  <Menu.Item
                    data-testid="rb2-guest-send-to-device"
                    leftSection={<CloudArrowUp size={14} />}
                    onClick={() => {
                      // Sending needs an account and a connected device; the
                      // prompt keeps the route (persisted store + returnTo).
                      trackRb2('send_to_device_clicked', { is_guest: true });
                      setGuestTrigger('send');
                      setGuestModalOpen(true);
                    }}
                  >
                    Send to Garmin / Wahoo
                  </Menu.Item>
                  <Divider my={4} />
                  <Menu.Label>Download Files</Menu.Label>
                </>
              )}
              {garminConnected && (
                <Menu.Item
                  data-testid="rb2-send-to-garmin"
                  leftSection={
                    persistence.isPushingToDevice ? (
                      <Loader size={14} />
                    ) : (
                      <CloudArrowUp size={14} />
                    )
                  }
                  onClick={handleSendToGarmin}
                  disabled={persistence.isPushingToDevice}
                >
                  {persistence.isPushingToDevice ? 'Sending…' : 'Send to Garmin'}
                </Menu.Item>
              )}
              {wahooConnected && (
                <Menu.Item
                  data-testid="rb2-send-to-wahoo"
                  leftSection={
                    persistence.isPushingToDevice ? (
                      <Loader size={14} />
                    ) : (
                      <CloudArrowUp size={14} />
                    )
                  }
                  onClick={handleSendToWahoo}
                  disabled={persistence.isPushingToDevice}
                >
                  {persistence.isPushingToDevice ? 'Sending…' : 'Send to Wahoo'}
                </Menu.Item>
              )}
              {(garminConnected || wahooConnected) && (
                <>
                  <Divider my={4} />
                  <Menu.Label>Download Files</Menu.Label>
                </>
              )}
              <Menu.Item data-testid="rb2-export-gpx" onClick={() => handleExport('gpx')}>
                GPX
              </Menu.Item>
              <Menu.Item data-testid="rb2-export-tcx" onClick={() => handleExport('tcx')}>
                TCX
              </Menu.Item>
              <Menu.Item data-testid="rb2-export-fit" onClick={() => handleExport('fit')}>
                FIT
              </Menu.Item>
              <Divider my={4} />
              <Menu.Label>Other devices</Menu.Label>
              {(['coros', 'hammerhead'] as const).map((device) => (
                <Menu.Item
                  key={device}
                  data-testid={`rb2-send-guided-${device}`}
                  leftSection={<CloudArrowUp size={14} />}
                  onClick={() => handleGuidedSend(device)}
                >
                  {DEVICE_GUIDES[device].menuLabel}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        </Group>
        <Button
          data-testid="rb2-import-gpx-button"
          variant="outline"
          fullWidth
          leftSection={<UploadSimple size={14} />}
          onClick={handleImportClick}
          disabled={persistence.isLoading}
          styles={buttonStyles}
          mt={6}
        >
          {persistence.isLoading ? <Loader size="xs" /> : 'Import GPX / TCX / FIT'}
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".gpx,.tcx,.fit,application/gpx+xml,application/vnd.garmin.tcx+xml,application/xml,text/xml,application/octet-stream"
          onChange={handleFileSelected}
          data-testid="rb2-import-gpx-input"
          style={{ display: 'none' }}
        />
        <Button
          data-testid="rb2-share-route-button"
          variant="outline"
          fullWidth
          leftSection={<ShareNetwork size={14} />}
          onClick={handleShare}
          disabled={!hasRoute}
          styles={buttonStyles}
          mt={6}
        >
          Share Link
        </Button>
        {onAddToCollection && persistence.savedRouteId && user && (
          <Button
            data-testid="rb2-add-to-collection-button"
            variant="subtle"
            fullWidth
            onClick={() => onAddToCollection({ id: persistence.savedRouteId!, name: defaultName || 'Untitled Route' })}
            styles={buttonStyles}
            mt={4}
          >
            Add to collection
          </Button>
        )}
        {nudgeOpen && (
          <Box
            data-testid="rb2-discover-nudge"
            style={{ marginTop: 8, padding: '8px 10px', border: `1px solid ${RB2.border}`, backgroundColor: RB2.bgBase }}
          >
            <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textPrimary }}>{SHARE_COPY.nudge}</Text>
            <Group gap={6} mt={6}>
              <Button size="compact-xs" onClick={handleNudgeShare} data-testid="rb2-discover-nudge-share">
                Share…
              </Button>
              <Button
                size="compact-xs"
                variant="default"
                onClick={() => {
                  dismissNudge();
                  setNudgeOpen(false);
                }}
                data-testid="rb2-discover-nudge-dismiss"
              >
                Not now
              </Button>
            </Group>
          </Box>
        )}
        {routeSharing.discoverHidden && persistence.savedRouteId && (
          <Text data-testid="rb2-discover-hidden" style={{ marginTop: 8, fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.coral }}>
            {SHARE_COPY.hidden}
          </Text>
        )}
        {persistence.lastError && (
          <Text
            style={{
              marginTop: 8,
              fontFamily: RB2_FONT.body,
              fontSize: 12,
              color: RB2.coral,
            }}
          >
            {persistence.lastError}
          </Text>
        )}
      </Box>

      <GuestSaveModal
        opened={guestModalOpen}
        onClose={() => setGuestModalOpen(false)}
        trigger={guestTrigger}
      />

      <Modal
        opened={saveOpen}
        onClose={() => setSaveOpen(false)}
        title={isUpdate ? 'Update Route' : 'Save Route'}
        radius={0}
        data-testid="rb2-save-modal"
      >
        <Stack>
          <TextInput
            label="Route Name"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            placeholder="Morning Loop"
            data-testid="rb2-save-name-input"
            styles={{ input: { borderRadius: 0 } }}
            autoFocus
          />
          <Textarea
            label="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
            placeholder="Where it goes, the surface, anything worth remembering…"
            data-testid="rb2-save-description-input"
            rows={3}
            styles={{ input: { borderRadius: 0 } }}
          />
          <Group justify="flex-end" gap={6}>
            <Button variant="outline" onClick={() => setSaveOpen(false)} styles={buttonStyles}>
              Cancel
            </Button>
            <Button
              onClick={handleConfirmSave}
              disabled={!name.trim() || persistence.isSaving}
              data-testid="rb2-save-confirm"
              styles={{
                root: {
                  borderRadius: 0,
                  backgroundColor: RB2.teal,
                  fontFamily: RB2_FONT.heading,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  fontSize: 12,
                  height: 32,
                },
              }}
            >
              {persistence.isSaving ? (
                <Loader size="xs" color="white" />
              ) : isUpdate ? (
                'Update'
              ) : (
                'Save'
              )}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={loadOpen}
        onClose={() => setLoadOpen(false)}
        title="Load Route"
        radius={0}
        data-testid="rb2-load-modal"
        size="lg"
      >
        {loadingList ? (
          <Group justify="center" py="md">
            <Loader size="sm" />
          </Group>
        ) : savedRoutes.length === 0 ? (
          <Text style={{ fontFamily: RB2_FONT.body, color: RB2.textTertiary }}>
            No saved routes yet.
          </Text>
        ) : (
          <Stack gap={4}>
            {savedRoutes.map((r) => (
              <Box key={r.id} style={{ display: 'flex', alignItems: 'stretch', gap: 4 }}>
                <UnstyledButton
                  onClick={() => handlePickRoute(r.id)}
                  data-testid={`rb2-load-item-${r.id}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '10px 12px',
                    border: `1px solid ${RB2.border}`,
                    fontFamily: RB2_FONT.body,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    gap: 8,
                  }}
                >
                  <Text style={{ fontWeight: 600, color: RB2.textPrimary }}>
                    {r.name || 'Untitled Route'}
                  </Text>
                  <Text style={{ fontSize: 12, color: RB2.textTertiary, flexShrink: 0 }}>
                    {r.distance_km != null ? `${r.distance_km.toFixed(1)} km` : ''}
                    {r.elevation_gain_m != null ? ` · ${Math.round(r.elevation_gain_m)} m` : ''}
                  </Text>
                </UnstyledButton>
                <ActionIcon
                  variant="outline"
                  color={confirmDeleteId === r.id ? 'red' : 'gray'}
                  data-testid={`rb2-delete-route-${r.id}`}
                  aria-label={confirmDeleteId === r.id ? 'Confirm delete' : 'Delete route'}
                  onClick={() => handleDeleteRoute(r.id)}
                  style={{ borderRadius: 0, width: 38, height: 'auto' }}
                >
                  <Trash size={14} />
                </ActionIcon>
              </Box>
            ))}
          </Stack>
        )}
      </Modal>

      <Modal
        opened={guideDevice !== null}
        onClose={() => setGuideDevice(null)}
        title={guideDevice ? DEVICE_GUIDES[guideDevice].title : ''}
        radius={0}
        data-testid="rb2-device-guide"
      >
        {guideDevice && (
          <Stack gap="xs">
            <Box component="ol" style={{ margin: 0, paddingLeft: 18 }}>
              {DEVICE_GUIDES[guideDevice].steps.map((step) => (
                <Text component="li" key={step} style={{ fontFamily: RB2_FONT.body, fontSize: 14, color: RB2.textSecondary, marginBottom: 6 }}>
                  {step}
                </Text>
              ))}
            </Box>
            <Group justify="flex-end">
              <Button variant="outline" onClick={() => setGuideDevice(null)} styles={buttonStyles}>
                Got it
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={shareConfirmOpen}
        onClose={closeShare}
        title="Share Route"
        radius={0}
        data-testid="rb2-share-confirm-modal"
      >
        {sharedUrl ? (
          <Stack data-testid="rb2-share-result">
            <Text style={{ fontFamily: RB2_FONT.body, fontSize: 14, color: RB2.textSecondary }}>
              Link copied. Anyone you send it to can view the route, no account needed.
            </Text>
            <TextInput value={sharedUrl} readOnly radius={0} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
            <Textarea
              value={embedCodeFor(sharedUrl, defaultName || 'Route')}
              readOnly
              autosize
              minRows={2}
              radius={0}
              label="Embed on a website"
              aria-label="Embed code"
              styles={{ input: { fontFamily: RB2_FONT.mono, fontSize: 11 } }}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Group justify="flex-end" gap={6}>
              <Button variant="outline" onClick={handleCopyEmbed} data-testid="rb2-copy-embed" styles={buttonStyles}>
                Copy embed code
              </Button>
              <Button variant="outline" onClick={closeShare} styles={buttonStyles}>
                Done
              </Button>
            </Group>
          </Stack>
        ) : (
        <Stack>
          <SegmentedControl
            data-testid="rb2-share-visibility"
            value={shareVisibility}
            onChange={(v) => setShareVisibility(v as ShareVisibility)}
            data={[
              { value: 'unlisted', label: 'Anyone with the link' },
              { value: 'public', label: 'Public' },
            ]}
            fullWidth
            size="xs"
            radius={0}
          />
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 14, color: RB2.textSecondary }}>
            {shareVisibility === 'public' ? SHARE_COPY.public : SHARE_COPY.unlisted}{' '}
            You can keep editing it; only you can change or delete it.
          </Text>
          <Checkbox
            data-testid="rb2-share-hide-ends"
            checked={hideEnds}
            onChange={(e) => setHideEnds(e.currentTarget.checked)}
            label={SHARE_COPY.hideEnds}
            description={SHARE_COPY.hideEndsHelp}
            radius={0}
          />
          <Group justify="flex-end" gap={6}>
            <Button
              variant="outline"
              onClick={closeShare}
              styles={buttonStyles}
            >
              Cancel
            </Button>
            <Button
              onClick={handleShareConfirm}
              disabled={sharing}
              data-testid="rb2-share-confirm"
              styles={{
                root: {
                  borderRadius: 0,
                  backgroundColor: RB2.teal,
                  fontFamily: RB2_FONT.heading,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  fontSize: 12,
                  height: 32,
                },
              }}
            >
              {sharing ? <Loader size="xs" color="white" /> : 'Share & Copy Link'}
            </Button>
          </Group>
        </Stack>
        )}
      </Modal>
    </>
  );
}

export default RouteActionsPanel;
