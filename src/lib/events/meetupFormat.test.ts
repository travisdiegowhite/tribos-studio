import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  addDays,
  compareMeetups,
  formatMeetDate,
  formatMeetTime,
  kindLabel,
  MEETUP_KINDS,
  suggestMeetup,
  toTimeInput,
} from './meetupFormat';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('meetup local time', () => {
  it('shows 7:00 AM as 7:00 AM, whatever the stored seconds', () => {
    expect(formatMeetTime('07:00:00')).toBe('7:00 AM');
    expect(formatMeetTime('07:00')).toBe('7:00 AM');
    expect(formatMeetTime('00:15:00')).toBe('12:15 AM');
    expect(formatMeetTime('12:00:00')).toBe('12:00 PM');
    expect(formatMeetTime('18:30:00')).toBe('6:30 PM');
  });

  it('returns null for an unset or malformed time', () => {
    expect(formatMeetTime(null)).toBeNull();
    expect(formatMeetTime('')).toBeNull();
    expect(formatMeetTime('25:00')).toBeNull();
    expect(formatMeetTime('7am')).toBeNull();
  });

  it('keeps the date on the day it was entered for a viewer far from the race', () => {
    // A viewer in Hawaii (UTC-10) and one in Auckland (UTC+13) read the same day.
    const original = process.env.TZ;
    for (const tz of ['Pacific/Honolulu', 'Pacific/Auckland', 'UTC']) {
      process.env.TZ = tz;
      expect(formatMeetDate('2027-05-29')).toBe('Sat, May 29, 2027');
      expect(formatMeetTime('07:00:00')).toBe('7:00 AM');
    }
    process.env.TZ = original;
  });

  it('round-trips a stored time into a time input', () => {
    expect(toTimeInput('07:00:00')).toBe('07:00');
    expect(toTimeInput('7:05')).toBe('07:05');
    expect(toTimeInput(null)).toBe('');
  });

  it('adds days without slipping across months, years or DST', () => {
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15');
  });
});

describe('ordering', () => {
  it('sorts by date, then time with untimed last, then posting order', () => {
    const rows = [
      { id: 'c', meet_date: '2027-05-29', meet_time: null, created_at: '1' },
      { id: 'b', meet_date: '2027-05-29', meet_time: '18:00:00', created_at: '1' },
      { id: 'a', meet_date: '2027-05-29', meet_time: '07:00:00', created_at: '2' },
      { id: 'z', meet_date: '2027-05-28', meet_time: '20:00:00', created_at: '3' },
    ];
    expect([...rows].sort(compareMeetups).map((r) => r.id)).toEqual(['z', 'a', 'b', 'c']);
  });
});

describe('suggestMeetup', () => {
  it('suggests a shakeout the day before a race', () => {
    expect(suggestMeetup({ name: 'Unbound', event_type: 'Race', event_date: '2027-05-29' })).toMatchObject({
      kind: 'shakeout',
      meet_date: '2027-05-28',
      meet_time: '08:00',
    });
  });

  it('treats a running event like a race', () => {
    expect(suggestMeetup({ name: 'Boston', event_type: 'Marathon', event_date: '2027-04-19' }).kind).toBe('shakeout');
  });

  it('suggests lodging for a stage race, a carpool for bikepacking, a post-ride meetup for a fondo', () => {
    expect(suggestMeetup({ name: 'X', event_type: 'Stage race', event_date: '2027-06-01' }).kind).toBe('lodging');
    expect(suggestMeetup({ name: 'X', event_type: 'Bikepacking', event_date: '2027-06-01' }).kind).toBe('carpool');
    expect(suggestMeetup({ name: 'X', event_type: 'Fondo / rally', event_date: '2027-06-01' })).toMatchObject({
      kind: 'post_race',
      meet_date: '2027-06-01',
    });
  });

  it('keeps titles inside the 80-character limit', () => {
    const long = 'A'.repeat(70);
    for (const t of ['Race', 'Stage race', 'Bikepacking', 'Ride']) {
      expect(suggestMeetup({ name: long, event_type: t, event_date: '2027-06-01' }).title.length).toBeLessThanOrEqual(80);
    }
  });
});

describe('copy', () => {
  it('has a label for every kind', () => {
    expect(MEETUP_KINDS.map((k) => kindLabel(k.value))).not.toContain('Meetup');
  });

  it('uses no "never" in rider-facing meetup copy', () => {
    const copy = [
      ...MEETUP_KINDS.map((k) => k.label),
      ...['Race', 'Stage race', 'Bikepacking', 'Ride'].flatMap((t) => {
        const s = suggestMeetup({ name: 'X', event_type: t, event_date: '2027-06-01' });
        return [s.title, s.prompt];
      }),
    ];
    for (const line of copy) expect(line).not.toMatch(/\bnever\b/i);
  });
});
