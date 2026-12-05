/**
 * Race meetups: kinds, local wall-clock formatting, ordering and the
 * empty-page suggestion. Pure: no Supabase, no Date parsing of user values.
 *
 * Meetup times are a DATE plus a TIME at the race with no time zone
 * (migration 145). They are shown exactly as stored: '07:00:00' is "7:00 AM"
 * for every viewer, wherever they are, and the date never shifts. Nothing
 * here goes through `new Date(string)` or the viewer's locale clock.
 */

import { formatSeasonDate } from '../season/engine';

export type MeetupKind = 'shakeout' | 'course_recon' | 'carpool' | 'lodging' | 'post_race' | 'other';

export const MEETUP_KINDS: { value: MeetupKind; label: string }[] = [
  { value: 'shakeout', label: 'Shakeout ride' },
  { value: 'course_recon', label: 'Course recon' },
  { value: 'carpool', label: 'Carpool' },
  { value: 'lodging', label: 'Lodging' },
  { value: 'post_race', label: 'Post-race' },
  { value: 'other', label: 'Other' },
];

export function kindLabel(kind: string): string {
  return MEETUP_KINDS.find((k) => k.value === kind)?.label ?? 'Meetup';
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/;

export function isDateKey(s: unknown): s is string {
  return typeof s === 'string' && DATE_RE.test(s);
}

/** "Sat, May 29, 2027" from 'YYYY-MM-DD' (UTC formatting of a plain day: no shift). */
export function formatMeetDate(date: string): string {
  return isDateKey(date) ? formatSeasonDate(date) : date;
}

/** "7:00 AM" from '07:00' or '07:00:00'. String arithmetic only. Null when unset. */
export function formatMeetTime(time: string | null | undefined): string | null {
  if (!time) return null;
  const m = TIME_RE.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  if (h > 23) return null;
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

/** 'HH:MM' for a time input from a stored '07:00:00'. */
export function toTimeInput(time: string | null | undefined): string {
  const m = time ? TIME_RE.exec(time.trim()) : null;
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

/** A plain day `n` days from `date` ('YYYY-MM-DD'), computed in UTC so it can't slip. */
export function addDays(date: string, n: number): string {
  const [y, mo, d] = date.split('-').map(Number);
  const t = Date.UTC(y, mo - 1, d) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Order meetups by local date, then time (untimed last that day), then when posted. */
export function compareMeetups(
  a: { meet_date: string; meet_time: string | null; created_at?: string },
  b: { meet_date: string; meet_time: string | null; created_at?: string },
): number {
  if (a.meet_date !== b.meet_date) return a.meet_date < b.meet_date ? -1 : 1;
  const at = toTimeInput(a.meet_time) || '99:99';
  const bt = toTimeInput(b.meet_time) || '99:99';
  if (at !== bt) return at < bt ? -1 : 1;
  return (a.created_at ?? '') < (b.created_at ?? '') ? -1 : 1;
}

export interface MeetupSuggestion {
  kind: MeetupKind;
  title: string;
  meet_date: string;
  meet_time: string;
  /** One line for the empty state. */
  prompt: string;
}

/**
 * The meetup an empty race page suggests, from the event's type. A simple
 * rule, not AI: a shakeout the day before a race, lodging for a stage race,
 * a carpool to the start of a bikepacking route, a get-together after a ride
 * or fondo.
 */
export function suggestMeetup(e: { name: string; event_type: string; event_date: string }): MeetupSuggestion {
  const short = e.name.length > 40 ? 'the race' : e.name;
  switch (e.event_type) {
    case 'Stage race':
      return {
        kind: 'lodging',
        title: `Shared house for ${short}`,
        meet_date: addDays(e.event_date, -1),
        meet_time: '',
        prompt: 'Stage races mean nights away. Post a shared house or campsite and split the cost.',
      };
    case 'Bikepacking':
      return {
        kind: 'carpool',
        title: `Carpool to the start of ${short}`,
        meet_date: addDays(e.event_date, -1),
        meet_time: '',
        prompt: 'Getting to the start is half the trip. Offer or ask for a ride.',
      };
    case 'Fondo / rally':
    case 'Ride':
      return {
        kind: 'post_race',
        title: `After ${short}: food and stories`,
        meet_date: e.event_date,
        meet_time: '',
        prompt: 'Riders who finish together stay in touch. Post a spot to meet after the ride.',
      };
    default:
      return {
        kind: 'shakeout',
        title: `Shakeout ride before ${short}`,
        meet_date: addDays(e.event_date, -1),
        meet_time: '08:00',
        prompt: 'An easy spin the day before loosens the legs and settles the nerves. Post one and riders will join.',
      };
  }
}

/** Plural helper: "1 rider", "3 riders". */
export function riders(n: number): string {
  return `${n} rider${n === 1 ? '' : 's'}`;
}
