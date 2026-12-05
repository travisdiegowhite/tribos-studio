/**
 * /events/:eventId — a race page: The Cafe at a race (docs/race-meetups.md).
 *
 * Logged-in only. A logged-out visitor (usually from an invite link) gets
 * InviteGate: name, date and going count, then signup and back here.
 *
 * Sections: header + map, who's going, meetups, race talk (forum threads
 * tagged with the event). With today's numbers most pages are empty, so every
 * section's empty state gives the rider something to do.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Anchor, Box, Center, Container, Loader, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useAuth } from '../contexts/AuthContext';
import { useUserPreferences } from '../contexts/UserPreferencesContext';
import AppShell from '../components/AppShell';
import SEO from '../components/SEO';
import ThreadComposerModal from '../components/forum/ThreadComposerModal';
import RaceHeader from '../components/events/race/RaceHeader';
import WhosGoing from '../components/events/race/WhosGoing';
import Meetups from '../components/events/race/Meetups';
import MeetupFormModal from '../components/events/race/MeetupFormModal';
import RaceThreads from '../components/events/race/RaceThreads';
import InviteGate from '../components/events/race/InviteGate';
import { fetchEvent, type CatalogEvent } from '../lib/events/eventCatalog';
import type { MeetupSuggestion } from '../lib/events/meetupFormat';
import {
  cancelMeetup,
  createMeetup,
  createRaceThread,
  fetchRacePage,
  fetchRacePrepCategory,
  removeAttendance,
  rsvp,
  setAttendance,
  unrsvp,
  type AttendStatus,
  type Meetup,
  type MeetupInput,
  type MyAttendance,
  type RacePageData,
} from '../lib/events/raceMeetups';
import { consumeInvite, inviteUrl, trackRace } from '../lib/events/raceTelemetry';

const DAY_MS = 86_400_000;

export default function RacePage() {
  const { eventId = '' } = useParams();
  const [params] = useSearchParams();
  const { isAuthenticated } = useAuth();
  const source = params.get('src');
  if (!isAuthenticated) return <InviteGate eventId={eventId} source={source} />;
  return <RacePageView eventId={eventId} source={source} />;
}

function RacePageView({ eventId, source }: { eventId: string; source: string | null }) {
  const { user } = useAuth();
  const me: string = user?.id ?? '';
  const { unitsPreference } = useUserPreferences();
  const isImperial = unitsPreference !== 'metric';
  const navigate = useNavigate();
  const phone = useMediaQuery('(max-width: 479px)');

  const [event, setEvent] = useState<CatalogEvent | null | undefined>(undefined);
  const [eventError, setEventError] = useState<string | null>(null);
  const [data, setData] = useState<RacePageData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [meetupForm, setMeetupForm] = useState<{ prefill: MeetupSuggestion | null } | null>(null);
  const [threadForm, setThreadForm] = useState<{ id: string; name: string; slug: string } | null>(null);
  const viewed = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void fetchEvent(eventId).then(({ event: row, error }) => {
      if (cancelled) return;
      setEvent(row);
      setEventError(error);
    });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  const reload = useCallback(async () => {
    setData(await fetchRacePage(eventId));
  }, [eventId]);
  useEffect(() => {
    void reload();
  }, [reload]);

  // Telemetry: the view, and the signup an invite link led to.
  useEffect(() => {
    if (viewed.current || !event) return;
    viewed.current = true;
    trackRace('race_page_viewed', { event_id: eventId, source });
    const invite = consumeInvite();
    if (invite?.event_id === eventId) {
      const created = user?.created_at ? Date.parse(user.created_at) : NaN;
      trackRace('race_invite_signup', {
        event_id: eventId,
        source: invite.source,
        new_account: Number.isFinite(created) && Date.now() - created < DAY_MS,
      });
    }
  }, [event, eventId, source, user?.created_at]);

  const mine: MyAttendance | undefined = useMemo(() => {
    const row = data?.attendees.find((a) => a.user_id === me);
    return row
      ? { event_id: row.event_id, status: row.status, show_on_page: row.show_on_page, distance_mi: row.distance_mi }
      : undefined;
  }, [data, me]);

  const fail = (message: string) => notifications.show({ color: 'red', title: "Couldn't save", message });

  const updateMine = async (patch: Partial<MyAttendance>) => {
    setBusy('attendance');
    const { error } = await setAttendance(me, eventId, {
      status: patch.status ?? mine?.status ?? 'going',
      show_on_page: patch.show_on_page ?? mine?.show_on_page ?? true,
      distance_mi: patch.distance_mi !== undefined ? patch.distance_mi : (mine?.distance_mi ?? null),
    });
    setBusy(null);
    if (error) return fail(error);
    if (patch.status) trackRace('race_going_set', { event_id: eventId, status: patch.status, from: 'race_page' });
    await reload();
  };

  const leave = async () => {
    setBusy('attendance');
    const error = await removeAttendance(me, eventId);
    setBusy(null);
    if (error) return fail(error);
    trackRace('race_going_set', { event_id: eventId, going: false, from: 'race_page' });
    await reload();
  };

  const onInvite = async () => {
    const url = inviteUrl(window.location.origin, eventId);
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    // Phones get the share sheet (Threads, Messages, …); desktops copy.
    if (coarse && typeof navigator.share === 'function' && event) {
      try {
        await navigator.share({ title: event.name, text: `Who's going to ${event.name}?`, url });
        trackRace('race_invite_copied', { event_id: eventId, method: 'share' });
      } catch {
        // dismissed
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      trackRace('race_invite_copied', { event_id: eventId, method: 'copy' });
      notifications.show({ color: 'dark', title: 'Link copied', message: 'Anyone with it can sign up and land here.' });
    } catch {
      notifications.show({ color: 'dark', title: 'Copy this link', message: url, autoClose: false });
    }
  };

  const postMeetup = async (input: MeetupInput): Promise<string | null> => {
    const { error } = await createMeetup(me, eventId, input);
    if (error) return error;
    trackRace('race_meetup_posted', { event_id: eventId, kind: input.kind, with_route: Boolean(input.route_id) });
    setMeetupForm(null);
    notifications.show({ color: 'dark', title: 'Meetup posted', message: 'Invite riders so they can join it.' });
    await reload();
    return null;
  };

  const withBusy = async (m: Meetup, run: () => Promise<string | null>, after?: () => void) => {
    setBusy(m.id);
    const error = await run();
    setBusy(null);
    if (error) notifications.show({ color: 'red', title: "Couldn't update the meetup", message: error });
    else after?.();
    await reload();
  };

  const startThread = async () => {
    const cat = await fetchRacePrepCategory();
    if (!cat) return fail('The Race Prep board is missing from the forum.');
    setThreadForm(cat);
  };

  const submitThread = async (input: { title: string; body: string; category_id: string }) => {
    const { id, error } = await createRaceThread(me, eventId, input);
    if (error || !id) {
      fail(error ?? 'Thread not saved');
      return false;
    }
    trackRace('race_thread_started', { event_id: eventId });
    navigate(`/community?thread=${id}`);
    return true;
  };

  let body;
  if (event === undefined) {
    body = (
      <Center py="xl">
        <Loader size="sm" />
      </Center>
    );
  } else if (!event) {
    body = (
      <Stack gap="xs" py="xl">
        <Text fw={700}>{eventError ? `Couldn't load this race: ${eventError}` : "We couldn't find that race."}</Text>
        <Anchor component={Link} to="/train?tab=events">
          Back to Find an event
        </Anchor>
      </Stack>
    );
  } else {
    body = (
      <Stack gap="xl">
        <RaceHeader event={event} isImperial={isImperial} mapSize={phone ? 200 : 240} onInvite={() => void onInvite()} />
        {data === null ? (
          <Center py="lg">
            <Loader size="sm" />
          </Center>
        ) : data.unavailable ? (
          <Box style={{ border: '1px dashed var(--color-ink-border-strong)', padding: 16 }}>
            <Text fw={700}>Race meetups are almost here.</Text>
            <Text size="sm" c="var(--color-text-secondary)" mt={4}>
              Who&apos;s going, meetups and race talk switch on shortly.
            </Text>
          </Box>
        ) : data.error ? (
          <Text c="var(--color-signal-text)" role="alert">
            Couldn&apos;t load this race page: {data.error}
          </Text>
        ) : (
          <>
            <WhosGoing
              event={event}
              attendees={data.attendees}
              people={data.people}
              me={me}
              mine={mine}
              isImperial={isImperial}
              busy={busy === 'attendance'}
              onSetStatus={(status: AttendStatus) => void updateMine({ status })}
              onLeave={() => void leave()}
              onSetVisible={(show_on_page) => void updateMine({ show_on_page })}
              onSetDistance={(distance_mi) => void updateMine({ distance_mi })}
            />
            <Meetups
              event={event}
              meetups={data.meetups}
              rsvps={data.rsvps}
              people={data.people}
              me={me}
              busyId={busy}
              onPost={(prefill) => setMeetupForm({ prefill: prefill ?? null })}
              onRsvp={(m) =>
                void withBusy(
                  m,
                  () => rsvp(m.id, me),
                  () => trackRace('race_meetup_rsvp', { event_id: eventId, kind: m.kind }),
                )
              }
              onLeave={(m) => void withBusy(m, () => unrsvp(m.id, me))}
              onCancel={(m) =>
                void withBusy(
                  m,
                  () => cancelMeetup(m.id),
                  () => trackRace('race_meetup_cancelled', { event_id: eventId }),
                )
              }
            />
            <RaceThreads threads={data.threads} people={data.people} me={me} onStart={() => void startThread()} />
          </>
        )}
      </Stack>
    );
  }

  return (
    <AppShell>
      <SEO title={event ? `${event.name} · tribos.studio` : 'Race · tribos.studio'} noindex />
      <Container size="md" py="xl">
        {body}
      </Container>
      {event && meetupForm && (
        <MeetupFormModal
          opened
          userId={me}
          eventDate={event.event_date}
          prefill={meetupForm.prefill}
          onClose={() => setMeetupForm(null)}
          onSubmit={postMeetup}
        />
      )}
      {threadForm && (
        <ThreadComposerModal
          opened
          onClose={() => setThreadForm(null)}
          categories={[threadForm]}
          onSubmit={submitThread}
        />
      )}
    </AppShell>
  );
}
