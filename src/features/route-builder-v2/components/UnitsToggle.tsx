/**
 * UnitsToggle — miles or kilometres, at the foot of the desktop Layers panel.
 *
 * It lived in the edit bar's ⋯ menu until that menu was split up (2026-12).
 * Units change how the map and its numbers read, so they sit with the other
 * "how the map is shown" switches.
 */

import { Box, Text, UnstyledButton } from '@mantine/core';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';

export interface UnitsToggleProps {
  imperial: boolean;
  onChange: (imperial: boolean) => void;
}

const OPTIONS = [
  { imperial: true, label: 'Miles' },
  { imperial: false, label: 'Kilometres' },
] as const;

export function UnitsToggle({ imperial, onChange }: UnitsToggleProps) {
  return (
    <Box data-testid="rb2-units-toggle" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Text
        component="span"
        style={{
          fontFamily: RB2_FONT.mono,
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: RB2.textTertiary,
        }}
      >
        Distances
      </Text>
      <Box role="radiogroup" aria-label="Distance units" style={{ display: 'flex', border: RB2_ROLE.edge }}>
        {OPTIONS.map((o) => {
          const active = o.imperial === imperial;
          return (
            <UnstyledButton
              key={o.label}
              role="radio"
              aria-checked={active}
              data-testid={`rb2-units-${o.imperial ? 'mi' : 'km'}`}
              onClick={() => {
                if (!active) onChange(o.imperial);
              }}
              style={{
                minHeight: 28,
                padding: '0 10px',
                fontFamily: RB2_FONT.mono,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                backgroundColor: active ? RB2_ROLE.ink : RB2.cardBg,
                color: active ? RB2_ROLE.onInk : RB2.textPrimary,
              }}
            >
              {o.label}
            </UnstyledButton>
          );
        })}
      </Box>
    </Box>
  );
}

export default UnitsToggle;
