/**
 * Train → Find an event: browse the curated event catalog and add an event to the season.
 *
 * Reads event_catalog (migrations 130/131, runs 137), which a weekly cron re-checks
 * against organizer sites (api/event-catalog-refresh.js). Every date carries
 * its status: most are projections and must never look official.
 * "Add to season" opens the race form prefilled; nothing is saved until the
 * athlete saves it. See docs/event-catalog.md.
 *
 * A Ride / Run filter appears when the catalog holds both; it starts on the
 * athlete's primary sport. Types and distance buckets follow it.
 *
 * Race meetups (migration 145, docs/race-meetups.md): each row has a one-tap
 * Going toggle with an undo, a visible-attendee count, and links to its race
 * page (/events/:id). Until 145 is applied, Going and counts stay hidden.
 * Rows carry a location map and a type color (src/lib/events/eventVisuals.ts).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Group,
  Loader,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import EventRow from '../events/EventRow';
import TypeLegend from '../events/TypeLegend';
import {
  fetchAttendeeCounts,
  fetchMyAttendance,
  fetchSeasonCatalogIds,
  removeAttendance,
  setAttendance,
  type Counts,
  type MyAttendance,
} from '../../lib/events/raceMeetups';
import { trackRace } from '../../lib/events/raceTelemetry';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { getTodayString } from '../../utils/dateUtils';
import RaceGoalModal from '../RaceGoalModal';
import { loadSportProfile } from '../../utils/sportProfile';
import type { RacePrefill } from '../../lib/season/raceSearch';
import {
  EMPTY_FILTERS,
  REGIONS,
  eventTypesFor,
  sportOfDiscipline,
  eventToPrefill,
  fetchUpcomingEvents,
  filterEvents,
  formatMonth,
  groupByMonth,
  monthsOf,
  statesOf,
  type CatalogEvent,
  type DistanceBucket,
  type EventFilters,
  type EventSport,
} from '../../lib/events/eventCatalog';

const display: CSSProperties = {
  fontFamily: 'var(--font-display)',
  fontWeight: 900,
  textTransform: 'uppercase',
  letterSpacing: '0.01em',
  lineHeight: 1,
};
const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

/** Rows rendered before "Show more", so a phone isn't handed 500 rows at once. */
const PAGE = 120;

const nameDateKey = (name: string, date: string) => `${name.trim().toLowerCase()}|${date}`;

export default function EventsTab({ isImperial = false }: { isImperial?: boolean }) {
  const { user } = useAuth();
  const today = getTodayString();
  const [events, setEvents] = useState<CatalogEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<EventFilters>(EMPTY_FILTERS);
  const [shown, setShown] = useState(PAGE);
  const [form, setForm] = useState<'new' | RacePrefill | null>(null);
  // The rider's upcoming races, to mark events already in their season.
  const [seasonKeys, setSeasonKeys] = useState<Set<string>>(new Set());
  const [seasonIds, setSeasonIds] = useState<Set<string>>(new Set());
  const [mine, setMine] = useState<Map<string, MyAttendance>>(new Map());
  const [counts, setCounts] = useState<Map<string, Counts>>(new Map());
  const [goingAvailable, setGoingAvailable] = useState(false);
  // The catalog event behind the open race form, so a save can offer Going.
  const formEvent = useRef<CatalogEvent | null>(null);
  const savedDistance = useRef<number | null>(null);
  const phone = useMediaQuery('(max-width: 479px)');
  const mapSize = phone ? 56 : 72;

  useEffect(() => {
    let cancelled = false;
    void fetchUpcomingEvents(today).then(({ events: rows, error: err }) => {
      if (cancelled) return;
      setEvents(rows);
      setError(err);
    });
    return () => {
      cancelled = true;
    };
  }, [today]);

  // Start on the athlete's primary sport (fail-soft: cycling).
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void loadSportProfile(user.id).then(({ profile }) => {
      if (cancelled) return;
      const sport: EventSport = profile.primarySport === 'running' ? 'running' : 'cycling';
      setFilters((f) => (f.sport === 'all' ? { ...f, sport } : f));
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // In your season: by catalog id (migration 145), with name + date as the
  // fallback for races saved before the link existed.
  const loadSeason = useCallback(async () => {
    if (!user?.id) return;
    const [{ data }, ids] = await Promise.all([
      supabase.from('race_goals').select('name, race_date').eq('user_id', user.id).gte('race_date', today),
      fetchSeasonCatalogIds(user.id, today),
    ]);
    setSeasonKeys(new Set((data ?? []).map((r: { name: string; race_date: string }) => nameDateKey(r.name, r.race_date))));
    setSeasonIds(ids);
  }, [user?.id, today]);
  useEffect(() => {
    void loadSeason();
  }, [loadSeason]);

  // Who's going: the rider's own rows and visible counts per event.
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void fetchMyAttendance(user.id).then(({ mine: rows, unavailable }) => {
      if (cancelled) return;
      setMine(rows);
      setGoingAvailable(!unavailable);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);
  useEffect(() => {
    if (!events || events.length === 0 || !goingAvailable) return;
    let cancelled = false;
    void fetchAttendeeCounts(events.map((e) => e.id)).then(({ counts: rows }) => {
      if (!cancelled) setCounts(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [events, goingAvailable]);

  const isInSeason = (e: CatalogEvent) => seasonIds.has(e.id) || seasonKeys.has(nameDateKey(e.name, e.event_date));

  /** Apply an attendance change locally: the rider's row and the visible count. */
  const applyLocal = (eventId: string, before: MyAttendance | undefined, after: MyAttendance | undefined) => {
    setMine((m) => {
      const next = new Map(m);
      if (after) next.set(eventId, after);
      else next.delete(eventId);
      return next;
    });
    const visibleGoing = (a?: MyAttendance) => (a && a.status === 'going' && a.show_on_page ? 1 : 0);
    const visibleInterested = (a?: MyAttendance) => (a && a.status === 'interested' && a.show_on_page ? 1 : 0);
    setCounts((c) => {
      const next = new Map(c);
      const cur = next.get(eventId) ?? { going: 0, interested: 0 };
      next.set(eventId, {
        going: Math.max(0, cur.going - visibleGoing(before) + visibleGoing(after)),
        interested: Math.max(0, cur.interested - visibleInterested(before) + visibleInterested(after)),
      });
      return next;
    });
  };

  /** Write `after` for an event (undefined = remove), reverting the local change on failure. */
  const writeAttendance = async (event: CatalogEvent, before: MyAttendance | undefined, after: MyAttendance | undefined) => {
    if (!user?.id) return false;
    applyLocal(event.id, before, after);
    const err = after
      ? (await setAttendance(user.id, event.id, { status: after.status, show_on_page: after.show_on_page, distance_mi: after.distance_mi })).error
      : await removeAttendance(user.id, event.id);
    if (err) {
      applyLocal(event.id, after, before);
      notifications.show({ color: 'red', title: "Couldn't update", message: err });
      return false;
    }
    return true;
  };

  // One tap, no modal, with an undo.
  const toggleGoing = async (event: CatalogEvent) => {
    const before = mine.get(event.id);
    const turningOn = before?.status !== 'going';
    const after: MyAttendance | undefined = turningOn
      ? { event_id: event.id, status: 'going', show_on_page: before?.show_on_page ?? true, distance_mi: before?.distance_mi ?? null }
      : undefined;
    const ok = await writeAttendance(event, before, after);
    if (!ok) return;
    trackRace('race_going_set', { event_id: event.id, going: turningOn, from: 'list' });
    const id = `going-${event.id}`;
    const undo = async () => {
      notifications.hide(id);
      if (await writeAttendance(event, after, before)) trackRace('race_going_undone', { event_id: event.id });
    };
    notifications.show({
      id,
      color: 'dark',
      autoClose: 6000,
      message: (
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Text size="sm">
            {turningOn
              ? after?.show_on_page
                ? `You're going to ${event.name}. Riders on the race page can see you.`
                : `You're going to ${event.name}. Only you can see it.`
              : `Removed you from ${event.name}.`}
          </Text>
          <Button size="compact-xs" radius={0} variant="outline" onClick={() => void undo()}>
            Undo
          </Button>
        </Group>
      ),
    });
  };

  // After saving a catalog race to the season, offer one tap to show up on the
  // race page. Saving stays private unless they take it.
  const offerGoing = (event: CatalogEvent) => {
    if (!goingAvailable || mine.get(event.id)?.status === 'going') return;
    const id = `offer-${event.id}`;
    notifications.show({
      id,
      color: 'dark',
      autoClose: 10000,
      message: (
        <Stack gap={6}>
          <Text size="sm">Show me as going on the race page?</Text>
          <Group gap="xs">
            <Button
              size="compact-xs"
              radius={0}
              onClick={() => {
                notifications.hide(id);
                const before = mine.get(event.id);
                void writeAttendance(event, before, {
                  event_id: event.id,
                  status: 'going',
                  show_on_page: true,
                  distance_mi: savedDistance.current,
                }).then((ok) => {
                  if (ok) trackRace('race_going_offer_accepted', { event_id: event.id });
                });
              }}
            >
              Show me as going
            </Button>
            <Button size="compact-xs" radius={0} variant="subtle" onClick={() => notifications.hide(id)}>
              Keep it private
            </Button>
          </Group>
        </Stack>
      ),
    });
  };

  const set = (patch: Partial<EventFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setShown(PAGE);
  };

  const all = useMemo(() => events ?? [], [events]);
  const sportsInCatalog = useMemo(() => new Set(all.map((e) => sportOfDiscipline(e.discipline))), [all]);
  const hasBoth = sportsInCatalog.size > 1;
  // The sport the type and distance filters speak for; null when "All" spans both.
  const filterSport: 'cycling' | 'running' | null =
    filters.sport !== 'all' ? filters.sport : hasBoth ? null : ([...sportsInCatalog][0] ?? 'cycling');
  const filtered = useMemo(() => filterEvents(all, filters), [all, filters]);
  const groups = useMemo(() => groupByMonth(filtered.slice(0, shown)), [filtered, shown]);
  const months = useMemo(() => monthsOf(all), [all]);
  const states = useMemo(() => statesOf(all), [all]);
  const lastChecked = useMemo(
    () => all.reduce<string | null>((max, e) => (e.last_checked_at && (!max || e.last_checked_at > max) ? e.last_checked_at : max), null),
    [all],
  );
  const filtering = JSON.stringify({ ...filters, sport: 'all' }) !== JSON.stringify(EMPTY_FILTERS);
  const clearFilters = () => set({ ...EMPTY_FILTERS, sport: filters.sport });

  const unit = isImperial ? 'mi' : 'km';
  const distanceLabels: Record<DistanceBucket, string> =
    filterSport === 'running'
      ? { any: 'Any', short: '≤10K', mid: 'Half', long: 'Marathon', ultra: 'Ultra' }
      : isImperial
        ? { any: 'Any', short: '<50', mid: '50–100', long: '100–200', ultra: '200+' }
        : { any: 'Any', short: '<80', mid: '80–160', long: '160–320', ultra: '320+' };
  const typeOptions = eventTypesFor(filterSport ?? 'all');
  const intro =
    sportsInCatalog.has('running') && sportsInCatalog.has('cycling')
      ? 'US gravel and running events'
      : sportsInCatalog.has('running')
        ? 'US running events'
        : 'US gravel events';

  if (events === null) {
    return (
      <Group justify="center" py="xl">
        <Loader size="sm" />
      </Group>
    );
  }

  return (
    <Stack gap="lg" py="md">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Box>
          <Text component="h2" m={0} style={{ ...display, fontSize: 32 }}>
            Find an event
          </Text>
          <Text size="sm" c="var(--color-text-secondary)" mt={6}>
            {intro} for the coming season. Most dates are estimates from last year until the organizer
            announces them.
          </Text>
        </Box>
        <Button
          radius={0}
          size="sm"
          variant="subtle"
          onClick={() => {
            formEvent.current = null;
            setForm('new');
          }}
        >
          Add an event that&apos;s not listed
        </Button>
      </Group>

      <Stack gap="xs">
        {hasBoth && (
          <SegmentedControl
            radius={0}
            size="xs"
            value={filters.sport}
            onChange={(v) => set({ sport: v as EventSport, type: null, distance: 'any' })}
            data={[
              { value: 'cycling', label: 'Ride' },
              { value: 'running', label: 'Run' },
              { value: 'all', label: 'All' },
            ]}
            aria-label="Sport"
            data-testid="events-sport"
            style={{ alignSelf: 'flex-start' }}
          />
        )}
        <TextInput
          radius={0}
          placeholder="Search by name, town or series"
          value={filters.query}
          onChange={(e) => set({ query: e.currentTarget.value })}
          aria-label="Search events"
        />
        <Group gap="xs" wrap="wrap">
          <Select
            radius={0}
            size="xs"
            placeholder="Region"
            data={[...REGIONS]}
            value={filters.region}
            onChange={(v) => set({ region: v })}
            clearable
            w={150}
            aria-label="Region"
          />
          <Select
            radius={0}
            size="xs"
            placeholder="State"
            data={states}
            value={filters.state}
            onChange={(v) => set({ state: v })}
            clearable
            searchable
            w={100}
            aria-label="State"
          />
          <Select
            radius={0}
            size="xs"
            placeholder="Month"
            data={months.map((m) => ({ value: m, label: formatMonth(m) }))}
            value={filters.month}
            onChange={(v) => set({ month: v })}
            clearable
            w={150}
            aria-label="Month"
          />
          <Select
            radius={0}
            size="xs"
            placeholder="Type"
            data={typeOptions}
            value={filters.type}
            onChange={(v) => set({ type: v })}
            clearable
            w={140}
            aria-label="Event type"
          />
        </Group>
        <Group gap="md" wrap="wrap" align="center">
          {filterSport !== null && (
          <Group gap={6} wrap="nowrap" align="center">
            <Text size="xs" c="var(--color-text-secondary)">
              Distance{filterSport === 'running' ? '' : ` (${unit})`}
            </Text>
            <SegmentedControl
              radius={0}
              size="xs"
              value={filters.distance}
              onChange={(v) => set({ distance: v as DistanceBucket })}
              data={(Object.keys(distanceLabels) as DistanceBucket[]).map((value) => ({ value, label: distanceLabels[value] }))}
            />
          </Group>
          )}
          <Checkbox
            size="xs"
            radius={0}
            label="Confirmed dates only"
            checked={filters.confirmedOnly}
            onChange={(e) => set({ confirmedOnly: e.currentTarget.checked })}
          />
        </Group>
      </Stack>

      <Group justify="space-between" align="center">
        <Text size="sm" c="var(--color-text-secondary)" style={mono}>
          {filtered.length} of {all.length} events
        </Text>
        {filtering && (
          <Button radius={0} size="xs" variant="subtle" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </Group>

      {error && (
        <Text size="sm" c="var(--color-signal-text)" role="alert">
          Couldn&apos;t load events: {error}
        </Text>
      )}
      {!error && all.length === 0 && (
        <Box style={{ border: '1px solid var(--color-border)', padding: 20 }}>
          <Text fw={700}>No events listed yet.</Text>
          <Text size="sm" c="var(--color-text-secondary)" mt={4}>
            You can still add your own event to the season.
          </Text>
        </Box>
      )}
      {all.length > 0 && filtered.length === 0 && (
        <Text size="sm" c="var(--color-text-secondary)">
          No events match. Try fewer filters, or add the event yourself.
        </Text>
      )}

      {all.length > 0 && filtered.length > 0 && <TypeLegend showRuns={filterSport !== 'cycling'} />}

      {groups.map(([month, list]) => (
        <Box key={month}>
          <Group
            component="h3"
            m={0}
            justify="space-between"
            align="baseline"
            wrap="nowrap"
            data-testid="month-band"
            style={{
              ...display,
              fontSize: 20,
              background: 'var(--color-ink)',
              color: 'var(--tribos-on-ink)',
              padding: '8px 10px 6px',
            }}
          >
            <span>{formatMonth(month)}</span>
            <span style={{ fontSize: 14 }}>
              {list.length} {list.length === 1 ? 'event' : 'events'}
            </span>
          </Group>
          <Box>
            {list.map((e) => (
              <EventRow
                key={e.id}
                event={e}
                isImperial={isImperial}
                inSeason={isInSeason(e)}
                mine={mine.get(e.id)}
                counts={counts.get(e.id)}
                goingAvailable={goingAvailable}
                mapSize={mapSize}
                onAdd={(ev, mi) => {
                  formEvent.current = ev;
                  savedDistance.current = mi;
                  setForm(eventToPrefill(ev, mi));
                }}
                onToggleGoing={(ev) => void toggleGoing(ev)}
              />
            ))}
          </Box>
        </Box>
      ))}
      {filtered.length > shown && (
        <Button radius={0} variant="outline" onClick={() => setShown((n) => n + PAGE)} style={{ alignSelf: 'center' }}>
          Show more ({filtered.length - shown} left)
        </Button>
      )}

      <Text size="xs" c="var(--color-text-muted)">
        Dates are re-checked against organizer sites every week
        {lastChecked ? `; the last check ran ${lastChecked.slice(0, 10)}` : ''}. Not every event is listed: some states
        are thin, so add yours if it&apos;s missing.
      </Text>

      {form !== null && (
        <RaceGoalModal
          opened
          onClose={() => {
            setForm(null);
            formEvent.current = null;
          }}
          raceGoal={form === 'new' ? null : form}
          isImperial={isImperial}
          onSaved={() => {
            const ev = form !== 'new' ? formEvent.current : null;
            setForm(null);
            formEvent.current = null;
            void loadSeason();
            if (ev) offerGoing(ev);
          }}
        />
      )}
    </Stack>
  );
}
