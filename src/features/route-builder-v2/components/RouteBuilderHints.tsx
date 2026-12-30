/**
 * RouteBuilderHints — On-map hint strips, error copy normalizer, layout
 * breakpoint constants, and rail filtering helpers for RouteBuilder2.
 */

import { Box, Text, UnstyledButton } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { X } from '@phosphor-icons/react';
import { RB2, RB2_FONT, type RailItem } from './index';
import type { ChatMessage } from '../chat';

const SIGNAL_FILL = 'var(--color-signal, #FF3DB8)';

/** How long Start over offers Undo. */
export const CLEARED_TOAST_MS = 8000;

/**
 * What Start over wipes that the history stack doesn't bring back (it
 * restores geometry, waypoints, stats and name). Keys of the store's
 * CLEARED_ROUTE; AI suggestions stay gone, as the generation cards do.
 */
export const CLEAR_RESTORE_KEYS = [
  'routeDescription',
  'routeCues',
  'aiLimitCheck',
  'stagePlan',
  'routingSource',
  'routeOrigin',
  'explicitDistanceKm',
  'routeTarget',
  'selectedWorkoutId',
  'raceType',
  'raceDate',
  'targetFinishMinutes',
  'builderMode',
  'snapToRoads',
] as const;

export interface ClearedRouteSnapshot {
  extras: Record<string, unknown>;
  savedGeometry: unknown;
}

/** Set after the rider's first edit to a route on desktop; the hint stays hidden. */
export const DESKTOP_EDIT_HINT_KEY = 'rb2.desktopEditHintSeen.v1';
/** Below this window width the desktop chat starts closed and rail panels float. */
export const NARROW_DESKTOP_PX = 1200;
/** Below this window height the desktop elevation dock starts collapsed. */
export const SHORT_DESKTOP_PX = 760;

export function isNarrowDesktop(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < NARROW_DESKTOP_PX;
}

export function isShortDesktop(): boolean {
  return typeof window !== 'undefined' && window.innerHeight < SHORT_DESKTOP_PX;
}

/**
 * Set once the rider closes the phone editing hint. v2 added reshaping the
 * line, so riders who closed the first hint see it once more.
 */
export const MOBILE_EDIT_HINT_KEY = 'rb2.mobileEditHintDismissed.v2';

/** Rail panels that only make sense on a bike; hidden for a run. */
export const RIDE_ONLY_RAIL_IDS = new Set(['fuel', 'roadprefs', 'days']);

/** The rail without these panels, inside groups too. */
export function withoutRailPanels(items: RailItem[], hidden: Set<string>): RailItem[] {
  return items
    .filter((i) => !hidden.has(i.id))
    .map((i) => (i.children ? { ...i, children: withoutRailPanels(i.children, hidden) } : i));
}

export const STATIC_RUN_OPENING: ChatMessage = {
  id: 'opening',
  role: 'assistant',
  text: "Tell me what kind of run you're looking for, or ask me to change the route.",
  timestamp: 0,
};

export const STATIC_OPENING: ChatMessage = {
  id: 'opening',
  role: 'assistant',
  text: "Tell me what kind of ride you're looking for, or ask me to change the route.",
  timestamp: 0,
};

/**
 * Map a raw `lastError` reason (from the hooks) to human-readable copy for the
 * on-map ErrorState. Unknown values pass through when they read like copy the
 * hooks wrote for the user; messages that look like technical noise (network
 * stack text, HTTP codes, exception names) get generic copy instead — the raw
 * message still lands in the console for debugging.
 */
const TECHNICAL_ERROR_RE =
  /(TypeError|ReferenceError|SyntaxError|NetworkError|Failed to fetch|Load failed|status(?: code)? \d{3}|HTTP \d{3}|\b[45]\d{2}\b|api[_ ]?key|access[_ ]?token|\bundefined\b|\bnull\b|timed? ?out|abort(?:ed|Error)|ECONN|JSON)/i;

export function friendlyRouteError(raw: string): string {
  const KNOWN: Record<string, string> = {
    routing_failed:
      "Couldn't route through there — try moving a point, or switch the routing profile.",
    no_current_route: 'No route yet — generate or draw one first.',
    'no current route': 'No route yet — generate or draw one first.',
    no_route: 'No route yet — generate or draw one first.',
    chat_translation_unavailable: "I couldn't act on that one — try rephrasing it.",
    'No route to save': 'Draw or generate a route before saving.',
    'No route to send': 'Draw or generate a route before sending it to your device.',
    'No route to export': 'Draw or generate a route before exporting.',
    context_missing: 'Sign in to use the coach.',
    not_authenticated: 'Sign in to use the coach.',
    clip_failed: "Couldn't reroute around that section — the route is unchanged. Try a smaller clip.",
    bike_infra_failed: "Couldn't load bike infrastructure right now — try toggling the layer again.",
    familiar_segments_failed:
      "Couldn't load your familiar roads right now — try toggling the layer again.",
  };
  const known = KNOWN[raw];
  if (known) return known;
  if (raw.length > 160 || TECHNICAL_ERROR_RE.test(raw)) {
    console.warn('[rb2] unmapped error shown generically:', raw);
    return 'Something went wrong — please try again.';
  }
  return raw;
}

/** Clip mode's instruction, with the way out (Done). */
export function ClipHint({ isMobile = false, onDone }: { isMobile?: boolean; onDone?: () => void }) {
  return (
    <Box
      data-testid="rb2-clip-hint"
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
        padding: onDone ? '0 0 0 10px' : '6px 10px',
        maxWidth: isMobile ? '100%' : 360,
        pointerEvents: onDone ? 'auto' : 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <Text
        style={{
          flex: 1,
          fontFamily: RB2_FONT.mono,
          fontSize: 11,
          color: RB2.textSecondary,
          letterSpacing: '0.02em',
          textAlign: onDone ? 'left' : 'center',
        }}
      >
        {isMobile ? 'Tap a spur to clip it off' : 'Click a spur to clip it off'}
      </Text>
      {onDone && (
        <UnstyledButton
          data-testid="rb2-clip-done"
          onClick={onDone}
          style={{
            height: isMobile ? 44 : 32,
            padding: '0 14px',
            fontFamily: RB2_FONT.mono,
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: RB2.textPrimary,
            borderLeft: `1px solid ${RB2.border}`,
          }}
        >
          Done
        </UnstyledButton>
      )}
    </Box>
  );
}

/**
 * Desktop on-map hint. Before a route exists it teaches the first click; once
 * a route exists it names the reshape / remove gestures (the cursor stays a
 * crosshair throughout). The page hides both after the rider's first edit to
 * a route. Freehand says so for as long as it's on, with the way back.
 */
export function ClickToPlaceHint({ snapEnabled, hasRoute }: { snapEnabled: boolean; hasRoute?: boolean }) {
  const copy = !snapEnabled
    ? 'Freehand: straight lines between points · pick a road type on the FREEHAND chip to snap to roads'
    : hasRoute
      ? 'Drag the line to reshape · drag a point to move · right-click a point to remove'
      : 'Click the map to drop waypoints — snapped to roads';
  return (
    <Box
      data-testid="rb2-click-to-place-hint"
      data-freehand={!snapEnabled || undefined}
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        borderLeft: !snapEnabled ? `3px solid ${SIGNAL_FILL}` : `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
        padding: '6px 10px',
        maxWidth: 360,
        pointerEvents: 'none',
      }}
    >
      <Text
        style={{
          fontFamily: RB2_FONT.mono,
          fontSize: 11,
          color: hasRoute && snapEnabled ? RB2.textTertiary : RB2.textSecondary,
          letterSpacing: '0.02em',
          textAlign: 'center',
        }}
      >
        {copy}
      </Text>
    </Box>
  );
}

/**
 * The phone's on-map hint, in touch words. Freehand is announced for as long
 * as it's on (the rider who prompted this couldn't tell why their route was a
 * straight line). The editing gestures show once a route exists, until closed.
 * Before a route exists the bottom bar does the teaching.
 */
export function MobileHint({ freehand, hasRoute }: { freehand: boolean; hasRoute: boolean }) {
  const [dismissed, setDismissed] = useLocalStorage<boolean>({
    key: MOBILE_EDIT_HINT_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  const text = (copy: string) => (
    <Text
      style={{
        flex: 1,
        fontFamily: RB2_FONT.mono,
        fontSize: 11,
        lineHeight: 1.4,
        color: RB2.textSecondary,
        letterSpacing: '0.02em',
        padding: '6px 0',
      }}
    >
      {copy}
    </Text>
  );
  if (freehand) {
    return (
      <Box
        data-testid="rb2-freehand-hint"
        style={{
          alignSelf: 'stretch',
          backgroundColor: RB2.cardBg,
          border: `1px solid ${RB2.border}`,
          borderLeft: `3px solid ${SIGNAL_FILL}`,
          boxShadow: RB2.shadowCard,
          padding: '0 10px',
          pointerEvents: 'none',
        }}
      >
        {text('Freehand: straight lines between points. Tap FREEHAND to snap to roads.')}
      </Box>
    );
  }
  if (!hasRoute || dismissed) return null;
  return (
    <Box
      data-testid="rb2-mobile-edit-hint"
      style={{
        alignSelf: 'stretch',
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
        paddingLeft: 10,
        display: 'flex',
        alignItems: 'center',
        pointerEvents: 'auto',
      }}
    >
      {text('Tap to add a point · drag a point to move it · long-press a point to remove it · hold the line, then drag to reshape')}
      <UnstyledButton
        data-testid="rb2-mobile-edit-hint-close"
        aria-label="Hide this tip"
        onClick={() => setDismissed(true)}
        style={{ width: 40, height: 40, minHeight: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
      >
        <X size={14} color={RB2.textTertiary} />
      </UnstyledButton>
    </Box>
  );
}
