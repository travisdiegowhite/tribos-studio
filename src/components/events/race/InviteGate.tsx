/**
 * What a logged-out visitor sees on /events/:id — usually someone who tapped
 * an invite link (from Threads, a group chat, a club email).
 *
 * Race pages are logged-in only, so this shows the race name, its date with
 * the date status, and the going count, through event_invite_preview
 * (migration 145). No names, meetups or thread content.
 *
 * Signing up stashes the race page as the return path (utils/returnTo, the
 * same round trip the guest route builder uses), so the rider lands back here
 * after confirming their email or signing in with Google.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Anchor, Box, Button, Center, Group, Loader, Stack, Text } from '@mantine/core';
import StatusChip from '../StatusChip';
import SEO from '../../SEO';
import { supabase } from '../../../lib/supabase';
import { stashReturnTo } from '../../../utils/returnTo';
import { dateText, type CatalogEvent } from '../../../lib/events/eventCatalog';
import { stashInvite, trackRace } from '../../../lib/events/raceTelemetry';
import { riders } from '../../../lib/events/meetupFormat';

const display: CSSProperties = {
  fontFamily: 'var(--font-display)',
  fontWeight: 900,
  textTransform: 'uppercase',
  letterSpacing: '0.01em',
  lineHeight: 1,
};
const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

export interface InvitePreview {
  id: string;
  name: string;
  event_date: string;
  date_status: CatalogEvent['date_status'];
  date_label: string | null;
  previous_date: string | null;
  going: number;
}

/** The gate's headline. */
export function gateHeadline(p: Pick<InvitePreview, 'name' | 'going'>): string {
  return p.going > 0
    ? `${riders(p.going)} ${p.going === 1 ? 'is' : 'are'} going to ${p.name}.`
    : `Riders are planning for ${p.name}.`;
}

export default function InviteGate({ eventId, source }: { eventId: string; source: string | null }) {
  const navigate = useNavigate();
  const [preview, setPreview] = useState<InvitePreview | null | undefined>(undefined);
  const tracked = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void supabase.rpc('event_invite_preview', { p_event_id: eventId }).then(({ data, error }) => {
      if (cancelled) return;
      const row = !error && Array.isArray(data) ? (data[0] as InvitePreview | undefined) : undefined;
      setPreview(row ? { ...row, going: Number(row.going) || 0 } : null);
    });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  useEffect(() => {
    if (preview === undefined || tracked.current) return;
    tracked.current = true;
    const landing = { event_id: eventId, source, found: preview !== null, going: preview?.going ?? null };
    trackRace('race_invite_landed', landing);
    stashInvite({ event_id: eventId, source, landed_at: new Date().toISOString() });
  }, [preview, eventId, source]);

  const go = (mode: 'signup' | 'signin') => {
    stashReturnTo(`/events/${encodeURIComponent(eventId)}`);
    navigate(mode === 'signup' ? '/auth?mode=signup' : '/auth');
  };

  if (preview === undefined) {
    return (
      <Center h="60vh">
        <Loader size="sm" />
      </Center>
    );
  }

  return (
    <Box style={{ minHeight: '100vh', background: 'var(--color-bg)' }}>
      <SEO title={preview ? `${preview.name} on tribos.studio` : 'A race on tribos.studio'} noindex />
      <Center style={{ minHeight: '100vh', padding: 24 }}>
        <Stack gap="lg" maw={520} w="100%" data-testid="invite-gate">
          <Anchor component={Link} to="/" style={{ ...display, fontSize: 20, color: 'var(--color-ink)' }}>
            tribos
          </Anchor>
          {preview ? (
            <Box style={{ borderTop: '4px solid var(--color-ink)', paddingTop: 16 }}>
              <Group gap={8} wrap="wrap" align="center">
                <Text size="sm" style={mono}>
                  {dateText(preview as unknown as CatalogEvent)}
                </Text>
                <StatusChip event={preview} />
              </Group>
              <Text component="h1" m={0} mt={8} style={{ ...display, fontSize: 40 }}>
                {preview.name}
              </Text>
              <Text size="lg" fw={700} mt="md" data-testid="gate-headline">
                {gateHeadline(preview)}
              </Text>
              <Text size="sm" c="var(--color-text-secondary)" mt={4}>
                Sign up to see who and join a meetup: shakeout rides, course recon, carpools and places to stay.
              </Text>
            </Box>
          ) : (
            <Box style={{ borderTop: '4px solid var(--color-ink)', paddingTop: 16 }}>
              <Text component="h1" m={0} style={{ ...display, fontSize: 32 }}>
                You&apos;re invited to a race
              </Text>
              <Text size="sm" c="var(--color-text-secondary)" mt={8}>
                Sign up to see who&apos;s going and join a meetup.
              </Text>
            </Box>
          )}
          <Group gap="sm">
            <Button radius={0} size="md" onClick={() => go('signup')} data-testid="gate-signup">
              Sign up
            </Button>
            <Button radius={0} size="md" variant="subtle" onClick={() => go('signin')}>
              Log in
            </Button>
          </Group>
        </Stack>
      </Center>
    </Box>
  );
}
