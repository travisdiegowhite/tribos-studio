/** Race page header: name, date with its status, the facts, the larger map, and Invite riders. */

import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { ArrowLeft, LinkSimple } from '@phosphor-icons/react';
import LazyEventLocationMap from '../map/LazyEventLocationMap';
import StatusChip from '../StatusChip';
import { dateText, distancesText, type CatalogEvent } from '../../../lib/events/eventCatalog';
import { typeStyle } from '../../../lib/events/eventVisuals';

const display: CSSProperties = {
  fontFamily: 'var(--font-display)',
  fontWeight: 900,
  textTransform: 'uppercase',
  letterSpacing: '0.01em',
  lineHeight: 1,
};
const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

export default function RaceHeader({
  event,
  isImperial,
  mapSize,
  onInvite,
}: {
  event: CatalogEvent;
  isImperial: boolean;
  mapSize: number;
  onInvite: () => void;
}) {
  const tone = typeStyle(event.event_type);
  const facts = [
    [event.city, event.state].filter(Boolean).join(', '),
    event.event_type,
    distancesText(event, isImperial),
  ].filter(Boolean);

  return (
    <Stack gap="sm">
      <Anchor component={Link} to="/train?tab=events" size="sm" c="var(--color-text-secondary)">
        <Group gap={4} wrap="nowrap" component="span">
          <ArrowLeft size={14} /> Find an event
        </Group>
      </Anchor>
      <Group align="flex-start" justify="space-between" wrap="wrap" gap="lg">
        <Box style={{ flex: '1 1 320px', minWidth: 0 }}>
          <Group gap={8} wrap="wrap" align="center">
            <Text size="sm" style={mono}>
              {dateText(event)}
            </Text>
            <StatusChip event={event} />
          </Group>
          <Text component="h1" m={0} mt={6} style={{ ...display, fontSize: 40 }}>
            {event.name}
          </Text>
          <Box mt={8} style={{ borderLeft: `4px solid ${tone.fill}`, paddingLeft: 10 }}>
            <Text size="sm" style={mono}>
              {facts.join(' · ')}
            </Text>
            {event.series && (
              <Text size="sm" c="var(--color-text-secondary)">
                {event.series}
              </Text>
            )}
          </Box>
          {event.date_status !== 'confirmed' && (
            <Text size="xs" c="var(--color-text-muted)" mt={6}>
              {event.date_status === 'risk'
                ? 'This event may not run. Check with the organizer before you book anything.'
                : 'The organizer hasn’t confirmed this date yet. Check it before you book travel.'}
            </Text>
          )}
          <Group gap="sm" mt="md">
            <Button
              radius={0}
              size="sm"
              leftSection={<LinkSimple size={16} />}
              onClick={onInvite}
              data-testid="invite-riders"
            >
              Invite riders
            </Button>
            {event.url && (
              <Anchor href={event.url} target="_blank" rel="noopener noreferrer" size="sm">
                Organizer site
              </Anchor>
            )}
          </Group>
        </Box>
        <LazyEventLocationMap event={event} tone={tone} width={mapSize} height={Math.round(mapSize * 0.75)} />
      </Group>
    </Stack>
  );
}
