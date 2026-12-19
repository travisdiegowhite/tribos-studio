/**
 * DesktopRouteSummary — the route in one line at the right end of the
 * desktop edit bar: distance · climbing · time, the comfort check, Save.
 *
 * It replaced a 230px-tall stats card pinned over the top-left of the map
 * (2026-12). The numbers a rider checks while editing stay in view; the
 * rest (quiet roads, bike lanes, surface, the AI limits checklist) opens
 * from the stats, and the comfort strip from its chip, below the bar.
 */

import { Box, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { CaretDown, Check, FloppyDisk, Warning } from '@phosphor-icons/react';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';
import {
  formatDistanceCompact,
  formatDuration,
  formatElevationCompact,
  formatPace,
  type RouteStats,
  type TargetStatus,
} from './StatsOverlay';
import { COMFORT_TONE_COLORS } from '../../../utils/mapPalette';
import type { ComfortValidation } from '../../../utils/comfortValidator';
import { flaggedSummary, withinLine } from '../../../components/comfort/comfortStripCopy';

const HEIGHT = 36;

export interface DesktopRouteSummaryProps {
  stats: RouteStats;
  isImperial?: boolean;
  sport?: 'cycling' | 'running';
  /** The full stats card below the bar is open. */
  detailsOpen: boolean;
  onToggleDetails: () => void;
  /** How far the route is from what the rider asked for. */
  targetStatus?: TargetStatus | null;
  onFixTarget?: () => void;
  /** Omit for routes with no comfort check (runs). */
  comfort?: { validation: ComfortValidation | null; loading: boolean } | null;
  comfortOpen?: boolean;
  onToggleComfort?: () => void;
  onSave: () => void;
  saveState: 'saved' | 'unsaved' | 'saving';
  /** The basemap is dark (Dark, Satellite): the ink edge would vanish into it. */
  onDarkMap?: boolean;
}

/** "82% · 2 above" — the comfort check in a chip's width. */
export function comfortChipText(comfort: { validation: ComfortValidation | null; loading: boolean }): string {
  const v = comfort.validation;
  if (!v) return comfort.loading ? 'Checking…' : 'No data';
  const flagged = v.flaggedStretches.length;
  return `${Math.round(v.withinPct)}%${flagged > 0 ? ` · ${flagged} above` : ''}`;
}

function comfortChipLabel(comfort: { validation: ComfortValidation | null; loading: boolean }): string {
  const v = comfort.validation;
  if (!v) {
    return comfort.loading
      ? 'Comfort check: checking the roads'
      : 'Comfort check: not enough road data';
  }
  return `Comfort check: ${withinLine(v.withinPct, v.level)}. ${flaggedSummary(v.flaggedStretches.length)}`;
}

const label: React.CSSProperties = {
  fontFamily: RB2_FONT.mono,
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: '0.04em',
  whiteSpace: 'nowrap',
  color: 'inherit',
};

function Rule() {
  return <Box aria-hidden style={{ width: 1, alignSelf: 'stretch', backgroundColor: RB2_ROLE.ink, flexShrink: 0 }} />;
}

export function DesktopRouteSummary({
  stats,
  isImperial = false,
  sport = 'cycling',
  detailsOpen,
  onToggleDetails,
  targetStatus = null,
  onFixTarget,
  comfort = null,
  comfortOpen = false,
  onToggleComfort,
  onSave,
  saveState,
  onDarkMap = false,
}: DesktopRouteSummaryProps) {
  const parts = [
    formatDistanceCompact(stats.distance_km, isImperial),
    formatElevationCompact(stats.elevation_gain_m, isImperial),
    formatDuration(stats.duration_s),
  ];
  if (sport === 'running') parts.push(formatPace(stats.distance_km, stats.duration_s, isImperial));
  const flagged = comfort?.validation ? comfort.validation.flaggedStretches.length : 0;
  const comfortTone = !comfort?.validation ? 'unknown' : flagged > 0 ? 'flagged' : 'within';

  return (
    <Box
      data-testid="rb2-desktop-summary"
      style={{
        display: 'flex',
        alignItems: 'stretch',
        minWidth: 0,
        maxWidth: '100%',
        height: HEIGHT,
        backgroundColor: RB2.cardBg,
        border: onDarkMap ? '1px solid #FFFFFF' : RB2_ROLE.edge,
        pointerEvents: 'auto',
      }}
    >
      <UnstyledButton
        data-testid="rb2-desktop-stats"
        aria-expanded={detailsOpen}
        aria-label={`Route: ${parts.join(', ')}. ${detailsOpen ? 'Hide' : 'Show'} route details`}
        onClick={onToggleDetails}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '0 10px',
          minWidth: 0,
          // The route in numbers: an ink block, so it stands out on any map.
          color: RB2_ROLE.onInk,
          backgroundColor: detailsOpen ? RB2.tealHover : RB2_ROLE.ink,
        }}
      >
        <Text component="span" style={{ ...label, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {parts.join(' · ')}
        </Text>
        <CaretDown
          size={12}
          style={{ flexShrink: 0, transform: detailsOpen ? 'rotate(180deg)' : undefined }}
        />
      </UnstyledButton>

      {targetStatus && (
        <>
          <Rule />
          <Tooltip label={onFixTarget ? 'Ask the coach to fix it' : targetStatus.label} withinPortal>
            <UnstyledButton
              data-testid="rb2-desktop-target"
              component={onFixTarget ? 'button' : 'div'}
              onClick={onFixTarget}
              aria-label={onFixTarget ? `${targetStatus.label}. Ask the coach to fix it.` : targetStatus.label}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                padding: '0 10px',
                color: RB2.coral,
                cursor: onFixTarget ? 'pointer' : 'default',
              }}
            >
              <Warning size={13} weight="bold" />
              <Text component="span" style={{ ...label, fontSize: 11 }}>
                {targetStatus.label}
              </Text>
            </UnstyledButton>
          </Tooltip>
        </>
      )}

      {comfort && onToggleComfort && (
        <>
          <Rule />
          <UnstyledButton
            data-testid="rb2-desktop-comfort"
            data-tone={comfortTone}
            aria-expanded={comfortOpen}
            aria-label={comfortChipLabel(comfort)}
            onClick={onToggleComfort}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '0 10px',
              color: RB2.textPrimary,
              backgroundColor: comfortOpen ? RB2.bgSecondary : undefined,
            }}
          >
            <Box
              aria-hidden
              style={{ width: 10, height: 10, flexShrink: 0, backgroundColor: COMFORT_TONE_COLORS[comfortTone] }}
            />
            <Text component="span" style={{ ...label, fontSize: 11, textTransform: 'uppercase' }}>
              {/* The level it's checked at: the chip opens the card that changes it. */}
              {comfort.validation ? `Comfort ${comfort.validation.level}` : 'Comfort'}
            </Text>
            <Text component="span" style={label}>
              {comfortChipText(comfort)}
            </Text>
          </UnstyledButton>
        </>
      )}

      <Rule />
      <UnstyledButton
        data-testid="rb2-desktop-save"
        onClick={saveState === 'saving' ? undefined : onSave}
        disabled={saveState === 'saving'}
        aria-label={saveState === 'saved' ? 'Route saved' : saveState === 'saving' ? 'Saving route' : 'Save route'}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          padding: '0 12px',
          flexShrink: 0,
          // Save is the call to action: magenta while there's something to save.
          backgroundColor: saveState === 'unsaved' ? RB2_ROLE.signal : undefined,
          color: saveState === 'unsaved' ? RB2_ROLE.onSignal : RB2.textTertiary,
          cursor: saveState === 'saving' ? 'default' : 'pointer',
        }}
      >
        {saveState === 'saving' ? (
          <Text component="span" style={{ ...label, textTransform: 'uppercase' }}>
            Saving…
          </Text>
        ) : saveState === 'saved' ? (
          <>
            <Text component="span" style={{ ...label, textTransform: 'uppercase' }}>
              Saved
            </Text>
            <Check size={13} />
          </>
        ) : (
          <>
            <FloppyDisk size={14} />
            <Text component="span" style={{ ...label, textTransform: 'uppercase' }}>
              Save
            </Text>
          </>
        )}
      </UnstyledButton>
    </Box>
  );
}

export default DesktopRouteSummary;
