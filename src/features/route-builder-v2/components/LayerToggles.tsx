/**
 * LayerToggles — Route Builder 2.0 map layer toggle panel.
 *
 * Toggles: surface, traffic stress, gradient, wind, POI, bike infra, familiar
 * segments (and intervals when a workout is attached), and street imagery
 * when a Mapillary token is configured.
 * POI dispatches through useRouteAnalysis.togglePOILayer. The other
 * four are local UI state owned by the page (passed in as props).
 */

import { useState, useCallback } from 'react';
import { Box, Text, Switch, Tooltip, UnstyledButton } from '@mantine/core';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { trackRb2 } from '../telemetry/trackRb2';
import type { POILayer } from '../../../hooks/route-builder';
import { mapillaryEnabled } from '../../../utils/mapillary';

export interface LayerVisibilityState {
  surface: boolean;
  stress: boolean;
  gradient: boolean;
  wind: boolean;
  poi: boolean;
  bikeInfra: boolean;
  familiar: boolean;
  intervals: boolean;
  /** Mapillary street-level photos; the toggle only shows with a token. */
  imagery: boolean;
}

export interface LayerTogglesProps {
  visibility: LayerVisibilityState;
  onToggle: (key: keyof LayerVisibilityState, next: boolean) => void;
  onPoiLayerToggle: (layer: POILayer) => void;
  activePoiLayers: POILayer[];
  isMobile?: boolean;
  /**
   * Whether the switch list starts open. Defaults to open on desktop and
   * collapsed on mobile. The desktop rail flyout passes `isMobile` for its
   * compact styling but is opened on purpose, so it sets this to true —
   * otherwise the rider meets a second collapsed "Layers" header and never
   * sees the switches.
   */
  defaultExpanded?: boolean;
  /**
   * Inside a container already titled "Layers" (the phone sheet): no
   * collapsible header of its own, the switches always showing.
   */
  hideHeader?: boolean;
  /**
   * The rider has synced rides (any provider), so the familiar-roads overlay
   * has something to show. It used to be `hasStravaConnection`, hard-coded
   * false, which left the toggle permanently disabled.
   */
  hasRideHistory?: boolean;
  /** Signed-out visitor: the familiar-roads overlay needs an account. */
  isGuest?: boolean;
  /** When true, an "Intervals" toggle is shown (a workout is attached). */
  hasWorkout?: boolean;
  /** 'running' hides the bike-only toggles (traffic stress, bike infra, bike shops). */
  sport?: 'cycling' | 'running';
}

const POI_LAYERS: Array<{ id: POILayer; label: string }> = [
  { id: 'coffee', label: 'Coffee' },
  { id: 'water', label: 'Water' },
  { id: 'food', label: 'Food' },
  { id: 'groceries', label: 'Groceries' },
  { id: 'lodging', label: 'Lodging' },
  { id: 'camping', label: 'Camping' },
  { id: 'repair_station', label: 'Repair station' },
  { id: 'bike_shop', label: 'Bike Shop' },
  { id: 'restroom', label: 'Restroom' },
  { id: 'viewpoint', label: 'Viewpoint' },
];

/** Tooltip for the Familiar Segments toggle, by whether it can be used. */
export function familiarHint(hasRideHistory: boolean, isGuest: boolean): string {
  if (hasRideHistory) return 'Roads you have ridden before';
  if (isGuest) return 'Sign in to see roads you’ve ridden';
  return 'Sync your rides to see roads you’ve ridden';
}

export function LayerToggles({
  visibility,
  onToggle,
  onPoiLayerToggle,
  activePoiLayers,
  isMobile = false,
  defaultExpanded,
  hideHeader = false,
  hasRideHistory = false,
  isGuest = false,
  hasWorkout = false,
  sport = 'cycling',
}: LayerTogglesProps) {
  const isRun = sport === 'running';
  const poiLayers = isRun
    ? POI_LAYERS.filter((p) => p.id !== 'bike_shop' && p.id !== 'repair_station')
    : POI_LAYERS;
  const [expandedState, setExpanded] = useState(defaultExpanded ?? !isMobile);
  const expanded = hideHeader || expandedState;

  const toggle = useCallback(
    (key: keyof LayerVisibilityState, next: boolean) => {
      onToggle(key, next);
      trackRb2('layer_toggled', { layer: key, state: next ? 'shown' : 'hidden' });
    },
    [onToggle],
  );

  return (
    <Box
      data-testid="rb2-layer-toggles"
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        borderRadius: 0,
        width: isMobile ? '100%' : 320,
        boxShadow: RB2.shadowCard,
      }}
    >
      {!hideHeader && (
        <UnstyledButton
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          style={{
            width: '100%',
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Text
            style={{
              fontFamily: RB2_FONT.mono,
              fontSize: 11,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: RB2.textSecondary,
              fontWeight: 600,
            }}
          >
            Layers
          </Text>
          {expanded ? (
            <CaretDown size={14} color={RB2.textTertiary} />
          ) : (
            <CaretRight size={14} color={RB2.textTertiary} />
          )}
        </UnstyledButton>
      )}

      {expanded && (
        <Box
          style={{
            padding: hideHeader ? '4px 14px 12px' : '0 14px 12px',
            borderTop: hideHeader ? undefined : `1px solid ${RB2.border}`,
          }}
        >
          <ToggleRow
            label="Surface"
            checked={visibility.surface}
            onChange={(v) => toggle('surface', v)}
          />
          {!isRun && (
            <Tooltip
              label="How stressful each road is for cycling, from OSM speed, lane and bike-lane data"
              withinPortal
            >
              <Box>
                <ToggleRow
                  label="Traffic Stress"
                  checked={visibility.stress}
                  onChange={(v) => toggle('stress', v)}
                />
              </Box>
            </Tooltip>
          )}
          <ToggleRow
            label="Gradient"
            checked={visibility.gradient}
            onChange={(v) => toggle('gradient', v)}
          />
          {hasWorkout && (
            <Tooltip label="Color the route by the attached workout's intervals" withinPortal>
              <Box>
                <ToggleRow
                  label="Intervals"
                  checked={visibility.intervals}
                  onChange={(v) => toggle('intervals', v)}
                />
              </Box>
            </Tooltip>
          )}
          <Tooltip label="Wind direction and head/tail/cross along the route" withinPortal>
            <Box>
              <ToggleRow
                label="Wind"
                checked={visibility.wind}
                onChange={(v) => toggle('wind', v)}
              />
            </Box>
          </Tooltip>
          {!isRun && (
            <ToggleRow
              label="Bike Infrastructure"
              checked={visibility.bikeInfra}
              onChange={(v) => toggle('bikeInfra', v)}
            />
          )}
          <Tooltip
            label={familiarHint(hasRideHistory, isGuest)}
            disabled={false}
            withinPortal
          >
            <Box>
              <ToggleRow
                label="Familiar Segments"
                checked={visibility.familiar}
                onChange={(v) => toggle('familiar', v)}
                disabled={!hasRideHistory}
              />
            </Box>
          </Tooltip>

          {mapillaryEnabled() && (
            <Tooltip label="Street-level photos from Mapillary. Zoom in and click a dot to see one." withinPortal>
              <Box>
                <ToggleRow
                  label="Street Imagery"
                  checked={visibility.imagery}
                  onChange={(v) => toggle('imagery', v)}
                />
              </Box>
            </Tooltip>
          )}

          <Box style={{ marginTop: 10 }}>
            <ToggleRow
              label="POIs along route"
              checked={visibility.poi}
              onChange={(v) => toggle('poi', v)}
            />
            {visibility.poi && (
              <Box style={{ paddingLeft: 12, marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {poiLayers.map((p) => {
                  const active = activePoiLayers.includes(p.id);
                  return (
                    <UnstyledButton
                      key={p.id}
                      onClick={() => onPoiLayerToggle(p.id)}
                      style={{
                        padding: '4px 8px',
                        border: `1px solid ${active ? RB2.teal : RB2.border}`,
                        backgroundColor: active ? RB2.teal : RB2.cardBg,
                        color: active ? RB2.textInverse : RB2.textSecondary,
                        fontFamily: RB2_FONT.mono,
                        fontSize: 11,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                      }}
                    >
                      {p.label}
                    </UnstyledButton>
                  );
                })}
              </Box>
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Box
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 0',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          fontFamily: RB2_FONT.body,
          fontSize: 13,
          color: RB2.textPrimary,
        }}
      >
        {label}
      </Text>
      <Switch
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
        disabled={disabled}
        color="teal"
        size="sm"
        styles={{
          track: { borderRadius: 0 },
          thumb: { borderRadius: 0 },
        }}
      />
    </Box>
  );
}

export default LayerToggles;
