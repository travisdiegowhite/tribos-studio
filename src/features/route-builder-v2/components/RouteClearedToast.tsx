/**
 * "Route cleared · Undo" — shown for a few seconds after Start over.
 *
 * Start over sits in plain sight on the edit bar now (2026-12), so a stray
 * click has to cost nothing: the toast names what happened and puts the way
 * back one click away. The page owns its lifetime (timer, dismissal once the
 * rider starts a new route) and what Undo restores.
 */

import { Box, Text, UnstyledButton } from '@mantine/core';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';

export interface RouteClearedToastProps {
  onUndo: () => void;
  /** Over a dark or satellite basemap: a white edge keeps the ink bar apart from the map. */
  onDarkMap?: boolean;
}

export function RouteClearedToast({ onUndo, onDarkMap = false }: RouteClearedToastProps) {
  return (
    <Box
      data-testid="rb2-route-cleared-toast"
      role="status"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 16,
        padding: '8px 10px 8px 14px',
        backgroundColor: RB2_ROLE.ink,
        border: onDarkMap ? `1px solid ${RB2.textInverse}` : RB2_ROLE.edge,
        pointerEvents: 'auto',
      }}
    >
      <Text style={{ fontFamily: RB2_FONT.body, fontSize: 14, color: RB2_ROLE.onInk }}>Route cleared</Text>
      <UnstyledButton
        data-testid="rb2-route-cleared-undo"
        onClick={onUndo}
        style={{
          fontFamily: RB2_FONT.mono,
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          padding: '5px 10px',
          backgroundColor: RB2_ROLE.highlight,
          color: RB2_ROLE.onHighlight,
        }}
      >
        Undo
      </UnstyledButton>
    </Box>
  );
}

export default RouteClearedToast;
