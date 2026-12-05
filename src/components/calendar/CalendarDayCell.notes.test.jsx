import { describe, it, expect } from 'vitest';
import { adjustmentTitle, formatOriginalDate } from './CalendarDayCell';

describe('adjustmentTitle', () => {
  it('names who moved the session', () => {
    expect(adjustmentTitle({ original_scheduled_date: '2026-12-03', moved_by: 'coach' })).toBe('The coach moved this');
    expect(adjustmentTitle({ original_scheduled_date: '2026-12-03', moved_by: 'athlete' })).toBe('You moved this');
  });

  it('does not guess on rows moved before moved_by was recorded', () => {
    // These used to be titled "Coach adjusted", even for the athlete's own drags.
    expect(adjustmentTitle({ original_scheduled_date: '2026-12-03', moved_by: null })).toBe('Moved');
  });

  it('calls a replaced workout a swap', () => {
    expect(adjustmentTitle({ original_workout_id: 'sst_3x12' })).toBe('Swapped');
  });
});

describe('formatOriginalDate', () => {
  it('reads a date key as a calendar day, not UTC midnight', () => {
    expect(formatOriginalDate('2026-12-03')).toMatch(/Thu/);
  });

  it('passes through anything it cannot read', () => {
    expect(formatOriginalDate('soon')).toBe('soon');
  });
});
