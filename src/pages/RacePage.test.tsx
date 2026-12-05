import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { CatalogEvent } from '../lib/events/eventCatalog';
import type { Meetup, RacePageData } from '../lib/events/raceMeetups';

const auth = vi.hoisted(() => ({ isAuthenticated: true, user: { id: 'me', created_at: '2020-01-01T00:00:00Z' } as { id: string; created_at: string } | null }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../contexts/UserPreferencesContext', () => ({ useUserPreferences: () => ({ unitsPreference: 'imperial' }) }));
vi.mock('../components/AppShell', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('../components/SEO', () => ({ default: () => null }));
vi.mock('../components/events/map/LazyEventLocationMap', () => ({ default: () => <div data-testid="map" /> }));
const tracked = vi.hoisted(() => [] as [string, Record<string, unknown>][]);
vi.mock('../lib/events/raceTelemetry', async () => {
  const actual = await vi.importActual<typeof import('../lib/events/raceTelemetry')>('../lib/events/raceTelemetry');
  return { ...actual, trackRace: (e: string, p: Record<string, unknown>) => tracked.push([e, p]) };
});

const ev = (over: Partial<CatalogEvent> = {}): CatalogEvent => ({
  id: 'unbound-gravel-ks',
  name: 'Unbound Gravel',
  discipline: 'gravel',
  city: 'Emporia',
  state: 'KS',
  region: 'Texas & Plains',
  event_date: '2027-05-29',
  date_status: 'est',
  date_label: null,
  previous_date: '2026-05-30',
  event_type: 'Race',
  distances_text: '100 / 200 mi',
  distances_mi: [100, 200],
  max_distance_mi: 200,
  series: null,
  url: 'https://example.com',
  notes: null,
  last_checked_at: null,
  lat: 38.4,
  lng: -96.19,
  ...over,
});

const meetup = (over: Partial<Meetup> = {}): Meetup => ({
  id: 'm1',
  event_id: 'unbound-gravel-ks',
  host_id: 'host',
  kind: 'shakeout',
  title: 'Shakeout from the coffee shop',
  details: null,
  meet_date: '2027-05-28',
  meet_time: '07:00:00',
  place_name: 'Radius Brewing',
  route_id: null,
  capacity: null,
  cancelled_at: null,
  created_at: '2026-12-01T00:00:00Z',
  ...over,
});

const page = vi.hoisted(() => ({
  event: null as CatalogEvent | null,
  data: null as unknown as RacePageData,
  rsvpError: null as string | null,
  routes: [] as { id: string; name: string; visibility: string; is_private: boolean; distance_km: number }[],
}));
const calls = vi.hoisted(() => ({ rsvp: 0, created: [] as unknown[], visibility: [] as unknown[], attendance: [] as unknown[] }));

vi.mock('../lib/events/eventCatalog', async () => {
  const actual = await vi.importActual<typeof import('../lib/events/eventCatalog')>('../lib/events/eventCatalog');
  return { ...actual, fetchEvent: vi.fn(async () => ({ event: page.event, error: null })) };
});
vi.mock('../lib/events/raceMeetups', async () => {
  const actual = await vi.importActual<typeof import('../lib/events/raceMeetups')>('../lib/events/raceMeetups');
  return {
    ...actual,
    fetchRacePage: vi.fn(async () => page.data),
    rsvp: vi.fn(async () => {
      calls.rsvp += 1;
      return page.rsvpError;
    }),
    unrsvp: vi.fn(async () => null),
    cancelMeetup: vi.fn(async () => null),
    setAttendance: vi.fn(async (_u: string, _e: string, patch: unknown) => {
      calls.attendance.push(patch);
      return { row: patch, error: null };
    }),
    removeAttendance: vi.fn(async () => null),
    createMeetup: vi.fn(async (_u: string, _e: string, input: unknown) => {
      calls.created.push(input);
      return { meetup: input, error: null };
    }),
    fetchOwnRoutes: vi.fn(async () => page.routes),
    fetchRacePrepCategory: vi.fn(async () => ({ id: 'cat', name: 'Race Prep', slug: 'race-prep' })),
  };
});
vi.mock('../utils/routesService', () => ({
  setRouteVisibility: vi.fn(async (id: string, v: string) => {
    calls.visibility.push([id, v]);
    return { id, visibility: v };
  }),
}));
const preview = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('../lib/supabase', () => ({
  supabase: { rpc: vi.fn(async () => ({ data: preview.rows, error: null })) },
}));

import RacePage from './RacePage';

const emptyData = (over: Partial<RacePageData> = {}): RacePageData => ({
  attendees: [],
  meetups: [],
  rsvps: [],
  threads: [],
  people: new Map(),
  unavailable: false,
  error: null,
  ...over,
});

const renderPage = (path = '/events/unbound-gravel-ks') =>
  render(
    <MantineProvider>
      <Notifications />
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/events/:eventId" element={<RacePage />} />
          <Route path="/auth" element={<div data-testid="auth-page" />} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );

beforeEach(() => {
  auth.isAuthenticated = true;
  auth.user = { id: 'me', created_at: '2020-01-01T00:00:00Z' };
  page.event = ev();
  page.data = emptyData();
  page.rsvpError = null;
  page.routes = [];
  calls.rsvp = 0;
  calls.created = [];
  calls.visibility = [];
  calls.attendance = [];
  tracked.length = 0;
  preview.rows = [];
  localStorage.clear();
});

describe('RacePage, empty', () => {
  it('gives the rider something to do in every section', async () => {
    renderPage();
    expect(await screen.findByText('Unbound Gravel')).toBeInTheDocument();
    expect(await screen.findByTestId('going-empty')).toHaveTextContent("You'd be the first.");
    expect(screen.getByTestId('meetups-empty')).toHaveTextContent('An easy spin the day before');
    expect(screen.getByRole('button', { name: /Post a shakeout ride/ })).toBeInTheDocument();
    expect(screen.getByTestId('threads-empty')).toBeInTheDocument();
    expect(screen.getByTestId('invite-riders')).toBeInTheDocument();
  });

  it('keeps an estimated date looking unofficial in the header', async () => {
    renderPage();
    await screen.findByText('Unbound Gravel');
    expect(screen.getAllByTestId('status-chip')[0]).toHaveTextContent('Est. from 2026');
  });

  it('prefills the suggested shakeout for the day before', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Post a shakeout ride/ }));
    expect(await screen.findByDisplayValue('2027-05-28')).toBeInTheDocument();
    expect(screen.getByDisplayValue('08:00')).toBeInTheDocument();
  });

  it('marks the rider going in one tap', async () => {
    renderPage();
    const status = await screen.findByTestId('my-status');
    fireEvent.click(within(status).getByRole('button', { name: 'Going' }));
    await waitFor(() => expect(calls.attendance).toHaveLength(1));
    expect(calls.attendance[0]).toMatchObject({ status: 'going', show_on_page: true });
  });

  it('says the feature is coming when migration 145 is not applied', async () => {
    page.data = emptyData({ unavailable: true });
    renderPage();
    expect(await screen.findByText('Race meetups are almost here.')).toBeInTheDocument();
    expect(screen.queryByTestId('whos-going')).toBeNull();
  });
});

describe('RacePage, with people and meetups', () => {
  it('lists visible riders by display name and counts going', async () => {
    page.data = emptyData({
      attendees: [
        { id: 'a1', event_id: 'unbound-gravel-ks', user_id: 'r1', status: 'going', show_on_page: true, distance_mi: 200, created_at: '1' },
        { id: 'a2', event_id: 'unbound-gravel-ks', user_id: 'r2', status: 'interested', show_on_page: true, distance_mi: null, created_at: '2' },
        { id: 'a3', event_id: 'unbound-gravel-ks', user_id: 'me', status: 'going', show_on_page: false, distance_mi: null, created_at: '3' },
      ],
      people: new Map([
        ['r1', { user_id: 'r1', name: 'Sam G', avatar_url: null }],
        ['r2', { user_id: 'r2', name: 'Alex', avatar_url: null }],
      ]),
    });
    renderPage();
    const section = await screen.findByTestId('whos-going');
    expect(within(section).getByText('Sam G')).toBeInTheDocument();
    expect(within(section).getByText('200 mi')).toBeInTheDocument();
    // The hidden viewer isn't counted or listed for others.
    expect(within(section).getByText('1 going · 1 interested')).toBeInTheDocument();
    expect(within(section).queryByText('You')).toBeNull();
    expect(within(section).getByLabelText('Show me on this page')).not.toBeChecked();
  });

  it('shows the meetup time exactly as stored, with the race date caveat', async () => {
    page.data = emptyData({ meetups: [meetup()] });
    renderPage();
    const card = await screen.findByTestId('meetup-card');
    expect(within(card).getByTestId('meetup-when')).toHaveTextContent('Fri, May 28, 2027 · 7:00 AM');
    expect(within(card).getByTestId('status-chip')).toHaveTextContent('Est. from 2026');
  });

  it('tells the second rider for the last spot that it filled', async () => {
    page.data = emptyData({ meetups: [meetup({ capacity: 2 })], rsvps: [{ meetup_id: 'm1', user_id: 'x' }] });
    page.rsvpError = 'That meetup just filled up. Ask the host in the race thread, or post your own.';
    renderPage();
    fireEvent.click(await screen.findByTestId('meetup-rsvp'));
    expect(await screen.findByText(/just filled up/)).toBeInTheDocument();
    expect(calls.rsvp).toBe(1);
  });

  it('disables RSVP on a full meetup and strikes through a cancelled one', async () => {
    page.data = emptyData({
      meetups: [
        meetup({ id: 'm1', capacity: 2 }),
        meetup({ id: 'm2', title: 'Cancelled spin', cancelled_at: '2026-12-02T00:00:00Z' }),
      ],
      rsvps: [
        { meetup_id: 'm1', user_id: 'x' },
        { meetup_id: 'm1', user_id: 'y' },
      ],
    });
    renderPage();
    const cards = await screen.findAllByTestId('meetup-card');
    expect(within(cards[0]).getByRole('button', { name: 'Full' })).toBeDisabled();
    expect(within(cards[0]).getByTestId('meetup-count')).toHaveTextContent('2 / 2');
    expect(cards[1]).toHaveAttribute('data-cancelled', 'true');
    expect(within(cards[1]).getByText('Cancelled spin')).toHaveStyle({ textDecoration: 'line-through' });
    expect(within(cards[1]).queryByRole('button', { name: "I'm in" })).toBeNull();
  });

  it('asks before attaching a private route, and makes it unlisted only on yes', async () => {
    page.routes = [{ id: 'r-priv', name: 'Shakeout loop', visibility: 'private', is_private: true, distance_km: 20 }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Post a shakeout ride/ }));
    const select = await screen.findByRole('textbox', { name: 'Attach a route (optional)' });
    await waitFor(() => expect(select).not.toBeDisabled());
    fireEvent.click(select);
    fireEvent.click(await screen.findByText('Shakeout loop (private)'));
    fireEvent.click(screen.getByTestId('meetup-submit'));
    expect(await screen.findByTestId('unlisted-prompt')).toHaveTextContent('Make it unlisted?');
    fireEvent.click(screen.getByRole('button', { name: 'Make it unlisted and post' }));
    await waitFor(() => expect(calls.created).toHaveLength(1));
    expect(calls.visibility).toEqual([['r-priv', 'unlisted']]);
    expect(calls.created[0]).toMatchObject({ route_id: 'r-priv', meet_date: '2027-05-28', meet_time: '08:00' });
  });

  it('posts without the route when the host says no', async () => {
    page.routes = [{ id: 'r-priv', name: 'Shakeout loop', visibility: 'private', is_private: true, distance_km: 20 }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Post a shakeout ride/ }));
    const select = await screen.findByRole('textbox', { name: 'Attach a route (optional)' });
    await waitFor(() => expect(select).not.toBeDisabled());
    fireEvent.click(select);
    fireEvent.click(await screen.findByText('Shakeout loop (private)'));
    fireEvent.click(screen.getByTestId('meetup-submit'));
    fireEvent.click(await screen.findByRole('button', { name: /No, don.t attach it/ }));
    expect(calls.visibility).toEqual([]);
    fireEvent.click(screen.getByTestId('meetup-submit'));
    await waitFor(() => expect(calls.created).toHaveLength(1));
    expect(calls.created[0]).toMatchObject({ route_id: null });
  });
});

describe('Invite gate (logged out)', () => {
  beforeEach(() => {
    auth.isAuthenticated = false;
    auth.user = null;
  });

  it('shows only the name, date and going count, then signs up back to the race page', async () => {
    preview.rows = [
      { id: 'unbound-gravel-ks', name: 'Unbound Gravel', event_date: '2027-05-29', date_status: 'est', date_label: null, previous_date: '2026-05-30', going: 3 },
    ];
    renderPage('/events/unbound-gravel-ks?src=threads');
    expect(await screen.findByTestId('gate-headline')).toHaveTextContent('3 riders are going to Unbound Gravel.');
    expect(screen.getByTestId('status-chip')).toHaveTextContent('Est. from 2026');
    expect(screen.queryByTestId('whos-going')).toBeNull();
    expect(screen.queryByTestId('meetups')).toBeNull();
    await waitFor(() => expect(tracked.map((t) => t[0])).toContain('race_invite_landed'));
    expect(tracked.find((t) => t[0] === 'race_invite_landed')?.[1]).toMatchObject({ source: 'threads', going: 3 });
    fireEvent.click(screen.getByTestId('gate-signup'));
    expect(localStorage.getItem('tribos_return_to')).toBe('/events/unbound-gravel-ks');
    expect(await screen.findByTestId('auth-page')).toBeInTheDocument();
  });

  it('records the signup when the rider lands back on the race page', async () => {
    preview.rows = [
      { id: 'unbound-gravel-ks', name: 'Unbound Gravel', event_date: '2027-05-29', date_status: 'est', date_label: null, previous_date: '2026-05-30', going: 0 },
    ];
    const { unmount } = renderPage('/events/unbound-gravel-ks?src=threads');
    expect(await screen.findByTestId('gate-headline')).toHaveTextContent('Riders are planning for Unbound Gravel.');
    await waitFor(() => expect(localStorage.getItem('tribos_race_invite')).not.toBeNull());
    unmount();
    auth.isAuthenticated = true;
    auth.user = { id: 'new', created_at: new Date().toISOString() };
    renderPage();
    await screen.findByText('Unbound Gravel');
    await waitFor(() => expect(tracked.map((t) => t[0])).toContain('race_invite_signup'));
    expect(tracked.find((t) => t[0] === 'race_invite_signup')?.[1]).toMatchObject({ source: 'threads', new_account: true });
  });
});
