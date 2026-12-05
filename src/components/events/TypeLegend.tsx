/** The key to the row edge colors. Shown once, above the list. */

import { Group, Text } from '@mantine/core';
import { TYPE_LEGEND, swatchStyle } from '../../lib/events/eventVisuals';

export default function TypeLegend({ showRuns = false }: { showRuns?: boolean }) {
  return (
    <Group gap="md" wrap="wrap" aria-label="Event type colors" data-testid="type-legend">
      {TYPE_LEGEND.map((t) => (
        <Group key={t.tone} gap={6} wrap="nowrap">
          <span aria-hidden style={{ ...swatchStyle(t), display: 'inline-block', width: 10, height: 10 }} />
          <Text size="xs" c="var(--color-text-secondary)">
            {t.tone === 'race' && showRuns ? 'Race / run' : t.label}
          </Text>
        </Group>
      ))}
    </Group>
  );
}
