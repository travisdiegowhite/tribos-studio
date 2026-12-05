/**
 * Meetups on a race page: cards in local date/time order, RSVP with the
 * database's capacity check, host cancel, and the empty-state suggestion.
 *
 * Date and time are shown exactly as stored (local wall-clock at the race),
 * never converted to the viewer's zone (src/lib/events/meetupFormat.ts).
 */

import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { MapPin, Path, Plus } from '@phosphor-icons/react';
import StatusChip from '../StatusChip';
import { SectionTitle } from './WhosGoing';
import type { CatalogEvent } from '../../../lib/events/eventCatalog';
import {
  compareMeetups,
  formatMeetDate,
  formatMeetTime,
  kindLabel,
  suggestMeetup,
  type MeetupSuggestion,
} from '../../../lib/events/meetupFormat';
import type { Meetup, Person, Rsvp } from '../../../lib/events/raceMeetups';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

function MeetupCard({
  meetup,
  event,
  host,
  rsvps,
  me,
  busy,
  onRsvp,
  onLeave,
  onCancel,
}: {
  meetup: Meetup;
  event: CatalogEvent;
  host: Person | undefined;
  rsvps: Rsvp[];
  me: string;
  busy: boolean;
  onRsvp: () => void;
  onLeave: () => void;
  onCancel: () => void;
}) {
  const cancelled = Boolean(meetup.cancelled_at);
  const isHost = meetup.host_id === me;
  const joined = rsvps.some((r) => r.user_id === me);
  const taken = rsvps.length;
  const full = meetup.capacity != null && taken >= meetup.capacity;
  const time = formatMeetTime(meetup.meet_time);

  return (
    <Box
      data-testid="meetup-card"
      data-cancelled={cancelled ? 'true' : undefined}
      style={{
        border: '1px solid var(--color-border)',
        padding: 12,
        opacity: cancelled ? 0.6 : 1,
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <Box style={{ minWidth: 0 }}>
          <Text size="xs" fw={700} style={{ ...mono, textTransform: 'uppercase', color: 'var(--color-signal-text)' }}>
            {kindLabel(meetup.kind)}
            {cancelled ? ' · Cancelled' : ''}
          </Text>
          <Text fw={700} mt={2} style={{ textDecoration: cancelled ? 'line-through' : undefined }}>
            {meetup.title}
          </Text>
          <Text size="sm" style={mono} mt={2} data-testid="meetup-when">
            {formatMeetDate(meetup.meet_date)}
            {time ? ` · ${time}` : ''}
          </Text>
          <Text size="xs" c="var(--color-text-muted)">
            Local time at the race
          </Text>
          {event.date_status !== 'confirmed' && (
            <Group gap={6} mt={4} wrap="nowrap">
              <Text size="xs" c="var(--color-text-muted)">
                Race date:
              </Text>
              <StatusChip event={event} />
            </Group>
          )}
          {meetup.place_name && (
            <Group gap={4} mt={6} wrap="nowrap">
              <MapPin size={14} />
              <Text size="sm">{meetup.place_name}</Text>
            </Group>
          )}
          {meetup.details && (
            <Text size="sm" mt={6} c="var(--color-text-secondary)" style={{ whiteSpace: 'pre-wrap' }}>
              {meetup.details}
            </Text>
          )}
          {meetup.route_id && (
            <Anchor component={Link} to={`/r/${meetup.route_id}`} size="sm" mt={6} style={{ display: 'inline-block' }}>
              <Group gap={4} wrap="nowrap" component="span">
                <Path size={14} /> View the route
              </Group>
            </Anchor>
          )}
          <Text size="xs" c="var(--color-text-secondary)" mt={6}>
            Hosted by {isHost ? 'you' : (host?.name ?? 'a rider')}
          </Text>
        </Box>
        <Stack gap={6} align="flex-end" style={{ flexShrink: 0 }}>
          <Text size="xs" fw={700} style={{ ...mono, color: 'var(--color-done)' }} data-testid="meetup-count">
            {meetup.capacity != null ? `${taken} / ${meetup.capacity}` : `${taken} IN`}
          </Text>
          {!cancelled &&
            (joined ? (
              <Button radius={0} size="xs" variant="outline" color="dark" loading={busy} onClick={onLeave}>
                Leave
              </Button>
            ) : (
              <Button
                radius={0}
                size="xs"
                color="dark"
                loading={busy}
                disabled={full}
                onClick={onRsvp}
                data-testid="meetup-rsvp"
              >
                {full ? 'Full' : "I'm in"}
              </Button>
            ))}
          {!cancelled && isHost && (
            <Button radius={0} size="compact-xs" variant="subtle" color="gray" onClick={onCancel}>
              Cancel meetup
            </Button>
          )}
        </Stack>
      </Group>
    </Box>
  );
}

export default function Meetups({
  event,
  meetups,
  rsvps,
  people,
  me,
  busyId,
  onPost,
  onRsvp,
  onLeave,
  onCancel,
}: {
  event: CatalogEvent;
  meetups: Meetup[];
  rsvps: Rsvp[];
  people: Map<string, Person>;
  me: string;
  busyId: string | null;
  onPost: (prefill?: MeetupSuggestion) => void;
  onRsvp: (m: Meetup) => void;
  onLeave: (m: Meetup) => void;
  onCancel: (m: Meetup) => void;
}) {
  const sorted = [...meetups].sort((a, b) => {
    // Live meetups first, then cancelled; each in local date/time order.
    if (Boolean(a.cancelled_at) !== Boolean(b.cancelled_at)) return a.cancelled_at ? 1 : -1;
    return compareMeetups(a, b);
  });
  const live = meetups.filter((m) => !m.cancelled_at).length;
  const suggestion = suggestMeetup(event);

  return (
    <Stack gap="sm" data-testid="meetups">
      <SectionTitle count={live ? `${live} planned` : undefined}>Meetups</SectionTitle>
      {sorted.length === 0 ? (
        <Box style={{ border: '1px dashed var(--color-ink-border-strong)', padding: 16 }} data-testid="meetups-empty">
          <Text fw={700}>No meetups yet.</Text>
          <Text size="sm" c="var(--color-text-secondary)" mt={4}>
            {suggestion.prompt}
          </Text>
          <Button radius={0} size="xs" mt="sm" leftSection={<Plus size={14} />} onClick={() => onPost(suggestion)}>
            Post a {kindLabel(suggestion.kind).toLowerCase()}
          </Button>
        </Box>
      ) : (
        <>
          {sorted.map((m) => (
            <MeetupCard
              key={m.id}
              meetup={m}
              event={event}
              host={people.get(m.host_id)}
              rsvps={rsvps.filter((r) => r.meetup_id === m.id)}
              me={me}
              busy={busyId === m.id}
              onRsvp={() => onRsvp(m)}
              onLeave={() => onLeave(m)}
              onCancel={() => onCancel(m)}
            />
          ))}
        </>
      )}
      {sorted.length > 0 && (
        <Button
          radius={0}
          size="sm"
          variant="outline"
          leftSection={<Plus size={16} />}
          onClick={() => onPost()}
          style={{ alignSelf: 'flex-start' }}
        >
          Post a meetup
        </Button>
      )}
    </Stack>
  );
}
