/**
 * LimitsChecklist — one ✓/✗ line per limit an AI route was checked against
 * (routeLimits.ts). Ink for met, signal text for missed: no red.
 */
import { Box, Text } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import type { LimitResult } from '../../../utils/routeLimits';

const MISS_TEXT = 'var(--color-signal-text, #C4007A)';

export function LimitsChecklist({ result, compact = false }: { result: LimitResult; compact?: boolean }) {
  if (result.checks.length === 0) return null;
  return (
    <Box component="ul" data-testid="rb2-limits-checklist" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {result.checks.map((c) => (
        <Box
          component="li"
          key={`${c.kind}:${c.text}`}
          data-ok={c.ok ? 'true' : 'false'}
          style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}
        >
          <Text
            component="span"
            aria-label={c.ok ? 'Met' : 'Missed'}
            style={{ fontFamily: RB2_FONT.mono, fontSize: compact ? 10 : 11, fontWeight: 700, color: c.ok ? RB2.textPrimary : MISS_TEXT }}
          >
            {c.ok ? '✓' : '✗'}
          </Text>
          <Text
            component="span"
            style={{ fontFamily: RB2_FONT.body, fontSize: compact ? 11 : 12, color: c.ok ? RB2.textSecondary : MISS_TEXT }}
          >
            {c.text}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

export default LimitsChecklist;
