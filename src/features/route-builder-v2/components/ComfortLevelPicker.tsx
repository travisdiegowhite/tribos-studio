/**
 * ComfortLevelPicker — the rider's Comfort 1–5 at the top of the comfort
 * check card, so the level the route is checked against can be changed
 * where the result is shown. A change re-checks the route at once and is
 * saved like every other comfort picker (`useRoadComfort.setComfortLevel`:
 * the store, then `user_road_preferences.comfort_level`).
 */
import { Box, SegmentedControl, Text } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import { COMFORT_LEVEL_SHORT_OPTIONS, comfortLevelFromOption } from '../../../hooks/route-builder/useRoadComfort';
import { comfortCard, type ComfortLevel } from '../../../utils/comfortLevels';

export interface ComfortLevelPickerProps {
  level: ComfortLevel;
  onChange: (level: ComfortLevel) => void;
  disabled?: boolean;
}

export function ComfortLevelPicker({ level, onChange, disabled = false }: ComfortLevelPickerProps) {
  const card = comfortCard(level);
  return (
    <Box data-testid="rb2-comfort-picker" style={{ marginBottom: 8 }}>
      <Text
        component="label"
        id="rb2-comfort-picker-label"
        style={{
          display: 'block',
          fontFamily: RB2_FONT.mono,
          fontSize: 11,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: RB2.textTertiary,
          marginBottom: 4,
        }}
      >
        Your comfort
      </Text>
      <SegmentedControl
        aria-labelledby="rb2-comfort-picker-label"
        data={COMFORT_LEVEL_SHORT_OPTIONS}
        value={String(level)}
        onChange={(v) => {
          const next = comfortLevelFromOption(v);
          if (next && next !== level) onChange(next);
        }}
        disabled={disabled}
        fullWidth
        size="xs"
        radius={0}
      />
      <Text data-testid="rb2-comfort-picker-headline" style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, marginTop: 4 }}>
        Comfort {level} · {card.headline}
      </Text>
    </Box>
  );
}

export default ComfortLevelPicker;
