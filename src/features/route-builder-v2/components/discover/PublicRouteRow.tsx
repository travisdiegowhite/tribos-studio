/**
 * PublicRouteRow — one public route in Discover or a collection: thumbnail,
 * name, distance and climbing, the comfort check at the rider's level, fit
 * to what they asked, how far away it starts, and a menu (add to
 * collection, report). Names and notes are riders' text: rendered as text.
 */
import { ActionIcon, Box, Group, Menu, Text, UnstyledButton } from '@mantine/core';
import { DotsThree } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { RB2, RB2_FONT } from '../brand';
import { RouteThumb } from './RouteThumb';
import { comfortChipText } from '../../../../utils/comfortSummary';
import type { DiscoveredRoute } from '../../../../utils/discoveryApi';

const FIT_LABEL = { great: 'Great fit', good: 'Good fit', far: 'Off target' } as const;

export function distanceText(km: number | null | undefined, isImperial: boolean): string {
  if (km == null) return '—';
  return isImperial ? `${Math.round(km * 0.621371)} mi` : `${km.toFixed(km < 10 ? 1 : 0)} km`;
}

function climbText(m: number | null | undefined, isImperial: boolean): string {
  if (m == null) return '';
  return isImperial ? ` · ↑ ${Math.round(m * 3.28084).toLocaleString()} ft` : ` · ↑ ${Math.round(m).toLocaleString()} m`;
}

const chip = (color: string) => ({
  fontFamily: RB2_FONT.mono,
  fontSize: 9,
  letterSpacing: '0.06em',
  textTransform: 'uppercase' as const,
  color,
  border: `1px solid ${color}`,
  padding: '0 4px',
  lineHeight: '16px',
});

export interface PublicRouteRowProps {
  route: DiscoveredRoute;
  isImperial?: boolean;
  onOpen: (id: string) => void;
  onHover?: (route: DiscoveredRoute | null) => void;
  onAddToCollection?: (route: DiscoveredRoute) => void;
  onReport?: (route: DiscoveredRoute) => void;
  /** Extra controls (a curator's reorder/remove). */
  actions?: ReactNode;
}

export function PublicRouteRow({ route, isImperial = false, onOpen, onHover, onAddToCollection, onReport, actions }: PublicRouteRowProps) {
  const comfortColor = !route.comfort ? RB2.textTertiary : route.comfort.passes ? '#006DA8' : RB2.coral;
  return (
    <Box
      data-testid={`rb2-public-route-${route.id}`}
      onMouseEnter={() => onHover?.(route)}
      onMouseLeave={() => onHover?.(null)}
      style={{ border: `1px solid ${RB2.border}`, backgroundColor: RB2.cardBg, display: 'flex', alignItems: 'stretch' }}
    >
      <UnstyledButton
        data-testid={`rb2-public-route-open-${route.id}`}
        onClick={() => onOpen(route.id)}
        style={{ flex: 1, minWidth: 0, padding: '8px 10px', display: 'flex', gap: 10, alignItems: 'center' }}
        aria-label={`Open ${route.name || 'route'}`}
      >
        <RouteThumb polyline={route.thumb_polyline} />
        <Box style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 600, color: RB2.textPrimary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {route.name || 'Untitled Route'}
          </Text>
          <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textTertiary }}>
            {distanceText(route.distance_km, isImperial)}
            {climbText(route.elevation_gain_m, isImperial)}
            {route.distance_away_km != null ? ` · ${distanceText(route.distance_away_km, isImperial)} away` : ''}
          </Text>
          <Group gap={4} wrap="wrap">
            <span style={chip(comfortColor)} data-testid="rb2-public-route-comfort">{comfortChipText(route.comfort)}</span>
            {route.fit && <span style={chip(route.fit === 'far' ? RB2.textTertiary : RB2.textPrimary)}>{FIT_LABEL[route.fit]}</span>}
            {route.surface && route.surface !== 'paved' && <span style={chip(RB2.textSecondary)}>{route.surface}</span>}
            {route.listed === false && <span style={chip(RB2.coral)}>Not public yet</span>}
          </Group>
          {route.note && (
            <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, fontStyle: 'italic' }}>
              {route.note}
            </Text>
          )}
        </Box>
      </UnstyledButton>
      {actions}
      {(onAddToCollection || onReport) && (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon variant="subtle" color="dark" aria-label="More" data-testid={`rb2-public-route-menu-${route.id}`} style={{ alignSelf: 'center', marginRight: 4 }}>
              <DotsThree size={16} weight="bold" />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            {onAddToCollection && <Menu.Item onClick={() => onAddToCollection(route)}>Add to collection</Menu.Item>}
            {onReport && <Menu.Item onClick={() => onReport(route)}>Report</Menu.Item>}
          </Menu.Dropdown>
        </Menu>
      )}
    </Box>
  );
}

export default PublicRouteRow;
