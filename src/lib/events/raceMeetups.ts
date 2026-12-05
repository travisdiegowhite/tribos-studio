/**
 * Race meetups (migration 145): who's going, meetups, RSVPs and the race's
 * forum threads. Browser client under RLS; every write is the rider's own.
 *
 * Migration 145 is applied by hand. Until it is, every read here reports
 * `unavailable` instead of an error, and the list hides Going rather than
 * showing a broken button (see docs/race-meetups.md).
 */

import { supabase } from '../supabase';

export type AttendStatus = 'going' | 'interested';

export interface MyAttendance {
  event_id: string;
  status: AttendStatus;
  show_on_page: boolean;
  distance_mi: number | null;
}

export interface Attendee extends MyAttendance {
  id: string;
  user_id: string;
  created_at: string;
}

export interface Person {
  user_id: string;
  name: string;
  avatar_url: string | null;
}

export interface Meetup {
  id: string;
  event_id: string;
  host_id: string;
  kind: string;
  title: string;
  details: string | null;
  meet_date: string;
  meet_time: string | null;
  place_name: string | null;
  route_id: string | null;
  capacity: number | null;
  cancelled_at: string | null;
  created_at: string;
}

export interface Rsvp {
  meetup_id: string;
  user_id: string;
}

export interface RaceThread {
  id: string;
  title: string;
  author_id: string;
  reply_count: number;
  last_activity_at: string;
  created_at: string;
}

export interface Counts {
  going: number;
  interested: number;
}

/** True when the error means migration 145 isn't applied (missing table, column or function). */
export function isMissingSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) return true;
  return /does not exist|Could not find the/i.test(error.message ?? '');
}

/** A rider-facing message for an RSVP or meetup write that failed. */
export function meetupErrorMessage(error: { message?: string } | null | undefined): string {
  const msg = error?.message ?? '';
  if (/meetup_full/.test(msg)) return 'That meetup just filled up. Ask the host in the race thread, or post your own.';
  if (/meetup_cancelled/.test(msg)) return 'The host cancelled this meetup.';
  if (/duplicate key|23505/.test(msg)) return "You're already in.";
  return msg || 'Something went wrong. Try again.';
}

// ─── The list ───────────────────────────────────────────────────────────────

export async function fetchAttendeeCounts(
  eventIds: string[],
): Promise<{ counts: Map<string, Counts>; unavailable: boolean }> {
  const counts = new Map<string, Counts>();
  if (eventIds.length === 0) return { counts, unavailable: false };
  const { data, error } = await supabase.rpc('event_attendee_counts', { p_event_ids: eventIds });
  if (error) return { counts, unavailable: true };
  for (const r of (data ?? []) as { event_id: string; going: number; interested: number }[]) {
    counts.set(r.event_id, { going: Number(r.going) || 0, interested: Number(r.interested) || 0 });
  }
  return { counts, unavailable: false };
}

export async function fetchMyAttendance(
  userId: string,
): Promise<{ mine: Map<string, MyAttendance>; unavailable: boolean }> {
  const mine = new Map<string, MyAttendance>();
  const { data, error } = await supabase
    .from('event_attendees')
    .select('event_id, status, show_on_page, distance_mi')
    .eq('user_id', userId);
  if (error) return { mine, unavailable: true };
  for (const r of (data ?? []) as MyAttendance[]) mine.set(r.event_id, r);
  return { mine, unavailable: false };
}

/** Catalog ids of the rider's saved races (race_goals.catalog_event_id). Empty before 145. */
export async function fetchSeasonCatalogIds(userId: string, today: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('race_goals')
    .select('catalog_event_id')
    .eq('user_id', userId)
    .gte('race_date', today)
    .not('catalog_event_id', 'is', null);
  if (error) return new Set();
  return new Set(((data ?? []) as { catalog_event_id: string | null }[]).map((r) => r.catalog_event_id!).filter(Boolean));
}

export async function setAttendance(
  userId: string,
  eventId: string,
  patch: Partial<Pick<MyAttendance, 'status' | 'show_on_page' | 'distance_mi'>>,
): Promise<{ row: MyAttendance | null; error: string | null }> {
  const { data, error } = await supabase
    .from('event_attendees')
    .upsert(
      { event_id: eventId, user_id: userId, updated_at: new Date().toISOString(), ...patch },
      { onConflict: 'event_id,user_id' },
    )
    .select('event_id, status, show_on_page, distance_mi')
    .single();
  if (error) return { row: null, error: error.message };
  return { row: data as MyAttendance, error: null };
}

export async function removeAttendance(userId: string, eventId: string): Promise<string | null> {
  const { error } = await supabase.from('event_attendees').delete().eq('user_id', userId).eq('event_id', eventId);
  return error ? error.message : null;
}

// ─── The race page ──────────────────────────────────────────────────────────

export interface RacePageData {
  attendees: Attendee[];
  meetups: Meetup[];
  rsvps: Rsvp[];
  threads: RaceThread[];
  people: Map<string, Person>;
  unavailable: boolean;
  error: string | null;
}

const MEETUP_COLUMNS =
  'id, event_id, host_id, kind, title, details, meet_date, meet_time, place_name, route_id, capacity, cancelled_at, created_at';

export async function fetchRacePage(eventId: string): Promise<RacePageData> {
  const empty: RacePageData = {
    attendees: [],
    meetups: [],
    rsvps: [],
    threads: [],
    people: new Map(),
    unavailable: false,
    error: null,
  };
  const [att, meet, threads, people] = await Promise.all([
    supabase
      .from('event_attendees')
      .select('id, event_id, user_id, status, show_on_page, distance_mi, created_at')
      .eq('event_id', eventId)
      .order('created_at', { ascending: true }),
    supabase
      .from('event_meetups')
      .select(MEETUP_COLUMNS)
      .eq('event_id', eventId)
      .order('meet_date', { ascending: true }),
    supabase
      .from('forum_threads')
      .select('id, title, author_id, reply_count, last_activity_at, created_at')
      .eq('event_id', eventId)
      .order('last_activity_at', { ascending: false }),
    supabase.rpc('event_people', { p_event_id: eventId }),
  ]);
  const firstError = att.error ?? meet.error ?? threads.error ?? people.error;
  if (firstError) {
    return isMissingSchema(firstError) ? { ...empty, unavailable: true } : { ...empty, error: firstError.message };
  }
  const meetups = (meet.data ?? []) as Meetup[];
  let rsvps: Rsvp[] = [];
  if (meetups.length > 0) {
    const r = await supabase
      .from('event_meetup_rsvps')
      .select('meetup_id, user_id')
      .in(
        'meetup_id',
        meetups.map((m) => m.id),
      );
    if (r.error) return { ...empty, error: r.error.message };
    rsvps = (r.data ?? []) as Rsvp[];
  }
  return {
    attendees: (att.data ?? []) as Attendee[],
    meetups,
    rsvps,
    threads: (threads.data ?? []) as RaceThread[],
    people: new Map(((people.data ?? []) as Person[]).map((p) => [p.user_id, p])),
    unavailable: false,
    error: null,
  };
}

export interface MeetupInput {
  kind: string;
  title: string;
  details: string | null;
  meet_date: string;
  meet_time: string | null;
  place_name: string | null;
  route_id: string | null;
  capacity: number | null;
}

export async function createMeetup(
  userId: string,
  eventId: string,
  input: MeetupInput,
): Promise<{ meetup: Meetup | null; error: string | null }> {
  const { data, error } = await supabase
    .from('event_meetups')
    .insert({ ...input, event_id: eventId, host_id: userId })
    .select(MEETUP_COLUMNS)
    .single();
  if (error) return { meetup: null, error: meetupErrorMessage(error) };
  return { meetup: data as Meetup, error: null };
}

export async function cancelMeetup(meetupId: string): Promise<string | null> {
  const now = new Date().toISOString();
  const { error } = await supabase.from('event_meetups').update({ cancelled_at: now, updated_at: now }).eq('id', meetupId);
  return error ? meetupErrorMessage(error) : null;
}

export async function rsvp(meetupId: string, userId: string): Promise<string | null> {
  const { error } = await supabase.from('event_meetup_rsvps').insert({ meetup_id: meetupId, user_id: userId });
  return error ? meetupErrorMessage(error) : null;
}

export async function unrsvp(meetupId: string, userId: string): Promise<string | null> {
  const { error } = await supabase.from('event_meetup_rsvps').delete().eq('meetup_id', meetupId).eq('user_id', userId);
  return error ? meetupErrorMessage(error) : null;
}

/** The forum's race-prep board, where race threads are filed. */
export async function fetchRacePrepCategory(): Promise<{ id: string; name: string; slug: string } | null> {
  const { data } = await supabase.from('forum_categories').select('id, name, slug').eq('slug', 'race-prep').maybeSingle();
  return (data as { id: string; name: string; slug: string } | null) ?? null;
}

export async function createRaceThread(
  userId: string,
  eventId: string,
  input: { title: string; body: string; category_id: string },
): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await supabase
    .from('forum_threads')
    .insert({ ...input, author_id: userId, event_id: eventId })
    .select('id')
    .single();
  if (error) return { id: null, error: error.message };
  return { id: (data as { id: string }).id, error: null };
}

/** The rider's own routes for the meetup form, with visibility. */
export interface OwnRoute {
  id: string;
  name: string | null;
  visibility: string | null;
  is_private: boolean | null;
  distance_km: number | null;
}

export async function fetchOwnRoutes(userId: string): Promise<OwnRoute[]> {
  const { data, error } = await supabase
    .from('routes')
    .select('id, name, visibility, is_private, distance_km')
    .eq('user_id', userId)
    .eq('is_draft', false)
    .order('updated_at', { ascending: false })
    .limit(100);
  if (error) return [];
  return (data ?? []) as OwnRoute[];
}

/**
 * Can another rider open this route? Mirrors isSharedRoute in api/routes.js,
 * which decides what get_public_route serves: public, unlisted, or the
 * legacy is_private = false.
 */
export function routeOpenToRiders(route: Pick<OwnRoute, 'visibility' | 'is_private'>): boolean {
  return route.visibility === 'public' || route.visibility === 'unlisted' || route.is_private === false;
}
