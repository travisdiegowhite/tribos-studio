import { describe, it, expect } from 'vitest';
import {
  dayOfWeekFromDateKey,
  expandDateRange,
  normalizeDateOverrides,
  resolveDateAvailability,
  isDateBlocked,
  formatAvailabilityForCoach,
} from './availability.js';

describe('availability shared utility', () => {
  const weekly = [
    { dayOfWeek: 0, status: 'available', maxDurationMinutes: null, notes: null },
    { dayOfWeek: 1, status: 'blocked', maxDurationMinutes: null, notes: 'Rest day' },
    { dayOfWeek: 2, status: 'preferred', maxDurationMinutes: 90, notes: null },
    { dayOfWeek: 3, status: 'available', maxDurationMinutes: null, notes: null },
    { dayOfWeek: 4, status: 'available', maxDurationMinutes: null, notes: null },
    { dayOfWeek: 5, status: 'blocked', maxDurationMinutes: null, notes: 'Usually busy' },
    { dayOfWeek: 6, status: 'preferred', maxDurationMinutes: null, notes: null },
  ];

  it('computes UTC day of week accurately from YYYY-MM-DD', () => {
    // 2026-12-17 is Thursday (4)
    expect(dayOfWeekFromDateKey('2026-12-17')).toBe(4);
    // 2026-12-18 is Friday (5)
    expect(dayOfWeekFromDateKey('2026-12-18')).toBe(5);
    expect(dayOfWeekFromDateKey('invalid')).toBeNull();
  });

  it('expands inclusive date ranges cleanly', () => {
    expect(expandDateRange('2026-12-17', '2026-12-20')).toEqual([
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(expandDateRange('2026-12-17', '2026-12-17')).toEqual(['2026-12-17']);
  });

  it('normalizes Supabase DB rows and frontend overrides identically', () => {
    const fromDb = normalizeDateOverrides([
      { specific_date: '2026-12-17', is_blocked: true, is_preferred: false, max_duration_minutes: null, notes: 'Work' },
      { specific_date: '2026-12-18', is_blocked: false, is_preferred: null, max_duration_minutes: 45, notes: 'Short window' },
    ]);
    expect(fromDb.get('2026-12-17')).toMatchObject({ status: 'blocked', notes: 'Work' });
    expect(fromDb.get('2026-12-18')).toMatchObject({ status: 'available', maxDurationMinutes: 45, notes: 'Short window' });
  });

  it('override wins over weekly default and preserves weeklyStatus', () => {
    const overrides = new Map([
      ['2026-12-17', { date: '2026-12-17', status: 'blocked', maxDurationMinutes: null, notes: 'Work deadline' }],
      ['2026-12-18', { date: '2026-12-18', status: 'available', maxDurationMinutes: null, notes: 'Day off work' }],
    ]);

    // Thursday (normally available) overridden to blocked
    const thu = resolveDateAvailability('2026-12-17', weekly, overrides);
    expect(thu).toEqual({
      date: '2026-12-17',
      status: 'blocked',
      isOverride: true,
      weeklyStatus: 'available',
      maxDurationMinutes: null,
      notes: 'Work deadline',
    });

    // Friday (normally blocked) overridden to available (freed up)
    const fri = resolveDateAvailability('2026-12-18', weekly, overrides);
    expect(fri).toEqual({
      date: '2026-12-18',
      status: 'available',
      isOverride: true,
      weeklyStatus: 'blocked',
      maxDurationMinutes: null,
      notes: 'Day off work',
    });

    // Monday 2026-12-21 (no override) falls back to weekly blocked
    const mon = resolveDateAvailability('2026-12-21', weekly, overrides);
    expect(mon).toMatchObject({ status: 'blocked', isOverride: false, weeklyStatus: 'blocked' });

    expect(isDateBlocked('2026-12-17', { weeklyAvailability: weekly, dateOverrides: overrides })).toBe(true);
    expect(isDateBlocked('2026-12-18', { weeklyAvailability: weekly, dateOverrides: overrides })).toBe(false);
    expect(isDateBlocked('2026-12-21', { weeklyAvailability: weekly, dateOverrides: overrides })).toBe(true);
  });

  it('formats weekly schedule and upcoming date overrides for the AI Coach', () => {
    const overrides = [
      { specific_date: '2026-12-10', is_blocked: true, notes: 'Past — should be omitted' },
      { specific_date: '2026-12-17', is_blocked: true, notes: 'Work / Busy' },
      { specific_date: '2026-12-18', is_blocked: false, notes: 'Off work' },
      { specific_date: '2026-12-19', is_blocked: false, max_duration_minutes: 45, notes: 'Family morning' },
    ];
    const block = formatAvailabilityForCoach(
      { weeklyAvailability: weekly, dateOverrides: overrides, preferences: { maxWorkoutsPerWeek: 5 } },
      '2026-12-16',
    );
    expect(block).toContain('USUAL BLOCKED DAYS: Monday, Friday');
    expect(block).toContain('SPECIFIC DATE OVERRIDES');
    expect(block).not.toContain('2026-12-10');
    expect(block).toContain('2026-12-17 (Thu): BLOCKED — Work / Busy');
    expect(block).toContain('2026-12-18 (Fri): AVAILABLE (freed up — usually blocked) — Off work');
    expect(block).toContain('2026-12-19 (Sat): MAX 45 min — Family morning');
  });
});
