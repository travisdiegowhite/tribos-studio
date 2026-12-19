import { describe, it, expect, vi, beforeEach } from 'vitest';

const mutations = vi.hoisted(() => ({
  moveEntry: vi.fn(),
  swapEntries: vi.fn(),
  setEntryStatus: vi.fn(),
  updateEntry: vi.fn(),
}));
vi.mock('./calendarMutations', () => mutations);

import {
  computeAvailabilityRebalance,
  computeWeeklyChangeRebalance,
  executeRebalancePlan,
  isFatigueOrIllnessReason,
  type RebalancePlan,
} from './availabilityRebalance';
import type { DayAvailability, DateOverride } from '../../types/training';

// Week of Mon 2026-12-14 .. Sun 2026-12-20
// Today = Wed 2026-12-16
const TODAY = '2026-12-16';

const ALL_AVAILABLE: DayAvailability[] = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  dayName: (['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const)[dayOfWeek],
  status: 'available',
  maxDurationMinutes: null,
  notes: null,
}));

describe('computeAvailabilityRebalance', () => {
  it('moves a blocked Thursday threshold session to an open Friday without back-to-back hard days', () => {
    const entries = [
      { id: 'tue-vo2', date: '2026-12-15', title: 'VO2max 5x4', workout_type: 'vo2max', sport: 'cycling', target_duration_min: 60, target_load: 80, status: 'done' },
      { id: 'wed-easy', date: '2026-12-16', title: 'Endurance Spin', workout_type: 'endurance', sport: 'cycling', target_duration_min: 60, target_load: 45, status: 'planned' },
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold 3x12', workout_type: 'threshold', sport: 'cycling', target_duration_min: 75, target_load: 85, status: 'planned' },
      { id: 'sat-long', date: '2026-12-19', title: 'Long Endurance Ride', workout_type: 'endurance', sport: 'cycling', target_duration_min: 180, target_load: 140, status: 'planned' },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-17', { date: '2026-12-17', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Work / Busy' }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-17'],
      changeKind: 'block',
      reason: 'Work / Busy',
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({
      kind: 'move',
      entryId: 'thu-thr',
      fromDate: '2026-12-17',
      toDate: '2026-12-18', // Friday — open, no back-to-back hard days
    });
    expect(plan.recommendCoach).toBe(false);
  });

  it('skips instead of cramming when blocking for illness/fatigue and recommends the coach', () => {
    const entries = [
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold 3x12', workout_type: 'threshold', sport: 'cycling', target_duration_min: 75, target_load: 85, status: 'planned' },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-17', { date: '2026-12-17', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Feeling ill' }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-17'],
      changeKind: 'block',
      reason: 'Feeling ill',
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({
      kind: 'skip',
      entryId: 'thu-thr',
      skippedReason: 'Feeling ill',
    });
    expect(plan.recommendCoach).toBe(true);
    expect(plan.coachPrompt).toContain('Feeling ill');
  });

  it('never moves a workout onto a race day or a past day', () => {
    const entries = [
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold 3x12', workout_type: 'threshold', sport: 'cycling', target_duration_min: 75, target_load: 85, status: 'planned' },
      { id: 'fri-race', date: '2026-12-18', title: 'Cross Race', type: 'race', sport: 'cycling', status: 'planned' },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-17', { date: '2026-12-17', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Work' }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-17'],
      changeKind: 'block',
      reason: 'Work',
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0].kind).toBe('move');
    if (plan.actions[0].kind === 'move') {
      expect(plan.actions[0].toDate).not.toBe('2026-12-18'); // not race day
      expect(plan.actions[0].toDate >= TODAY).toBe(true);    // not in the past
    }
  });

  it('swaps a key 90m session with a shorter 45m easy session when time-capping Thursday to 45m', () => {
    const entries = [
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold 3x15', workout_type: 'threshold', sport: 'cycling', target_duration_min: 90, target_load: 95, status: 'planned' },
      { id: 'fri-easy', date: '2026-12-18', title: 'Easy Spin', workout_type: 'endurance', sport: 'cycling', target_duration_min: 45, target_load: 30, status: 'planned' },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-17', { date: '2026-12-17', status: 'available', isOverride: true, maxDurationMinutes: 45, notes: 'Short window' }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-17'],
      changeKind: 'cap',
      maxDurationMinutes: 45,
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({
      kind: 'swap',
      entryAId: 'thu-thr',
      entryBId: 'fri-easy',
    });
  });

  it('shortens an easy endurance ride in place when time-capped', () => {
    const entries = [
      { id: 'thu-easy', date: '2026-12-17', title: 'Endurance Ride', workout_type: 'endurance', sport: 'cycling', target_duration_min: 90, target_load: 60, status: 'planned' },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-17', { date: '2026-12-17', status: 'available', isOverride: true, maxDurationMinutes: 45, notes: null }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-17'],
      changeKind: 'cap',
      maxDurationMinutes: 45,
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({
      kind: 'shorten',
      entryId: 'thu-easy',
      fromDurationMin: 90,
      toDurationMin: 45,
      toLoad: 30,
    });
  });

  it('recommends coach for multi-day travel blocks (3+ days)', () => {
    const entries = [
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold', workout_type: 'threshold', sport: 'cycling', target_duration_min: 75, target_load: 85, status: 'planned' },
      { id: 'sat-long', date: '2026-12-19', title: 'Long Ride', workout_type: 'long_ride', sport: 'cycling', target_duration_min: 180, target_load: 150, status: 'planned' },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-17', { date: '2026-12-17', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Travel' }],
      ['2026-12-18', { date: '2026-12-18', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Travel' }],
      ['2026-12-19', { date: '2026-12-19', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Travel' }],
      ['2026-12-20', { date: '2026-12-20', status: 'blocked', isOverride: true, maxDurationMinutes: null, notes: 'Travel' }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'],
      changeKind: 'block',
      reason: 'Travel',
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.recommendCoach).toBe(true);
    expect(plan.coachReason).toContain('Multi-day');
  });

  it('uses a newly freed Friday to separate back-to-back hard days (Wed + Thu)', () => {
    const weeklyWithFriBlocked = ALL_AVAILABLE.map((d) =>
      d.dayOfWeek === 5 ? { ...d, status: 'blocked' as const } : d,
    );
    const entries = [
      { id: 'wed-vo2', date: '2026-12-16', title: 'VO2max', workout_type: 'vo2max', sport: 'cycling', target_duration_min: 60, target_load: 80, status: 'planned', pinned: true },
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold', workout_type: 'threshold', sport: 'cycling', target_duration_min: 75, target_load: 85, status: 'planned', pinned: false },
    ];
    const overrides = new Map<string, DateOverride>([
      ['2026-12-18', { date: '2026-12-18', status: 'available', isOverride: true, maxDurationMinutes: null, notes: 'Off work' }],
    ]);

    const plan = computeAvailabilityRebalance({
      entries,
      changedDates: ['2026-12-18'],
      changeKind: 'free',
      weeklyAvailability: weeklyWithFriBlocked,
      dateOverrides: overrides,
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({
      kind: 'move',
      entryId: 'thu-thr',
      fromDate: '2026-12-17',
      toDate: '2026-12-18',
    });
  });

  it('rebalances upcoming sessions on calendar_entries when weekly settings change', () => {
    const weeklyWithThuBlocked = ALL_AVAILABLE.map((d) =>
      d.dayOfWeek === 4 ? { ...d, status: 'blocked' as const } : d,
    );
    const entries = [
      { id: 'thu-thr', date: '2026-12-17', title: 'Threshold', workout_type: 'threshold', sport: 'cycling', target_duration_min: 75, target_load: 85, status: 'planned' },
    ];

    const plan = computeWeeklyChangeRebalance({
      entries,
      weeklyAvailability: weeklyWithThuBlocked,
      dateOverrides: new Map(),
      todayKey: TODAY,
    });

    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({ kind: 'move', entryId: 'thu-thr', fromDate: '2026-12-17' });
  });
});

describe('isFatigueOrIllnessReason', () => {
  it('recognises illness and injury words in any form', () => {
    for (const reason of ['Feeling ill', 'Illness', 'Injury', 'Injured knee', 'Exhausted', 'Overtrained', 'Legs need rest', 'Fatigued', 'have a cold']) {
      expect([reason, isFatigueOrIllnessReason(reason)]).toEqual([reason, true]);
    }
  });

  it('does not read cold weather as a cold', () => {
    for (const reason of ['Weather — too cold', 'Weather', 'cold and rainy', 'Work / Busy', 'Painting the house']) {
      expect([reason, isFatigueOrIllnessReason(reason)]).toEqual([reason, false]);
    }
  });
});

describe('rebalance target days', () => {
  const hard = (id: string, date: string) => ({
    id, date, title: `Threshold ${id}`, workout_type: 'threshold', sport: 'cycling', target_duration_min: 60, target_load: 80, status: 'planned',
  });

  it('never picks a day outside the range the calendar loaded', () => {
    // Sun is blocked. Wed–Sat are taken, so without a range the session goes
    // to Mon or Tue of next week. Those weren't loaded here, so they might
    // hold a race: with the range, they are not candidates.
    const entries = [hard('wed', '2026-12-16'), hard('thu', '2026-12-17'), hard('fri', '2026-12-18'), hard('sat', '2026-12-19'), hard('sun', '2026-12-20')];
    const block = (knownRange?: { from: string; to: string }) =>
      computeAvailabilityRebalance({
        entries,
        changedDates: ['2026-12-20'],
        changeKind: 'block',
        reason: 'Travel',
        weeklyAvailability: ALL_AVAILABLE,
        dateOverrides: new Map(),
        todayKey: TODAY,
        knownRange,
      });

    const unbounded = block();
    expect(unbounded.actions[0]).toMatchObject({ kind: 'move', entryId: 'sun' });
    expect((unbounded.actions[0] as { toDate: string }).toDate > '2026-12-20').toBe(true);

    const bounded = block({ from: '2026-12-14', to: '2026-12-20' });
    expect(bounded.actions.some((a) => a.kind === 'move' && a.toDate > '2026-12-20')).toBe(false);
  });

  it('trades places with an open rest day, and never takes a pinned one', () => {
    // Thu is blocked; every other upcoming day this week holds a hard session
    // except Fri, which holds a rest entry.
    const rest = (pinned: boolean) => ({ id: 'fri-rest', date: '2026-12-18', title: 'Rest', type: 'rest', status: 'planned', pinned });
    const block = (pinned: boolean) =>
      computeAvailabilityRebalance({
        entries: [hard('wed', '2026-12-16'), hard('thu', '2026-12-17'), rest(pinned), hard('sat', '2026-12-19'), hard('sun', '2026-12-20')],
        changedDates: ['2026-12-17'],
        changeKind: 'block',
        reason: 'Work / Busy',
        weeklyAvailability: ALL_AVAILABLE,
        dateOverrides: new Map(),
        todayKey: TODAY,
      });

    expect(block(false).actions[0]).toMatchObject({
      kind: 'move', entryId: 'thu', fromDate: '2026-12-17', toDate: '2026-12-18', restEntryId: 'fri-rest',
    });
    expect(block(true).actions.some((a) => a.kind === 'move' && a.toDate === '2026-12-18')).toBe(false);
  });
});

describe('executeRebalancePlan', () => {
  beforeEach(() => {
    for (const fn of Object.values(mutations)) fn.mockReset().mockResolvedValue({ success: true });
  });

  const plan = (actions: RebalancePlan['actions']): RebalancePlan => ({
    actions, summary: '', recommendCoach: false, coachReason: null, coachPrompt: '', affectedCount: actions.length,
  });

  it('swaps a session with the rest entry it lands on, and undo swaps them back', async () => {
    const result = await executeRebalancePlan('u1', plan([
      { kind: 'move', entryId: 'thu', entryTitle: 'Threshold', sport: 'cycling', fromDate: '2026-12-17', toDate: '2026-12-18', restEntryId: 'fri-rest', reason: '' },
    ]));

    expect(result).toMatchObject({ success: true, applied: 1, failed: 0 });
    expect(mutations.swapEntries).toHaveBeenCalledWith('u1', 'thu', 'fri-rest');
    expect(mutations.moveEntry).not.toHaveBeenCalled();

    await result.undo();
    expect(mutations.swapEntries).toHaveBeenCalledTimes(2);
    expect(mutations.swapEntries).toHaveBeenLastCalledWith('u1', 'thu', 'fri-rest');
  });

  it('counts a failed write as failed', async () => {
    mutations.moveEntry.mockResolvedValue({ success: false, error: 'network' });
    const result = await executeRebalancePlan('u1', plan([
      { kind: 'move', entryId: 'thu', entryTitle: 'Threshold', sport: 'cycling', fromDate: '2026-12-17', toDate: '2026-12-18', reason: '' },
    ]));
    expect(result).toMatchObject({ success: false, applied: 0, failed: 1 });
  });
});
