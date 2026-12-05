import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import type { CatalogEvent } from '../../lib/events/eventCatalog';

const state: {
  events: CatalogEvent[];
  error: string | null;
  season: { name: string; race_date: string }[];
  seasonIds: { catalog_event_id: string }[];
  mine: { event_id: string; status: string; show_on_page: boolean; distance_mi: number | null }[];
  counts: { event_id: string; going: number; interested: number }[];
  attendeesMissing: boolean;
} = {
  events: [],
  error: null,
  season: [],
  seasonIds: [],
  mine: [],
  counts: [],
  attendeesMissing: false,
};
const writes = vi.hoisted(() => ({ upserts: [] as unknown[], deletes: 0 }));

vi.mock('../../lib/events/eventCatalog', async () => {
  const actual = await vi.importActual<typeof import('../../lib/events/eventCatalog')>('../../lib/events/eventCatalog');
  return { ...actual, fetchUpcomingEvents: vi.fn(async () => ({ events: state.events, error: state.error })) };
});
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../lib/events/raceTelemetry', () => ({ trackRace: vi.fn() }));
vi.mock('../../lib/supabase', () => {
  const missing = { code: '42P01', message: 'relation "event_attendees" does not exist' };
  // A thenable query builder: every filter returns itself, awaiting it resolves
  // to whatever the table holds.
  const query = (result: () => { data: unknown; error: unknown }) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'not', 'order', 'in']) q[m] = () => q;
    q.single = async () => result();
    q.then = (resolve: (v: unknown) => unknown) => resolve(result());
    return q;
  };
  return {
    supabase: {
      from: (table: string) => {
        if (table === 'event_attendees') {
          const q = query(() => (state.attendeesMissing ? { data: null, error: missing } : { data: state.mine, error: null }));
          q.upsert = (row: unknown) => {
            writes.upserts.push(row);
            return query(() => ({ data: row, error: null }));
          };
          q.delete = () => {
            writes.deletes += 1;
            return query(() => ({ data: null, error: null }));
          };
          return q;
        }
        return query(() => ({ data: table === 'race_goals' ? state.season : [], error: null }));
      },
      rpc: async () => (state.attendeesMissing ? { data: null, error: missing } : { data: state.counts, error: null }),
    },
  };
});
const modalProps = vi.fn();
vi.mock('../RaceGoalModal', () => ({
  default: (props: { raceGoal: unknown }) => {
    modalProps(props);
    return <div data-testid="race-form" />;
  },
}));
vi.mock('../../utils/dateUtils', () => ({ getTodayString: () => '2026-10-12' }));
const sportState = vi.hoisted(() => ({ primarySport: 'cycling' as 'cycling' | 'running' }));
vi.mock('../../utils/sportProfile', () => ({
  loadSportProfile: vi.fn(async () => ({
    profile: { sports: ['cycling', 'running'], primarySport: sportState.primarySport },
    ok: true,
  })),
}));

import EventsTab from './EventsTab';

const ev = (over: Partial<CatalogEvent>): CatalogEvent => ({
  id: 'x',
  name: 'X',
  discipline: 'gravel',
  city: 'Town',
  state: 'CO',
  region: 'Mountain',
  event_date: '2027-02-06',
  date_status: 'confirmed',
  date_label: null,
  previous_date: null,
  event_type: 'Race',
  distances_text: '50 / 95 mi',
  distances_mi: [50, 95],
  max_distance_mi: 95,
  series: null,
  url: 'https://example.com/',
  notes: null,
  last_checked_at: null,
  lat: null,
  lng: null,
  ...over,
});

const renderTab = () =>
  render(
    <MantineProvider>
      <MemoryRouter>
        <EventsTab isImperial />
      </MemoryRouter>
    </MantineProvider>,
  );

beforeEach(() => {
  sportState.primarySport = 'cycling';
  modalProps.mockClear();
  state.error = null;
  state.season = [];
  state.seasonIds = [];
  state.mine = [];
  state.counts = [];
  state.attendeesMissing = false;
  writes.upserts = [];
  writes.deletes = 0;
  state.events = [
    ev({ id: 'rock', name: 'Rock Cobbler', city: 'Bakersfield', state: 'CA', region: 'West' }),
    ev({ id: 'cirrem', name: 'CIRREM', date_status: 'est', previous_date: '2026-02-28', event_date: '2027-02-27', distances_mi: [62.1], distances_text: '100K' }),
    ev({ id: 'dk', name: 'Desert Gravel', event_date: '2027-04-24' }),
  ];
});

describe('EventsTab', () => {
  it('lists events by month with each date’s status', async () => {
    renderTab();
    expect(await screen.findByText('Rock Cobbler')).toBeInTheDocument();
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      'Find an event',
      'February 20272 events',
      'April 20271 event',
    ]);
    expect(screen.getByText('Est. from 2026')).toBeInTheDocument();
    expect(screen.getAllByText('Confirmed')).toHaveLength(2);
    expect(screen.getByText('3 of 3 events')).toBeInTheDocument();
  });

  it('filters by search text', async () => {
    renderTab();
    await screen.findByText('Rock Cobbler');
    fireEvent.change(screen.getByLabelText('Search events'), { target: { value: 'bakersfield' } });
    expect(screen.getByText('1 of 3 events')).toBeInTheDocument();
    expect(screen.queryByText('CIRREM')).not.toBeInTheDocument();
  });

  it('opens the race form prefilled when a single-distance event is added', async () => {
    renderTab();
    await screen.findByText('CIRREM');
    const buttons = screen.getAllByRole('button', { name: 'Add to season' });
    // Rows render in date order: Rock Cobbler (Feb 6), CIRREM (Feb 27), Desert Gravel.
    fireEvent.click(buttons[1]);
    expect(screen.getByTestId('race-form')).toBeInTheDocument();
    expect(modalProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        raceGoal: expect.objectContaining({ name: 'CIRREM', race_date: '2027-02-27', race_type: 'gravel', distance_km: 99.9 }),
      }),
    );
  });

  it('marks events already in the rider’s season', async () => {
    state.season = [{ name: 'Rock Cobbler', race_date: '2027-02-06' }];
    renderTab();
    await waitFor(() => expect(screen.getByTestId('own-stamp')).toHaveTextContent('In your season'));
    expect(screen.getAllByRole('button', { name: 'Add to season' })).toHaveLength(2);
  });

  it('shows the Going toggle, the visible count, and writes one tap', async () => {
    state.counts = [{ event_id: 'rock', going: 3, interested: 1 }];
    renderTab();
    expect(await screen.findByText('3 GOING')).toBeInTheDocument();
    const toggles = await screen.findAllByTestId('going-toggle');
    expect(toggles).toHaveLength(3);
    fireEvent.click(toggles[0]);
    await waitFor(() => expect(writes.upserts).toHaveLength(1));
    expect(writes.upserts[0]).toMatchObject({ event_id: 'rock', user_id: 'u1', status: 'going', show_on_page: true });
    await waitFor(() => expect(screen.getByText('4 GOING')).toBeInTheDocument());
    expect(screen.getAllByTestId('own-stamp')[0]).toHaveTextContent('Going');
  });

  it('turns Going off for a rider already going', async () => {
    state.mine = [{ event_id: 'rock', status: 'going', show_on_page: true, distance_mi: null }];
    renderTab();
    const toggles = await screen.findAllByTestId('going-toggle');
    await waitFor(() => expect(toggles[0]).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(toggles[0]);
    await waitFor(() => expect(writes.deletes).toBe(1));
  });

  it('hides Going until migration 145 is applied', async () => {
    state.attendeesMissing = true;
    renderTab();
    expect(await screen.findByText('Rock Cobbler')).toBeInTheDocument();
    expect(screen.queryByTestId('going-toggle')).toBeNull();
  });

  it('colors each row by event type and shows the legend', async () => {
    renderTab();
    await screen.findByText('Rock Cobbler');
    expect(screen.getByTestId('type-legend')).toBeInTheDocument();
    expect(screen.getAllByTestId('type-bar')[0].style.background).toBe('var(--color-signal)');
  });

  it('links each event to its race page', async () => {
    renderTab();
    expect((await screen.findByText('Rock Cobbler')).closest('a')).toHaveAttribute('href', '/events/rock');
  });

  it('says so when the catalog fails to load', async () => {
    state.events = [];
    state.error = 'relation "event_catalog" does not exist';
    renderTab();
    expect(await screen.findByRole('alert')).toHaveTextContent('event_catalog');
  });
});

describe('EventsTab with running events', () => {
  const runEvents = () => [
    ...state.events,
    ev({
      id: 'boston',
      name: 'Boston Marathon',
      discipline: 'road_run',
      event_type: 'Marathon',
      event_date: '2027-04-19',
      distances_text: '26.2 mi',
      distances_mi: [26.2],
      max_distance_mi: 26.2,
    }),
  ];

  it('hides the sport filter for a gravel-only catalog', async () => {
    renderTab();
    expect(await screen.findByText('Rock Cobbler')).toBeInTheDocument();
    expect(screen.queryByTestId('events-sport')).toBeNull();
  });

  it("starts on the athlete's primary sport and adds a run with its race type", async () => {
    sportState.primarySport = 'running';
    state.events = runEvents();
    renderTab();
    expect(await screen.findByText('Boston Marathon')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Rock Cobbler')).toBeNull());
    expect(screen.getByText(/US gravel and running events/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add to season' }));
    expect(modalProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ raceGoal: expect.objectContaining({ race_type: 'marathon', distance_km: 42.2 }) }),
    );
  });

  it('switches to rides', async () => {
    state.events = runEvents();
    renderTab();
    expect(await screen.findByText('Rock Cobbler')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Boston Marathon')).toBeNull());
    fireEvent.click(screen.getByText('Run'));
    expect(await screen.findByText('Boston Marathon')).toBeInTheDocument();
    expect(screen.queryByText('Rock Cobbler')).toBeNull();
  });
});
