/**
 * The race's talk: forum threads tagged with this event (forum_threads.event_id,
 * migration 145), newest activity first. Each opens in the forum, where replies,
 * reactions and notifications already work. New threads go in Race Prep.
 */

import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Box, Button, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { ChatsCircle, Plus } from '@phosphor-icons/react';
import { SectionTitle } from './WhosGoing';
import { timeAgo } from '../../../utils/timeAgo';
import type { Person, RaceThread } from '../../../lib/events/raceMeetups';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

export default function RaceThreads({
  threads,
  people,
  me,
  onStart,
}: {
  threads: RaceThread[];
  people: Map<string, Person>;
  me: string;
  onStart: () => void;
}) {
  return (
    <Stack gap="sm" data-testid="race-threads">
      <SectionTitle count={threads.length ? `${threads.length}` : undefined}>Race talk</SectionTitle>
      {threads.length === 0 ? (
        <Box style={{ border: '1px dashed var(--color-ink-border-strong)', padding: 16 }} data-testid="threads-empty">
          <Text fw={700}>No race talk yet.</Text>
          <Text size="sm" c="var(--color-text-secondary)" mt={4}>
            Ask about the course, tires, the weather or where to stay. Riders who add this race will see it here and
            in the Cafe.
          </Text>
        </Box>
      ) : (
        <Stack gap={0}>
          {threads.map((t) => (
            <UnstyledButton
              key={t.id}
              component={Link}
              to={`/community?thread=${t.id}`}
              style={{ borderBottom: '1px solid var(--color-border)', padding: '10px 0' }}
            >
              <Group justify="space-between" wrap="nowrap" gap="sm">
                <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                  <ChatsCircle size={18} style={{ flexShrink: 0 }} />
                  <Box style={{ minWidth: 0 }}>
                    <Text fw={600} truncate>
                      {t.title}
                    </Text>
                    <Text size="xs" c="var(--color-text-muted)">
                      {t.author_id === me ? 'You' : (people.get(t.author_id)?.name ?? 'Rider')} · {timeAgo(t.last_activity_at)}
                    </Text>
                  </Box>
                </Group>
                <Text size="xs" style={{ ...mono, flexShrink: 0 }}>
                  {t.reply_count} {t.reply_count === 1 ? 'reply' : 'replies'}
                </Text>
              </Group>
            </UnstyledButton>
          ))}
        </Stack>
      )}
      <Button
        radius={0}
        size="sm"
        variant="outline"
        leftSection={<Plus size={16} />}
        onClick={onStart}
        style={{ alignSelf: 'flex-start' }}
        data-testid="start-thread"
      >
        Start a thread
      </Button>
    </Stack>
  );
}
