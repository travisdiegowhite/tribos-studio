/**
 * One event in Train → Find an event: a map of where it is, its date and
 * status, the facts, and the rider's two actions (Going, Add to season).
 *
 * Colors (src/lib/events/eventVisuals.ts): the left bar and the map's state
 * are the event type; a lime wash and a stamp mean the rider is going or has
 * the race in their season. Date status keeps its own chip.
 */

import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Anchor, Box, Button, Group, Menu, Stack, Text } from '@mantine/core';
import { Check } from '@phosphor-icons/react';
import LazyEventLocationMap from './map/LazyEventLocationMap';
import StatusChip from './StatusChip';
import { dateText, distancesText, type CatalogEvent } from '../../lib/events/eventCatalog';
import { swatchStyle, typeStyle } from '../../lib/events/eventVisuals';
import type { Counts, MyAttendance } from '../../lib/events/raceMeetups';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

export interface EventRowProps {
  event: CatalogEvent;
  isImperial: boolean;
  inSeason: boolean;
  /** The rider's own attendance row, if any. */
  mine?: MyAttendance;
  /** Visible attendee counts. */
  counts?: Counts;
  /** False until migration 145 is applied: no Going button, no counts. */
  goingAvailable: boolean;
  /** Map thumbnail width in px (shrinks on phones). */
  mapSize: number;
  onAdd: (event: CatalogEvent, distanceMi: number | null) => void;
  onToggleGoing: (event: CatalogEvent) => void;
}

export default function EventRow({
  event,
  isImperial,
  inSeason,
  mine,
  counts,
  goingAvailable,
  mapSize,
  onAdd,
  onToggleGoing,
}: EventRowProps) {
  const tone = typeStyle(event.event_type);
  const facts = [
    [event.city, event.state].filter(Boolean).join(', '),
    event.event_type,
    distancesText(event, isImperial),
  ].filter(Boolean);
  const options = event.distances_mi;
  const going = mine?.status === 'going';
  const own = going || inSeason;
  const href = `/events/${encodeURIComponent(event.id)}`;
  const goingCount = counts?.going ?? 0;
  // Phones: actions go in a row under the details, so names keep their width.
  const compact = mapSize < 64;

  const actions = (
    <>
      {goingAvailable && (
        <Button
          radius={0}
          size="xs"
          variant={going ? 'filled' : 'outline'}
          color="dark"
          leftSection={going ? <Check size={12} weight="bold" /> : undefined}
          onClick={() => onToggleGoing(event)}
          aria-pressed={going}
          data-testid="going-toggle"
        >
          Going
        </Button>
      )}
      {inSeason ? null : options.length > 1 ? (
        <Menu position="bottom-end" radius={0} withinPortal>
          <Menu.Target>
            <Button radius={0} size="xs" variant="outline">
              Add to season
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>Which distance?</Menu.Label>
            {options.map((mi) => (
              <Menu.Item key={mi} onClick={() => onAdd(event, mi)} style={mono}>
                {isImperial ? `${Math.round(mi)} mi` : `${Math.round(mi * 1.609344)} km`}
              </Menu.Item>
            ))}
            <Menu.Item onClick={() => onAdd(event, null)}>Decide later</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : (
        <Button radius={0} size="xs" variant="outline" onClick={() => onAdd(event, options[0] ?? null)}>
          Add to season
        </Button>
      )}
      {event.url && (
        <Anchor href={event.url} target="_blank" rel="noopener noreferrer" size="xs">
          Event site
        </Anchor>
      )}
    </>
  );

  return (
    <Box
      data-testid="event-row"
      data-own={own ? 'true' : undefined}
      style={{
        display: 'flex',
        borderBottom: '1px solid var(--color-border)',
        background: own ? 'var(--color-highlight-subtle)' : undefined,
      }}
    >
      <span aria-hidden data-testid="type-bar" style={{ ...swatchStyle(tone), width: 4, flexShrink: 0 }} />
      <Group
        wrap="nowrap"
        align="flex-start"
        gap="sm"
        style={{ flex: 1, minWidth: 0, padding: '10px 0 10px 10px' }}
      >
        <Link to={href} tabIndex={-1} aria-hidden style={{ flexShrink: 0, lineHeight: 0 }}>
          <LazyEventLocationMap event={event} tone={tone} width={mapSize} height={mapSize} />
        </Link>
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm" style={{ flex: 1, minWidth: 0 }}>
          <Box style={{ minWidth: 0 }}>
            <Group gap={8} wrap="wrap" align="center">
              <Text size="sm" style={mono}>
                {dateText(event)}
              </Text>
              <StatusChip event={event} />
              {own && (
                <span
                  data-testid="own-stamp"
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontWeight: 900,
                    textTransform: 'uppercase',
                    fontSize: 11,
                    lineHeight: 1.2,
                    padding: '1px 5px',
                    border: '1px solid var(--color-ink)',
                    background: 'var(--color-highlight)',
                    color: 'var(--tribos-on-highlight)',
                  }}
                >
                  {going ? 'Going' : 'In your season'}
                </span>
              )}
            </Group>
            <Anchor component={Link} to={href} fw={700} mt={2} c="var(--color-text-primary)" style={{ display: 'block' }}>
              {event.name}
            </Anchor>
            <Text size="xs" c="var(--color-text-secondary)" style={mono}>
              {facts.join(' · ')}
            </Text>
            {(event.series || event.notes) && (
              <Text size="xs" mt={2} c="var(--color-text-muted)">
                {[event.series, event.notes].filter(Boolean).join(' · ')}
              </Text>
            )}
            {goingAvailable && goingCount > 0 && (
              <Text
                component="span"
                size="xs"
                fw={700}
                mt={4}
                data-testid="going-count"
                style={{ ...mono, display: 'inline-block', color: 'var(--color-done)' }}
              >
                {goingCount} GOING
              </Text>
            )}
            {compact && (
              <Group gap="xs" mt={8} wrap="wrap" align="center">
                {actions}
              </Group>
            )}
          </Box>
          {!compact && (
            <Stack gap={6} align="flex-end" style={{ flexShrink: 0, paddingRight: 4 }}>
              {actions}
            </Stack>
          )}
        </Group>
      </Group>
    </Box>
  );
}
