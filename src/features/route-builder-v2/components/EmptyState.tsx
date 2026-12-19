/**
 * EmptyState — the empty map's prompt (desktop), and the hint after the
 * first point.
 *
 * Until 2026-12 this was a "Build your first route" card that sat over the
 * map until a line existed, so it stayed in the way while the rider placed
 * their first points. It is now a hand-written note, the screen's one
 * "moment", that names the two ways in (click the map, or tell the coach)
 * and leaves at the first waypoint. With one point down, `FirstPointHint`
 * says what the next click does.
 *
 * Both sit in the top bar's flow (`RB2DesktopLayout`), centred over the map,
 * and let the pointer through. Their colours follow the basemap, not the
 * app's colour scheme, because they are read against the map: a light map
 * gets magenta and ink with a white halo (like the map's own labels), a dark
 * or satellite map a lighter magenta and white with a dark halo.
 *
 * For guests (from the landing page's "Build a route" button or a direct
 * link) the note adds the "no account needed" line and a link to /welcome.
 */

import { Box, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';

export interface EmptyStateProps {
  /** True when there is no session — shows the guest reassurance line. */
  isGuest?: boolean;
  /** A dark or satellite basemap is showing. */
  onDarkMap?: boolean;
}

const HAND_FONT = "var(--font-hand, 'Covered By Your Grace', cursive)";

/** Note colours by basemap: the note is read against the map, not the page. */
export const NOTE_COLORS = {
  light: { hand: '#C4007A', ink: '#0A0A14', quiet: '#6A6A7A', halo: '#FFFFFF' },
  dark: { hand: '#FF6FCB', ink: '#FFFFFF', quiet: '#C8C8D4', halo: '#1A1A1A' },
} as const;

function halo(color: string): string {
  return `0 0 3px ${color}, 0 0 3px ${color}, 0 0 6px ${color}`;
}

export function EmptyState({ isGuest = false, onDarkMap = false }: EmptyStateProps) {
  const c = onDarkMap ? NOTE_COLORS.dark : NOTE_COLORS.light;
  return (
    <Box
      data-testid="rb2-empty-state"
      data-on-dark-map={onDarkMap || undefined}
      style={{
        // Informational only: clicks pass through to the map underneath
        // (the guest link turns pointer events back on for itself).
        pointerEvents: 'none',
        textAlign: 'center',
        maxWidth: 440,
        transform: 'rotate(-2deg)',
        textShadow: halo(c.halo),
      }}
    >
      <Text style={{ fontFamily: HAND_FONT, fontSize: 34, lineHeight: 1.05, color: c.hand }}>
        click anywhere to start your route
      </Text>
      <Text style={{ fontFamily: HAND_FONT, fontSize: 24, lineHeight: 1.1, color: c.ink, marginTop: 2 }}>
        — or tell the coach what you&rsquo;re after &rarr;
      </Text>
      {isGuest && (
        <Text
          data-testid="rb2-empty-state-guest-note"
          style={{
            fontFamily: RB2_FONT.body,
            fontSize: 12,
            color: c.quiet,
            marginTop: 10,
            transform: 'rotate(2deg)',
          }}
        >
          Free to try, no account needed.{' '}
          <Text
            component={Link}
            to="/welcome"
            style={{
              fontSize: 12,
              color: c.ink,
              textDecoration: 'underline',
              pointerEvents: 'auto',
            }}
          >
            What is tribos?
          </Text>
        </Text>
      )}
    </Box>
  );
}

export interface FirstPointHintProps {
  /** A dark or satellite basemap is showing. */
  onDarkMap?: boolean;
}

/** One point down, no line yet: what the next click does. */
export function FirstPointHint({ onDarkMap = false }: FirstPointHintProps) {
  return (
    <Box
      data-testid="rb2-first-point-hint"
      style={{
        pointerEvents: 'none',
        backgroundColor: RB2_ROLE.ink,
        border: onDarkMap ? `1px solid ${RB2.textInverse}` : RB2_ROLE.edge,
        padding: '7px 12px',
      }}
    >
      <Text
        style={{
          fontFamily: RB2_FONT.mono,
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: RB2_ROLE.onInk,
          whiteSpace: 'nowrap',
        }}
      >
        Start set &middot;{' '}
        <span style={{ borderBottom: `2px solid ${RB2_ROLE.highlight}` }}>click the next point</span>
      </Text>
    </Box>
  );
}

export default EmptyState;
