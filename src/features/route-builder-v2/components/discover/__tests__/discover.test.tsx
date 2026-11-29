import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi } from 'vitest';
import { NearbyRoutes, NEARBY_COPY } from '../NearbyRoutes';
import { PublicRouteRow } from '../PublicRouteRow';
import { ReportModal } from '../ReportModal';
import { AddToCollectionModal } from '../AddToCollectionModal';
import { CollectionsView } from '../CollectionsView';
import { DiscoverHub } from '../DiscoverHub';
import type { DiscoveredRoute } from '../../../../../utils/discoveryApi';
import { encodeThumbPolyline } from '../../../../../../api/utils/polylineEncode.js';

vi.mock('../../../telemetry/trackRb2', () => ({ trackRb2: vi.fn() }));

const wrap = (ui: React.ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

const ROUTE = (over: Partial<DiscoveredRoute> = {}): DiscoveredRoute => ({
  id: 'r1',
  name: 'Lefthand <Loop>',
  description: null,
  distance_km: 42,
  elevation_gain_m: 640,
  surface: 'gravel',
  climb: 'rolling',
  sport: 'cycling',
  route_type: 'loop',
  comfort: { level: 3, within_pct: 93.6, passes: true },
  fit: 'great',
  distance_away_km: 3.2,
  thumb_polyline: encodeThumbPolyline([[-105, 40], [-105.01, 40.02], [-105.02, 40]]),
  ...over,
});

const FILTERS = { target_km: 40, surface: 'any' as const, climb: 'any' as const, radius_km: 25 };

describe('PublicRouteRow', () => {
  it('shows the comfort check, fit and distance away, and opens', () => {
    const onOpen = vi.fn();
    wrap(<PublicRouteRow route={ROUTE()} onOpen={onOpen} />);
    expect(screen.getByText('Lefthand <Loop>')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-public-route-comfort')).toHaveTextContent('Comfort 3 · 94% fits');
    expect(screen.getByText('Great fit')).toBeInTheDocument();
    expect(screen.getByText(/3\.2 km away/)).toBeInTheDocument();
    expect(screen.getByTestId('rb2-route-thumb')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-public-route-open-r1'));
    expect(onOpen).toHaveBeenCalledWith('r1');
  });

  it('says plainly when nobody checked comfort, in miles', () => {
    wrap(<PublicRouteRow route={ROUTE({ comfort: null })} onOpen={vi.fn()} isImperial />);
    expect(screen.getByTestId('rb2-public-route-comfort')).toHaveTextContent('Comfort not checked');
    expect(screen.getByText(/26 mi/)).toBeInTheDocument();
  });
});

describe('NearbyRoutes', () => {
  const base = {
    filters: FILTERS,
    onFilters: vi.fn(),
    comfortLevel: 3,
    hasPlace: true,
    onOpen: vi.fn(),
    onAddToCollection: vi.fn(),
    onReport: vi.fn(),
  };

  it('shows the empty state', () => {
    wrap(<NearbyRoutes {...base} routes={[]} status="ready" />);
    expect(screen.getByTestId('rb2-discover-empty')).toHaveTextContent(NEARBY_COPY.empty);
  });

  it('lists results and the rider level', () => {
    wrap(<NearbyRoutes {...base} routes={[ROUTE(), ROUTE({ id: 'r2', name: 'Other' })]} status="ready" />);
    expect(screen.getAllByTestId(/rb2-public-route-open-/)).toHaveLength(2);
    expect(screen.getByTestId('rb2-discover-level')).toHaveTextContent('At Comfort 3');
  });

  it('sets filters', () => {
    const onFilters = vi.fn();
    wrap(<NearbyRoutes {...base} onFilters={onFilters} routes={[]} status="ready" />);
    fireEvent.click(screen.getByText('Gravel'));
    expect(onFilters).toHaveBeenCalledWith({ surface: 'gravel' });
    fireEvent.click(screen.getByText('Hilly'));
    expect(onFilters).toHaveBeenCalledWith({ climb: 'hilly' });
  });

  it('asks for a place first', () => {
    wrap(<NearbyRoutes {...base} hasPlace={false} routes={[]} status="idle" />);
    expect(screen.getByText(NEARBY_COPY.noPlace)).toBeInTheDocument();
  });
});

describe('ReportModal', () => {
  it('sends a reason and a note', async () => {
    const submit = vi.fn().mockResolvedValue({ hidden: false });
    wrap(<ReportModal target={{ kind: 'route', id: 'r1', name: 'Loop' }} onClose={vi.fn()} submit={submit} />);
    expect(screen.getByTestId('rb2-report-send')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Unsafe roads or directions'));
    fireEvent.change(screen.getByLabelText(/Anything to add/), { target: { value: '  fast traffic ' } });
    fireEvent.click(screen.getByTestId('rb2-report-send'));
    await waitFor(() => expect(screen.getByTestId('rb2-report-sent')).toBeInTheDocument());
    expect(submit).toHaveBeenCalledWith({ targetKind: 'route', targetId: 'r1', reason: 'unsafe', note: 'fast traffic' });
  });
});

describe('AddToCollectionModal', () => {
  it('adds to an existing collection, or creates one with the route', async () => {
    const loadMine = vi.fn().mockResolvedValue([
      { id: 'c1', name: 'Gravel', visibility: 'public', route_count: 2, has_route: false },
      { id: 'c2', name: 'Done', visibility: 'private', route_count: 1, has_route: true },
    ]);
    const onAdd = vi.fn().mockResolvedValue(true);
    const onCreate = vi.fn().mockResolvedValue({ id: 'c3', name: 'Shop rides' });
    wrap(<AddToCollectionModal route={{ id: 'r1', name: 'Loop' }} onClose={vi.fn()} loadMine={loadMine} onAdd={onAdd} onCreate={onCreate} />);
    await waitFor(() => expect(screen.getByTestId('rb2-add-to-c1')).toBeInTheDocument());
    expect(screen.getByTestId('rb2-add-to-c2')).toBeDisabled();
    fireEvent.click(screen.getByTestId('rb2-add-to-c1'));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith('c1', 'r1'));
    fireEvent.change(screen.getByTestId('rb2-new-collection-name'), { target: { value: 'Shop rides' } });
    fireEvent.click(screen.getByTestId('rb2-new-collection-create'));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ name: 'Shop rides', visibility: 'public' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith('c3', 'r1'));
  });
});

function collectionsHook(over = {}) {
  return {
    near: [{ id: 'n1', name: 'Boulder classics', curator: 'Bike Shop', route_count: 3, is_owner: false, visibility: 'public', hidden: false, description: null }],
    mine: [],
    open: null,
    loading: false,
    error: null,
    openCollection: vi.fn(),
    save: vi.fn().mockResolvedValue({ id: 'c9' }),
    remove: vi.fn(),
    addRoute: vi.fn(),
    removeRoute: vi.fn(),
    moveRoute: vi.fn(),
    setNote: vi.fn().mockResolvedValue(true),
    loadMine: vi.fn().mockResolvedValue([]),
    ...over,
  } as never;
}

describe('CollectionsView', () => {
  const props = { signedIn: true, onOpenRoute: vi.fn(), onReport: vi.fn(), onAddToCollection: vi.fn(), onGuestPrompt: vi.fn() };

  it('lists collections near here with their curator and opens one', () => {
    const hook = collectionsHook();
    wrap(<CollectionsView {...props} collections={hook} />);
    expect(screen.getByText(/by Bike Shop · 3 routes/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-collection-n1'));
    expect((hook as { openCollection: ReturnType<typeof vi.fn> }).openCollection).toHaveBeenCalledWith('n1');
  });

  it('creates a collection', async () => {
    const hook = collectionsHook();
    wrap(<CollectionsView {...props} collections={hook} />);
    fireEvent.click(screen.getByTestId('rb2-collection-new'));
    fireEvent.change(screen.getByTestId('rb2-collection-name'), { target: { value: 'Coffee rides' } });
    fireEvent.click(screen.getByTestId('rb2-collection-save'));
    await waitFor(() =>
      expect((hook as { save: ReturnType<typeof vi.fn> }).save).toHaveBeenCalledWith({ id: undefined, name: 'Coffee rides', description: null, visibility: 'public' }),
    );
  });

  it('sends a guest to sign up', () => {
    const onGuestPrompt = vi.fn();
    wrap(<CollectionsView {...props} signedIn={false} onGuestPrompt={onGuestPrompt} collections={collectionsHook()} />);
    fireEvent.click(screen.getByTestId('rb2-collection-new'));
    expect(onGuestPrompt).toHaveBeenCalled();
  });

  it('lets the curator reorder, remove and note routes', () => {
    const hook = collectionsHook({
      open: { id: 'c1', name: 'Mine', curator: 'You', is_owner: true, visibility: 'public', route_count: 2, hidden: false, description: 'Best ones', routes: [ROUTE(), ROUTE({ id: 'r2', name: 'Second', note: 'Coffee at the top' })] },
    }) as Record<string, ReturnType<typeof vi.fn>>;
    wrap(<CollectionsView {...props} collections={hook as never} />);
    expect(screen.getByText('Coffee at the top')).toBeInTheDocument();
    fireEvent.click(screen.getAllByLabelText('Move up')[1]);
    expect(hook.moveRoute).toHaveBeenCalledWith('c1', 'r2', 'up');
    fireEvent.click(screen.getAllByLabelText('Remove from collection')[0]);
    expect(hook.removeRoute).toHaveBeenCalledWith('c1', 'r1');
    expect(screen.getByTestId('rb2-collection-copy-link')).toBeInTheDocument();
  });
});

describe('DiscoverHub', () => {
  it('switches tabs and gates guests', async () => {
    const onTab = vi.fn();
    const onGuestPrompt = vi.fn();
    const discovery = { routes: [ROUTE()], status: 'ready', error: null, filters: FILTERS, setFilters: vi.fn(), refresh: vi.fn() } as never;
    wrap(
      <DiscoverHub
        tab="near"
        onTab={onTab}
        discovery={discovery}
        collections={collectionsHook()}
        own={{ routes: [], targetKm: null, onPick: vi.fn() }}
        signedIn={false}
        comfortLevel={3}
        hasPlace
        onOpenPublic={vi.fn()}
        onGuestPrompt={onGuestPrompt}
      />,
    );
    fireEvent.click(screen.getByText('Your routes'));
    expect(onTab).toHaveBeenCalledWith('mine');
    fireEvent.click(screen.getByTestId('rb2-public-route-menu-r1'));
    fireEvent.click(await screen.findByText('Report'));
    expect(onGuestPrompt).toHaveBeenCalledWith('report');
  });
});
