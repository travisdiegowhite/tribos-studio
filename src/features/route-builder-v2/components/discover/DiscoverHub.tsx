/**
 * DiscoverHub — the Discover rail item (Phase 3 item 6): public routes near
 * here, the rider's own routes ranked by today's target, and collections.
 */
import { useState } from 'react';
import { Box, SegmentedControl } from '@mantine/core';
import { DiscoverPanel, type DiscoverPanelProps } from '../DiscoverPanel';
import { NearbyRoutes } from './NearbyRoutes';
import { CollectionsView } from './CollectionsView';
import { ReportModal, type ReportTarget } from './ReportModal';
import { AddToCollectionModal } from './AddToCollectionModal';
import type { DiscoveredRoute } from '../../../../utils/discoveryApi';
import type { UseDiscoveryReturn } from '../../discover/useDiscovery';
import type { UseCollectionsReturn } from '../../discover/useCollections';

export type DiscoverTab = 'near' | 'mine' | 'collections';

export interface DiscoverHubProps {
  tab: DiscoverTab;
  onTab: (tab: DiscoverTab) => void;
  discovery: UseDiscoveryReturn;
  collections: UseCollectionsReturn;
  /** The existing "Your routes" list. */
  own: Omit<DiscoverPanelProps, 'isImperial'>;
  signedIn: boolean;
  comfortLevel: number;
  hasPlace: boolean;
  isImperial?: boolean;
  isRun?: boolean;
  /** Open a public route as an unsaved copy. */
  onOpenPublic: (id: string) => void;
  onHover?: (route: DiscoveredRoute | null) => void;
  /** A guest tried to curate or report. */
  onGuestPrompt: (action: 'collect' | 'report') => void;
  copyLink?: (url: string) => Promise<void> | void;
}

export function DiscoverHub({
  tab,
  onTab,
  discovery,
  collections,
  own,
  signedIn,
  comfortLevel,
  hasPlace,
  isImperial = false,
  isRun = false,
  onOpenPublic,
  onHover,
  onGuestPrompt,
  copyLink,
}: DiscoverHubProps) {
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [collectRoute, setCollectRoute] = useState<{ id: string; name: string } | null>(null);

  const report = (t: ReportTarget) => (signedIn ? setReportTarget(t) : onGuestPrompt('report'));
  const collect = (r: { id: string; name?: string }) =>
    signedIn ? setCollectRoute({ id: r.id, name: r.name || 'Untitled Route' }) : onGuestPrompt('collect');

  return (
    <Box data-testid="rb2-discover-hub" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <SegmentedControl
        size="xs"
        fullWidth
        value={tab}
        onChange={(v) => onTab(v as DiscoverTab)}
        data={[
          { value: 'near', label: 'Near here' },
          { value: 'mine', label: 'Your routes' },
          { value: 'collections', label: 'Collections' },
        ]}
        data-testid="rb2-discover-tabs"
      />
      {tab === 'near' && (
        <NearbyRoutes
          routes={discovery.routes}
          status={discovery.status}
          filters={discovery.filters}
          onFilters={discovery.setFilters}
          comfortLevel={comfortLevel}
          hasPlace={hasPlace}
          isImperial={isImperial}
          isRun={isRun}
          onOpen={onOpenPublic}
          onHover={onHover}
          onAddToCollection={collect}
          onReport={(r) => report({ kind: 'route', id: r.id, name: r.name || 'Untitled Route' })}
        />
      )}
      {tab === 'mine' && <DiscoverPanel {...own} isImperial={isImperial} />}
      {tab === 'collections' && (
        <CollectionsView
          collections={collections}
          signedIn={signedIn}
          isImperial={isImperial}
          onOpenRoute={onOpenPublic}
          onHover={onHover}
          onReport={report}
          onAddToCollection={collect}
          onGuestPrompt={() => onGuestPrompt('collect')}
          copyLink={copyLink}
        />
      )}
      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
      <AddToCollectionModal
        route={collectRoute}
        onClose={() => setCollectRoute(null)}
        loadMine={collections.loadMine}
        onAdd={collections.addRoute}
        onCreate={collections.save}
        error={collections.error}
      />
    </Box>
  );
}

export default DiscoverHub;
