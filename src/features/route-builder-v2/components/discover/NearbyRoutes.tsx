/**
 * NearbyRoutes — Discover's "Near here" tab: public routes other riders
 * shared, ranked by comfort at the rider's level and fit to the filters.
 */
import { Box, Group, Loader, NumberInput, SegmentedControl, Text } from '@mantine/core';
import { RB2, RB2_FONT } from '../brand';
import { PublicRouteRow } from './PublicRouteRow';
import type { DiscoveredRoute } from '../../../../utils/discoveryApi';
import type { DiscoveryFilters } from '../../discover/useDiscovery';

export const NEARBY_COPY = {
  empty: 'No public routes near here yet. Routes appear when riders share them as Public.',
  noPlace: 'Move the map or set a start to see public routes near it.',
  error: 'Couldn’t load public routes. Try again in a moment.',
} as const;

export interface NearbyRoutesProps {
  routes: DiscoveredRoute[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  filters: DiscoveryFilters;
  onFilters: (patch: Partial<DiscoveryFilters>) => void;
  comfortLevel: number;
  hasPlace: boolean;
  isImperial?: boolean;
  isRun?: boolean;
  onOpen: (id: string) => void;
  onHover?: (route: DiscoveredRoute | null) => void;
  onAddToCollection: (route: DiscoveredRoute) => void;
  onReport: (route: DiscoveredRoute) => void;
}

const label = { fontFamily: RB2_FONT.mono, fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase' as const, color: RB2.textTertiary };

export function NearbyRoutes({
  routes,
  status,
  filters,
  onFilters,
  comfortLevel,
  hasPlace,
  isImperial = false,
  isRun = false,
  onOpen,
  onHover,
  onAddToCollection,
  onReport,
}: NearbyRoutesProps) {
  const toKm = (v: number) => (isImperial ? v / 0.621371 : v);
  const fromKm = (v: number | null) => (v == null ? '' : Math.round(isImperial ? v * 0.621371 : v));
  return (
    <Box data-testid="rb2-discover-nearby" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Box style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <Group gap={8} wrap="nowrap" align="flex-end">
          <NumberInput
            label={`Distance (${isImperial ? 'mi' : 'km'})`}
            placeholder="Any"
            size="xs"
            min={1}
            max={1000}
            value={fromKm(filters.target_km)}
            onChange={(v) => onFilters({ target_km: typeof v === 'number' && v > 0 ? Math.round(toKm(v)) : null })}
            style={{ width: 110 }}
            data-testid="rb2-discover-distance"
          />
          {!isRun && (
            <Text style={{ ...label, paddingBottom: 6 }} data-testid="rb2-discover-level">
              At Comfort {comfortLevel}
            </Text>
          )}
        </Group>
        <SegmentedControl
          size="xs"
          fullWidth
          value={filters.surface}
          onChange={(v) => onFilters({ surface: v as DiscoveryFilters['surface'] })}
          data={[
            { value: 'any', label: 'Any surface' },
            { value: 'paved', label: 'Paved' },
            { value: 'gravel', label: isRun ? 'Trail' : 'Gravel' },
          ]}
          data-testid="rb2-discover-surface"
        />
        <SegmentedControl
          size="xs"
          fullWidth
          value={filters.climb}
          onChange={(v) => onFilters({ climb: v as DiscoveryFilters['climb'] })}
          data={[
            { value: 'any', label: 'Any climbing' },
            { value: 'flat', label: 'Flat' },
            { value: 'rolling', label: 'Rolling' },
            { value: 'hilly', label: 'Hilly' },
          ]}
          data-testid="rb2-discover-climb"
        />
      </Box>

      {!hasPlace ? (
        <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textTertiary }}>{NEARBY_COPY.noPlace}</Text>
      ) : status === 'loading' && routes.length === 0 ? (
        <Group justify="center" py="md">
          <Loader size="sm" />
        </Group>
      ) : status === 'error' ? (
        <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.coral }}>{NEARBY_COPY.error}</Text>
      ) : routes.length === 0 ? (
        <Text data-testid="rb2-discover-empty" style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textTertiary }}>
          {NEARBY_COPY.empty}
        </Text>
      ) : (
        <Box style={{ display: 'flex', flexDirection: 'column', gap: 4, opacity: status === 'loading' ? 0.6 : 1 }}>
          {routes.map((r) => (
            <PublicRouteRow
              key={r.id}
              route={r}
              isImperial={isImperial}
              onOpen={onOpen}
              onHover={onHover}
              onAddToCollection={onAddToCollection}
              onReport={onReport}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

export default NearbyRoutes;
