/**
 * Who's going: visible attendees with names from event_people (migration
 * 145; other riders' profiles aren't readable directly), counts, and the
 * viewer's own controls.
 */

import type { CSSProperties } from 'react';
import { Avatar, Box, Button, Group, Select, Stack, Switch, Text, Tooltip } from '@mantine/core';
import type { CatalogEvent } from '../../../lib/events/eventCatalog';
import type { AttendStatus, Attendee, MyAttendance, Person } from '../../../lib/events/raceMeetups';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };
const SHOWN = 24;

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

export function SectionTitle({ children, count }: { children: string; count?: string }) {
  return (
    <Group
      component="h2"
      m={0}
      justify="space-between"
      align="baseline"
      style={{
        fontFamily: 'var(--font-display)',
        fontWeight: 900,
        textTransform: 'uppercase',
        fontSize: 22,
        lineHeight: 1,
        borderBottom: '1px solid var(--color-ink)',
        paddingBottom: 6,
      }}
    >
      <span>{children}</span>
      {count && <span style={{ ...mono, fontSize: 13, fontWeight: 700, textTransform: 'none' }}>{count}</span>}
    </Group>
  );
}

export default function WhosGoing({
  event,
  attendees,
  people,
  me,
  mine,
  isImperial,
  busy,
  onSetStatus,
  onLeave,
  onSetVisible,
  onSetDistance,
}: {
  event: CatalogEvent;
  attendees: Attendee[];
  people: Map<string, Person>;
  me: string;
  mine: MyAttendance | undefined;
  isImperial: boolean;
  busy: boolean;
  onSetStatus: (s: AttendStatus) => void;
  onLeave: () => void;
  onSetVisible: (v: boolean) => void;
  onSetDistance: (mi: number | null) => void;
}) {
  // Counts are what other riders see: visible rows only, so a hidden viewer
  // isn't counted for themselves.
  const visible = attendees.filter((a) => a.show_on_page);
  const going = visible.filter((a) => a.status === 'going');
  const interested = visible.filter((a) => a.status === 'interested');
  const listed = [...going, ...interested].slice(0, SHOWN);
  const more = going.length + interested.length - listed.length;
  const dist = (mi: number | null) =>
    mi == null ? null : isImperial ? `${Math.round(mi)} mi` : `${Math.round(mi * 1.609344)} km`;
  const countText = [`${going.length} going`, interested.length ? `${interested.length} interested` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <Stack gap="sm" data-testid="whos-going">
      <SectionTitle count={countText}>Who&apos;s going</SectionTitle>

      {listed.length === 0 ? (
        <Box style={{ border: '1px dashed var(--color-ink-border-strong)', padding: 16 }} data-testid="going-empty">
          <Text fw={700}>You&apos;d be the first.</Text>
          <Text size="sm" c="var(--color-text-secondary)" mt={4}>
            Mark yourself going and post a shakeout ride. Riders who add this race will see it.
          </Text>
        </Box>
      ) : (
        <Group gap="sm" wrap="wrap">
          {listed.map((a) => {
            const p = people.get(a.user_id);
            const name = a.user_id === me ? 'You' : (p?.name ?? 'Rider');
            const sub = [a.status === 'interested' ? 'interested' : null, dist(a.distance_mi)].filter(Boolean).join(' · ');
            return (
              <Group key={a.id} gap={8} wrap="nowrap" style={{ minWidth: 140 }}>
                <Avatar src={p?.avatar_url ?? null} radius={0} size={32} alt="" color="dark">
                  {initials(p?.name ?? 'Rider')}
                </Avatar>
                <Box style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600} truncate>
                    {name}
                  </Text>
                  {sub && (
                    <Text size="xs" c="var(--color-text-muted)" style={mono}>
                      {sub}
                    </Text>
                  )}
                </Box>
              </Group>
            );
          })}
          {more > 0 && (
            <Text size="sm" style={mono}>
              +{more} more
            </Text>
          )}
        </Group>
      )}

      <Group gap="xs" wrap="wrap" align="center" data-testid="my-status">
        <Button
          radius={0}
          size="xs"
          color="dark"
          variant={mine?.status === 'going' ? 'filled' : 'outline'}
          aria-pressed={mine?.status === 'going'}
          loading={busy && mine?.status !== 'going'}
          onClick={() => onSetStatus('going')}
        >
          Going
        </Button>
        <Button
          radius={0}
          size="xs"
          color="dark"
          variant={mine?.status === 'interested' ? 'filled' : 'outline'}
          aria-pressed={mine?.status === 'interested'}
          onClick={() => onSetStatus('interested')}
        >
          Interested
        </Button>
        {mine && (
          <Button radius={0} size="xs" variant="subtle" color="gray" onClick={onLeave}>
            Not going
          </Button>
        )}
        {mine && event.distances_mi.length > 1 && (
          <Select
            radius={0}
            size="xs"
            w={120}
            placeholder="Distance"
            aria-label="Your distance"
            value={mine.distance_mi == null ? null : String(mine.distance_mi)}
            onChange={(v) => onSetDistance(v == null ? null : Number(v))}
            data={event.distances_mi.map((mi) => ({ value: String(mi), label: dist(mi) ?? '' }))}
            clearable
          />
        )}
        {mine && (
          <Tooltip label="Off: only you see that you're going" withArrow>
            <Switch
              size="xs"
              label="Show me on this page"
              checked={mine.show_on_page}
              onChange={(e) => onSetVisible(e.currentTarget.checked)}
            />
          </Tooltip>
        )}
      </Group>
    </Stack>
  );
}
