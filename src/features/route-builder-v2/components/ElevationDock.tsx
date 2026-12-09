/**
 * ElevationDock — Route Builder 2.0 bottom elevation dock.
 *
 * Houses the ElevationPanel as a collapsible bottom row of the map column
 * (replaces the old absolute bottom strip that overlapped the controls).
 * Collapsed shows a one-line bar: the climbing total and the route's
 * silhouette. Expanded shows a slim caret strip over the chart
 * (ElevationPanel renders its own "Elevation" header + gain). Forwards the
 * chart→map scrubber callback unchanged.
 *
 * Sized to the window (2026-12): the dock was 331px tall at every size, half
 * the map on a 730px laptop. The chart now scales with the window height
 * (CHART_MIN_PX–CHART_MAX_PX), and the climbs list sits beside the chart on
 * a wide dock or behind a "Climbs (N)" toggle on a narrow one. The page
 * starts it collapsed on short windows.
 */

import { useEffect, useRef, useState } from 'react';
import { Box, Text, UnstyledButton } from '@mantine/core';
import { useViewportSize } from '@mantine/hooks';
import { CaretDown, CaretUp, Path } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { ElevationPanel, profileGainM } from './ElevationPanel';
import { ElevationSparkline } from './ElevationSparkline';
import { convertDistance } from '../../../utils/units.jsx';
import type { ElevationPoint } from '../../../hooks/route-builder';
import type { WorkoutCue } from '../overlay/intervalOverlay';

export interface ElevationDockProps {
  profile: ElevationPoint[] | null;
  collapsed: boolean;
  onCollapsedChange: (next: boolean) => void;
  onHoverKm?: (km: number | null) => void;
  isImperial?: boolean;
  cues?: WorkoutCue[] | null;
  onSelectClimb?: (start_km: number, end_km: number) => void;
  onSelectRange?: (start_km: number, end_km: number) => void;
  onInspectKm?: (km: number) => void;
  bands?: import('./ElevationPanel').ChartBand[] | null;
}

export const CHART_MIN_PX = 96;
export const CHART_MAX_PX = 160;
/** A dock at least this wide lists the climbs beside the chart. */
export const SIDE_CLIMBS_MIN_PX = 900;

/** Chart height for a window this tall: about a sixth of it, within limits. */
export function chartHeightForWindow(windowHeight: number): number {
  if (!(windowHeight > 0)) return 112;
  return Math.max(CHART_MIN_PX, Math.min(CHART_MAX_PX, Math.round(windowHeight * 0.16)));
}

export function ElevationDock({
  profile,
  collapsed,
  onCollapsedChange,
  onHoverKm,
  isImperial = false,
  cues = null,
  onSelectClimb,
  onSelectRange,
  onInspectKm,
  bands,
}: ElevationDockProps) {
  const { height: windowHeight } = useViewportSize();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const hasProfile = !!profile && profile.length >= 2;
  // Re-attach whenever the box is (re)rendered: it isn't there until the
  // profile arrives, and collapsing swaps it.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => setWidth(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed, hasProfile]);

  if (!hasProfile) return null;

  if (collapsed) {
    const gainM = profileGainM(profile);
    const gain = isImperial
      ? `${Math.round(convertDistance.mToFt(gainM) as number)} ft`
      : `${Math.round(gainM)} m`;
    return (
      <Box
        ref={boxRef}
        data-testid="rb2-elevation-dock"
        data-collapsed
        style={{ backgroundColor: RB2.cardBg, borderTop: `1px solid ${RB2.border}` }}
      >
        <UnstyledButton
          data-testid="rb2-elevation-dock-toggle"
          onClick={() => onCollapsedChange(false)}
          aria-expanded={false}
          aria-label={`Expand elevation profile (${gain} of climbing)`}
          style={{
            width: '100%',
            height: 32,
            padding: '0 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <Box style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <Path size={14} color={RB2.textTertiary} />
            <Text
              style={{
                fontFamily: RB2_FONT.mono,
                fontSize: 10,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                color: RB2.textTertiary,
              }}
            >
              Elevation
            </Text>
            <Text
              data-testid="rb2-elevation-dock-gain"
              style={{ fontFamily: RB2_FONT.mono, fontSize: 11, fontWeight: 700, color: RB2.textPrimary }}
            >
              ↑ {gain}
            </Text>
          </Box>
          {/* Where the climbing is, start to finish, without opening the chart. */}
          <Box style={{ flex: 1, minWidth: 0 }}>
            <ElevationSparkline profile={profile} height={18} />
          </Box>
          <CaretUp size={14} color={RB2.textTertiary} style={{ flexShrink: 0 }} />
        </UnstyledButton>
      </Box>
    );
  }

  return (
    <Box
      ref={boxRef}
      data-testid="rb2-elevation-dock"
      style={{ backgroundColor: RB2.cardBg, borderTop: `1px solid ${RB2.border}` }}
    >
      <Box style={{ padding: '8px 12px' }}>
        <ElevationPanel
          headerAction={
            // In the chart's header row: it was an 18 px strip above the chart
            // with its chevron at the far right (desktop audit, finding 15).
            <UnstyledButton
              data-testid="rb2-elevation-dock-toggle"
              onClick={() => onCollapsedChange(true)}
              aria-expanded={true}
              aria-label="Collapse elevation profile"
              style={{
                width: 28,
                height: 28,
                margin: '-6px -6px -6px 0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <CaretDown size={14} color={RB2.textTertiary} />
            </UnstyledButton>
          }
          profile={profile}
          fillWidth
          onHoverKm={onHoverKm}
          isImperial={isImperial}
          cues={cues}
          onSelectClimb={onSelectClimb}
          onSelectRange={onSelectRange}
          onInspectKm={onInspectKm}
          bands={bands}
          chartHeightPx={chartHeightForWindow(windowHeight)}
          climbsLayout={width >= SIDE_CLIMBS_MIN_PX ? 'side' : 'toggle'}
        />
      </Box>
    </Box>
  );
}

export default ElevationDock;
