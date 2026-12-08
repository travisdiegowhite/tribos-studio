/**
 * MobileRoutePeek — the one-line route summary in the mobile bottom bar.
 *
 * Replaces the stats card that sat over the top of the map on phones
 * (164px for a ride). With a route: distance · climbing · time (· pace for a
 * run) on one line, the route's name — or how far it is from the rider's
 * target — beneath, and Save. Tapping the summary opens the route's details,
 * where the full stats card lives. Before there is a route it says how to
 * start and offers the planner.
 *
 * Once the route has an elevation profile, a thin silhouette of it runs the
 * full width under that row, start to finish, so the climbing is readable
 * at a glance. The bar is then MOBILE_PEEK_PROFILE_HEIGHT tall instead of
 * MOBILE_PEEK_HEIGHT; the page sizes the bar with `peekHasProfile`.
 */

import { Box, Text, UnstyledButton } from '@mantine/core';
import { CaretUp, Check, FloppyDisk, Sparkle, Warning } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { ElevationSparkline, sparklinePaths, type SparklinePoint } from './ElevationSparkline';
import {
  formatDistanceCompact,
  formatDuration,
  formatElevationCompact,
  formatPace,
  type RouteStats,
  type TargetStatus,
} from './StatsOverlay';

export interface MobileRoutePeekProps {
  /** Null (or zero distance) means there's no route yet. */
  stats: RouteStats | null;
  routeName?: string;
  isImperial?: boolean;
  sport?: 'cycling' | 'running';
  saveState?: 'saved' | 'unsaved' | 'saving';
  onSave?: () => void;
  targetStatus?: TargetStatus | null;
  onOpenDetails: () => void;
  /** Opens the route planner (the Build sheet). */
  onPlan: () => void;
  /** The route's elevation profile, for the sparkline. Null draws none. */
  profile?: readonly SparklinePoint[] | null;
}

/** Height of the elevation strip under the stats row. */
export const PEEK_SPARKLINE_HEIGHT = 16;

/** Whether the peek will draw a sparkline, so the page can size the bar. */
export function peekHasProfile(
  stats: RouteStats | null | undefined,
  profile: readonly SparklinePoint[] | null | undefined,
): boolean {
  return !!stats && stats.distance_km > 0 && sparklinePaths(profile, PEEK_SPARKLINE_HEIGHT) !== null;
}

export function MobileRoutePeek({
  stats,
  routeName,
  isImperial = false,
  sport = 'cycling',
  saveState = 'unsaved',
  onSave,
  targetStatus = null,
  onOpenDetails,
  onPlan,
  profile = null,
}: MobileRoutePeekProps) {
  const hasRoute = !!stats && stats.distance_km > 0;

  if (!hasRoute) {
    return (
      <Box
        data-testid="rb2-mobile-peek-empty"
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '0 4px 0 12px' }}
      >
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontFamily: RB2_FONT.body,
            fontSize: 13,
            color: RB2.textSecondary,
            lineHeight: 1.3,
          }}
        >
          Tap the map to draw a route, or
        </Text>
        <UnstyledButton
          data-testid="rb2-mobile-plan"
          onClick={onPlan}
          style={{
            height: 40,
            minHeight: 40,
            padding: '0 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexShrink: 0,
            backgroundColor: RB2.textPrimary,
            color: RB2.textInverse,
            fontFamily: RB2_FONT.mono,
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
          }}
        >
          <Sparkle size={14} weight="fill" />
          Plan a route
        </UnstyledButton>
      </Box>
    );
  }

  const parts = [
    formatDistanceCompact(stats!.distance_km, isImperial),
    formatElevationCompact(stats!.elevation_gain_m, isImperial),
    formatDuration(stats!.duration_s),
  ];
  if (sport === 'running') parts.push(formatPace(stats!.distance_km, stats!.duration_s, isImperial));

  return (
    <Box style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }}>
      <Box
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          width: '100%',
          flex: 1,
          minHeight: 0,
          paddingRight: 4,
        }}
      >
        <UnstyledButton
          data-testid="rb2-mobile-peek-summary"
          onClick={onOpenDetails}
          aria-label="Route details"
          style={{
            flex: 1,
            minWidth: 0,
            height: '100%',
            padding: '0 8px 0 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            textAlign: 'left',
          }}
        >
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text
              data-testid="rb2-mobile-peek-stats"
              style={{
                fontFamily: RB2_FONT.body,
                fontSize: 15,
                fontWeight: 700,
                color: RB2.textPrimary,
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {parts.join(' · ')}
            </Text>
            {targetStatus ? (
              <Text
                data-testid="rb2-mobile-peek-target"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontFamily: RB2_FONT.mono,
                  fontSize: 10,
                  letterSpacing: '0.04em',
                  color: 'var(--color-signal-text, #C4007A)',
                  lineHeight: 1.4,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                <Warning size={11} weight="bold" style={{ flexShrink: 0 }} />
                {targetStatus.label}
              </Text>
            ) : (
              <Text
                style={{
                  fontFamily: RB2_FONT.mono,
                  fontSize: 10,
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                  color: RB2.textTertiary,
                  lineHeight: 1.4,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {routeName || 'Untitled route'}
              </Text>
            )}
          </Box>
          <CaretUp size={14} color={RB2.textTertiary} style={{ flexShrink: 0 }} />
        </UnstyledButton>
        {onSave && (
          <UnstyledButton
            data-testid="rb2-mobile-peek-save"
            onClick={saveState === 'saving' ? undefined : onSave}
            disabled={saveState === 'saving'}
            aria-label={saveState === 'saved' ? 'Route saved' : 'Save route'}
            style={{
              height: 40,
              minHeight: 40,
              padding: '0 12px',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexShrink: 0,
              backgroundColor: saveState === 'unsaved' ? RB2.textPrimary : 'transparent',
              color: saveState === 'unsaved' ? RB2.textInverse : RB2.textTertiary,
              border: `1px solid ${saveState === 'unsaved' ? RB2.textPrimary : RB2.border}`,
              fontFamily: RB2_FONT.mono,
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
            }}
          >
            {saveState === 'saving' ? (
              'Saving…'
            ) : saveState === 'saved' ? (
              <>
                Saved <Check size={13} />
              </>
            ) : (
              <>
                <FloppyDisk size={14} /> Save
              </>
            )}
          </UnstyledButton>
        )}
      </Box>
      <ElevationSparkline profile={profile} height={PEEK_SPARKLINE_HEIGHT} onClick={onOpenDetails} />
    </Box>
  );
}

export default MobileRoutePeek;
