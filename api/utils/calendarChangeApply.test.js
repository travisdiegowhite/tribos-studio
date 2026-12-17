/**
 * Executor tests, with the Supabase admin client mocked.
 *
 * Two properties matter here beyond "does it write the row":
 *
 *   1. EVERY statement is scoped to the athlete. On the service-role client RLS
 *      does not apply, so `.eq('user_id', …)` is the only thing standing
 *      between a resolved handle and someone else's calendar. A test that only
 *      checked the happy path would not notice its removal.
 *
 *   2. A failing op does NOT roll back the ones before it. That is deliberate
 *      for a list already validated whole: a tenth race that collides on a slot
 *      must not un-create the nine that landed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = { rows: [], failInsertAfter: Infinity, insertCount: 0 };

function makeBuilder(table) {
  const filters = {};
  const builder = {
    _table: table,
    _op: null,
    _payload: null,
    select() { builder._op = builder._op || 'select'; return builder; },
    eq(col, val) { filters[col] = val; return builder; },
    insert(payload) { builder._op = 'insert'; builder._payload = payload; return builder; },
    update(payload) { builder._op = 'update'; builder._payload = payload; return builder; },
    delete() { builder._op = 'delete'; return builder; },
    single() { return builder.then.call(builder, (r) => r); },
    _filters: filters,
    then(resolve) {
      calls.push({ table, op: builder._op, payload: builder._payload, filters: { ...filters } });
      if (builder._op === 'insert') {
        state.insertCount += 1;
        if (state.insertCount > state.failInsertAfter) {
          return Promise.resolve({ data: null, error: { message: 'duplicate key value violates unique constraint' } }).then(resolve);
        }
        state.rows.push(builder._payload);
        return Promise.resolve({ data: builder._payload, error: null }).then(resolve);
      }
      if (builder._op === 'select') {
        const matching = state.rows.filter((r) =>
          Object.entries(filters).every(([k, v]) => r[k] === v));
        return Promise.resolve({ data: matching, error: null }).then(resolve);
      }
      return Promise.resolve({ data: null, error: null }).then(resolve);
    },
  };
  return builder;
}

let calls = [];
vi.mock('./supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({ from: (table) => makeBuilder(table) }),
}));

const { applyCalendarOps, snapshot, expandBlock, movedProvenance } = await import('./calendarChangeApply.js');

const USER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const OTHER = 'bbbbbbbb-0000-4000-8000-00000000000b';

const entry = (over = {}) => ({
  id: '1af3bc12-0000-4000-8000-000000000001', date: '2026-09-01', slot: 0,
  type: 'workout', title: 'Sweet Spot', status: 'planned', pinned: false, ...over,
});

beforeEach(() => {
  calls = [];
  state.rows = [];
  state.insertCount = 0;
  state.failInsertAfter = Infinity;
});

describe('applyCalendarOps', () => {
  it('creates an entry, unpinned, stamped as coach, with the reason as rationale', async () => {
    const r = await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-04', title: 'Boulder CX #3', type: 'race', reason: 'Season opener.' },
    ]);

    expect(r.success).toBe(true);
    expect(r.applied).toBe(1);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload).toMatchObject({
      user_id: USER, date: '2026-10-04', type: 'race',
      title: 'Boulder CX #3', source: 'coach',
      coach_rationale: 'Season opener.',
      // A coach entry the athlete has not touched stays reshapeable.
      pinned: false,
    });
  });

  it('creates ten races without any of them stepping on each other', async () => {
    const ops = Array.from({ length: 10 }, (_, i) => ({
      op: 'create', date: `2026-10-0${(i % 9) + 1}`, title: `CX #${i + 1}`,
      type: 'race', reason: 'Cyclocross season.',
    }));
    const r = await applyCalendarOps(USER, ops);
    expect(r.applied).toBe(10);
    expect(r.failed).toBe(0);
  });

  it('allocates the next free slot on an occupied day', async () => {
    state.rows.push({ id: 'x', user_id: USER, date: '2026-10-04', slot: 0 });
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-04', title: 'Second thing', reason: 'Double day.' },
    ]);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.slot).toBe(1);
  });

  it('does NOT pin an entry the coach changed on its own authority', async () => {
    // The regression: this used to write pinned:true on every update, so the
    // coach pinned whatever it touched and its OWN next edit to that entry hit
    // adjudicateOps' `pinned` branch and was queued for approval. One
    // unremarkable change was enough to make every later one need a tap.
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: entry(), title: 'Renamed', reason: 'Clearer name.' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.title).toBe('Renamed');
    // Not false — ABSENT. Writing false would clear a pin the athlete set,
    // and an unpin is a decision too.
    expect(update.payload).not.toHaveProperty('pinned');
  });

  it("leaves an athlete's existing pin alone rather than clearing it", async () => {
    await applyCalendarOps(USER, [
      { op: 'move', handle: 'sess_1af3bc12', entry: entry({ pinned: true }), date: '2026-09-05', reason: 'r' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload).not.toHaveProperty('pinned');
  });

  it('PINS when the athlete approved the change (pin: true)', async () => {
    await applyCalendarOps(
      USER,
      [{ op: 'update', handle: 'sess_1af3bc12', entry: entry(), title: 'Renamed', reason: 'Clearer name.' }],
      { pin: true }
    );
    expect(calls.find((c) => c.op === 'update').payload.pinned).toBe(true);
  });

  it('scopes EVERY write to the athlete', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: entry(), title: 'x', reason: 'r' },
      { op: 'delete', handle: 'sess_1af3bc12', entry: entry(), reason: 'r' },
      { op: 'move', handle: 'sess_1af3bc12', entry: entry(), date: '2026-09-05', reason: 'r' },
    ]);
    const writes = calls.filter((c) => ['update', 'delete'].includes(c.op));
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) {
      expect(w.filters.user_id).toBe(USER);
      expect(w.filters.user_id).not.toBe(OTHER);
    }
  });

  it('drops fields the model is not allowed to write', async () => {
    await applyCalendarOps(USER, [{
      op: 'update', handle: 'sess_1af3bc12', entry: entry(),
      title: 'Fine', pinned: false, user_id: OTHER, status: 'done', id: 'nope',
      reason: 'r',
    }]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.user_id).toBeUndefined();
    expect(update.payload.id).toBeUndefined();
    // status is only settable through set_status, not a blanket update.
    expect(update.payload.status).toBeUndefined();
    // And the model cannot pin or unpin: pinning is the athlete's act, driven
    // by opts.pin, never by a field in the op.
    expect(update.payload).not.toHaveProperty('pinned');
  });

  it('sets completed_at when marking done, and clears it when un-marking', async () => {
    await applyCalendarOps(USER, [
      { op: 'set_status', handle: 'sess_1af3bc12', entry: entry(), status: 'done', reason: 'Rode it.' },
    ]);
    expect(calls.find((c) => c.op === 'update').payload.completed_at).toBeTruthy();

    calls = [];
    await applyCalendarOps(USER, [
      { op: 'set_status', handle: 'sess_1af3bc12', entry: entry({ status: 'done' }), status: 'planned', reason: 'Mis-marked.' },
    ]);
    expect(calls.find((c) => c.op === 'update').payload.completed_at).toBeNull();
  });

  it('stores the reason when skipping, and clears it for any other status', async () => {
    await applyCalendarOps(USER, [
      { op: 'set_status', handle: 'sess_1af3bc12', entry: entry(), status: 'skipped', reason: 'Legs need rest.' },
    ]);
    expect(calls.find((c) => c.op === 'update').payload.skipped_reason).toBe('Legs need rest.');

    calls = [];
    await applyCalendarOps(USER, [
      { op: 'set_status', handle: 'sess_1af3bc12', entry: entry({ status: 'skipped' }), status: 'planned', reason: 'Back on.' },
    ]);
    expect(calls.find((c) => c.op === 'update').payload.skipped_reason).toBeNull();
  });

  it('does NOT undo earlier successes when a later op fails', async () => {
    state.failInsertAfter = 2; // third insert onwards fails
    const ops = Array.from({ length: 4 }, (_, i) => ({
      op: 'create', date: `2026-10-0${i + 1}`, title: `CX #${i + 1}`, reason: 'r',
    }));
    const r = await applyCalendarOps(USER, ops);

    expect(r.success).toBe(false);
    expect(r.applied).toBe(2);
    expect(r.failed).toBe(2);
    // The two that landed are reversible, and no rollback was attempted.
    expect(r.undo).toHaveLength(2);
    expect(calls.filter((c) => c.op === 'delete')).toHaveLength(0);
  });

  it('refuses without a user id', async () => {
    const r = await applyCalendarOps(null, [{ op: 'create', date: '2026-10-04', title: 'x', reason: 'r' }]);
    expect(r.success).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('coach move provenance', () => {
  const move = async (over, date, reason = 'Work ran late.') => {
    const r = await applyCalendarOps(USER, [
      { op: 'move', handle: 'sess_1af3bc12', entry: entry(over), date, reason },
    ]);
    return { r, update: calls.find((c) => c.op === 'update') };
  };

  it('records where the session began, that the coach moved it, and why', async () => {
    // Without this the calendar's "moved here" note never showed for a coach
    // move, and the coach's reason was stored but shown nowhere.
    const { update } = await move({ provenance: { plan_week: 3 } }, '2026-09-04');
    expect(update.payload).toMatchObject({
      date: '2026-09-04',
      coach_rationale: 'Work ran late.',
      provenance: { plan_week: 3, original_date: '2026-09-01', moved_by: 'coach' },
    });
  });

  it('keeps the FIRST original date across repeated moves', async () => {
    const { update } = await move(
      { date: '2026-09-04', provenance: { original_date: '2026-09-01', moved_by: 'athlete' } },
      '2026-09-06',
    );
    expect(update.payload.provenance).toEqual({ original_date: '2026-09-01', moved_by: 'coach' });
  });

  it('drops the note when a session moves back to where it began', async () => {
    const { update } = await move(
      { date: '2026-09-04', provenance: { original_date: '2026-09-01', moved_by: 'coach', plan_week: 3 } },
      '2026-09-01',
    );
    expect(update.payload.provenance).toEqual({ plan_week: 3 });
  });

  it('puts the old provenance in the undo row, so a revert takes the note away', async () => {
    const { r } = await move({ provenance: null }, '2026-09-04');
    expect(r.undo[0].row).toHaveProperty('provenance', null);
  });

  it('leaves provenance out of the undo row when the entry was read without it', async () => {
    const { r } = await move({}, '2026-09-04');
    expect(r.undo[0].row).not.toHaveProperty('provenance');
  });
});

describe('movedProvenance', () => {
  it('handles a missing provenance', () => {
    expect(movedProvenance(undefined, '2026-09-01', '2026-09-02', 'coach'))
      .toEqual({ original_date: '2026-09-01', moved_by: 'coach' });
  });
});

describe('snapshot', () => {
  it('captures enough to reverse a change', () => {
    const snap = snapshot(entry({ title: 'Before', pinned: true }));
    expect(snap).toMatchObject({ title: 'Before', pinned: true, date: '2026-09-01', slot: 0 });
  });

  it('is null for a create, which has no before', () => {
    expect(snapshot(null)).toBeNull();
  });
});

/**
 * REGRESSION: the season that came back as races only.
 *
 * On 2026-08-25 the athlete asked for "my cyclocross season, planned out with
 * training". The coach created the nine races correctly and delivered no
 * training whatsoever. Nothing errored — it simply ran out of room.
 *
 * The coach's reply is capped at 4096 tokens (1024 by default). Nine races as
 * individual operations is ~550 tokens and fits. A season of training is ~70
 * operations at ~80 tokens each — roughly 5,600 tokens — and does not. The
 * previous change had removed create_training_plan, which was one compact call
 * the SERVER expanded into many rows, and left only one-operation-per-session
 * behind: a generator replaced by a typewriter.
 *
 * generate_block restores the property that matters — the size of a training
 * block is bounded by the calendar, not by the model's output budget.
 */
describe('expandBlock', () => {
  const SEASON = {
    op: 'generate_block',
    from: '2026-08-31',
    to: '2026-12-05',
    weekly_pattern: [
      { day: 'tue', title: 'Threshold Intervals', workout_type: 'threshold', target_load: 90, target_duration_min: 75 },
      { day: 'thu', title: 'VO2 Max', workout_type: 'vo2max', target_load: 95, target_duration_min: 70 },
      { day: 'sat', title: 'Long Endurance', workout_type: 'endurance', target_load: 146, target_duration_min: 180 },
    ],
  };

  const RACE_DAYS = new Set([
    '2026-09-19', '2026-10-03', '2026-10-17', '2026-10-24', '2026-10-31',
    '2026-11-07', '2026-11-14', '2026-11-15', '2026-12-05',
  ]);

  it('expands a whole season from one compact spec', () => {
    const { entries } = expandBlock({ ...SEASON }, new Set());
    // 14 weeks x 3 sessions, minus nothing — the point is that it is dozens of
    // rows from a spec the model could actually afford to emit.
    expect(entries.length).toBeGreaterThan(35);
    expect(entries[0].date).toBe('2026-09-01');
  });

  it('SKIPS race days instead of burying them', () => {
    const { entries, skipped } = expandBlock({ ...SEASON }, new Set(RACE_DAYS));
    const generatedDates = new Set(entries.map((e) => e.date));
    for (const race of RACE_DAYS) {
      expect(generatedDates.has(race)).toBe(false);
    }
    // Only the race days that fall on a pattern weekday are reported.
    expect(skipped.length).toBeGreaterThan(0);
    for (const s of skipped) expect(RACE_DAYS.has(s.date)).toBe(true);
  });

  it('is safe to re-run — a second pass over the same range adds nothing', () => {
    const occupied = new Map();
    const first = expandBlock({ ...SEASON }, occupied);
    expect(first.entries.length).toBeGreaterThan(0);
    // The day index has been mutated to include everything the first pass
    // wrote, so every session now lands on a day that has its sport.
    const second = expandBlock({ ...SEASON }, occupied);
    expect(second.entries).toHaveLength(0);
  });

  it('applies load progression cumulatively per week, not per day', () => {
    const { entries } = expandBlock(
      { ...SEASON, from: '2026-08-31', to: '2026-09-20', load_progression: 0.1 },
      new Set()
    );
    // Undesigned, so progression lengthens the session (75 → 82.5 → 90,
    // to the nearest 5) and the planned load follows the length at the
    // threshold rate of 85/h — never the coach's 90 × 1.1ⁿ.
    const thresholds = entries.filter((e) => e.title === 'Threshold Intervals');
    expect(thresholds.map((e) => e.target_duration_min)).toEqual([75, 85, 90]);
    expect(thresholds.map((e) => e.target_load)).toEqual([106, 120, 128]);
  });

  it('stores the planned load from the structure, not the coach\'s number', () => {
    const { entries } = expandBlock(
      { ...SEASON, from: '2026-08-31', to: '2026-09-06' },
      new Set()
    );
    const byTitle = Object.fromEntries(entries.map((e) => [e.title, e.target_load]));
    // 75 min threshold at 85/h, 70 min VO2 at 105/h, 180 min endurance at 48/h.
    expect(byTitle).toEqual({ 'Threshold Intervals': 106, 'VO2 Max': 123, 'Long Endurance': 144 });
  });

  it('stores the designer\'s prediction and grows the dose it is sized to', () => {
    const doses = [];
    const design = (entry) => {
      doses.push(entry.target_load);
      return { prescription: { source: 'designer', predicted_load: 61, intervals: [{ repeats: 2 }] }, patch: {} };
    };
    const { entries } = expandBlock(
      { op: 'generate_block', from: '2026-08-31', to: '2026-09-13', load_progression: 0.1,
        weekly_pattern: [{ day: 'tue', title: 'SST', workout_type: 'sweet_spot', target_load: 80, target_duration_min: 60 }] },
      new Set(), design,
    );
    expect(doses).toEqual([80, 88]);
    expect(entries.map((e) => e.target_load)).toEqual([61, 61]);
    expect(entries.map((e) => e.target_duration_min)).toEqual([60, 60]);
  });

  it('leaves load null when the pattern gives none, rather than inventing one', () => {
    const { entries } = expandBlock(
      { op: 'generate_block', from: '2026-09-01', to: '2026-09-07',
        weekly_pattern: [{ day: 'tue', title: 'Ride' }], load_progression: 0.1 },
      new Set()
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].target_load).toBeNull();
  });

  it('steps in UTC so a DST boundary neither duplicates nor drops a day', () => {
    // US DST ends 2026-11-01. A local-time loop would produce a 25-hour day.
    const { entries } = expandBlock(
      { op: 'generate_block', from: '2026-10-26', to: '2026-11-08',
        weekly_pattern: [{ day: 'sun', title: 'Long Ride' }] },
      new Set()
    );
    expect(entries.map((e) => e.date)).toEqual(['2026-11-01', '2026-11-08']);
  });

  it('returns nothing for an inverted range instead of looping', () => {
    const { entries } = expandBlock({ ...SEASON, from: '2026-12-05', to: '2026-08-31' }, new Set());
    expect(entries).toHaveLength(0);
  });
});

/**
 * REGRESSION: three copies of a cyclocross season.
 *
 * On 2026-08-27 the athlete asked for their season three times, because the
 * first two attempts appeared to do nothing. Each attempt truncated at
 * max_tokens mid-tool-call, retried, and successfully re-created all nine
 * races. They ended up with three of everything at slots 0, 1 and 2 — and
 * still no training.
 *
 * Slot allocation makes a second entry on a day legitimate: that is how a
 * double day or a brick works. But it also means a repeated create silently
 * stacks. The calendar has to be idempotent for the same thing on the same
 * day, or every retry — by the model, by the athlete, by a redeploy — is a
 * duplicate.
 */
describe('create dedupe', () => {
  const RACE = {
    op: 'create', date: '2026-09-19', type: 'race',
    title: 'CycloX - Harlow Platts', reason: 'Season opener.',
  };

  it('keeps the existing entry when the same race is created twice', async () => {
    state.rows.push({
      id: 'existing-1', user_id: USER, date: '2026-09-19',
      type: 'race', title: 'CycloX - Harlow Platts', slot: 0,
    });

    const r = await applyCalendarOps(USER, [{ ...RACE }]);

    expect(r.success).toBe(true);
    expect(r.results[0]).toMatchObject({ deduped: true, id: 'existing-1' });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('matches case- and whitespace-insensitively', async () => {
    state.rows.push({
      id: 'existing-1', user_id: USER, date: '2026-09-19',
      type: 'race', title: '  cyclox - HARLOW platts ', slot: 0,
    });
    const r = await applyCalendarOps(USER, [{ ...RACE }]);
    expect(r.results[0].deduped).toBe(true);
  });

  it('still allows a genuine second entry of a DIFFERENT thing that day', async () => {
    state.rows.push({
      id: 'existing-1', user_id: USER, date: '2026-09-19',
      type: 'race', title: 'CycloX - Harlow Platts', slot: 0,
    });

    const r = await applyCalendarOps(USER, [
      { ...RACE, title: 'Masters 45+ second race' },
    ]);

    expect(r.results[0].deduped).toBeUndefined();
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.slot).toBe(1);
  });

  it('does not confuse a race with a workout of the same name', async () => {
    state.rows.push({
      id: 'existing-1', user_id: USER, date: '2026-09-19',
      type: 'workout', title: 'CycloX - Harlow Platts', slot: 0,
    });
    const r = await applyCalendarOps(USER, [{ ...RACE }]);
    expect(r.results[0].deduped).toBeUndefined();
  });

  it('makes re-running the whole season a no-op', async () => {
    const season = ['2026-09-19', '2026-10-03', '2026-10-17'].map((d, i) => ({
      op: 'create', date: d, type: 'race', title: `Race ${i}`, reason: 'r',
    }));

    const first = await applyCalendarOps(USER, season);
    expect(first.results.every((r) => !r.deduped)).toBe(true);

    calls = [];
    const second = await applyCalendarOps(USER, season);
    expect(second.results.every((r) => r.deduped)).toBe(true);
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });
});

describe('intervals become details.prescription', () => {
  const SET = { repeats: 5, duration_min: 4, target_pct_ftp_min: 110, target_pct_ftp_max: 120, recovery_min: 4 };

  it('stores a create\'s intervals as a coach prescription on the row', async () => {
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'VO2 5x4', workout_type: 'vo2max', intervals: [SET], reason: 'Top end.' },
    ]);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.details.prescription).toMatchObject({ version: 1, source: 'coach', intervals: [SET] });
  });

  it('stores nothing when a create carries no intervals', async () => {
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'Easy spin', workout_type: 'recovery', reason: 'Recover.' },
    ]);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.details).toBeNull();
  });

  it('expands a pattern day\'s intervals onto every generated row', () => {
    const { entries } = expandBlock({
      from: '2026-09-07', to: '2026-09-20',
      weekly_pattern: [
        { day: 'tue', title: 'VO2', intervals: [SET] },
        { day: 'sat', title: 'Long', target_load: 120 },
      ],
    });
    const vo2 = entries.filter((e) => e.title === 'VO2');
    const long = entries.filter((e) => e.title === 'Long');
    expect(vo2).toHaveLength(2);
    for (const e of vo2) expect(e.details.prescription.intervals).toEqual([SET]);
    for (const e of long) expect(e.details).toBeNull();
  });

  it('merges an update\'s intervals over the entry\'s existing details', async () => {
    const existing = entry({ details: { race_priority: 'B' } });
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: existing, intervals: [SET], reason: 'Structure it.' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.details.race_priority).toBe('B');
    expect(update.payload.details.prescription.intervals).toEqual([SET]);
    // and the undo snapshot remembers what was there
    expect(snapshot(existing).details).toEqual({ race_priority: 'B' });
  });

  it('leaves details untouched when an update says nothing about intervals', async () => {
    const existing = entry({ details: { prescription: { version: 1, source: 'coach', intervals: [SET] } } });
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: existing, target_load: 80, reason: 'Trim.' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.details).toBeUndefined();
  });
});

describe('planned load is derived, not taken from the coach', () => {
  it('stores a create\'s load from its length and type', async () => {
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'SST', workout_type: 'sweet_spot', target_duration_min: 60, target_load: 90, reason: 'x' },
    ]);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.target_load).toBe(76);
  });

  it('ignores a bare target_load in an update of a sized session', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: entry({ workout_type: 'endurance', target_duration_min: 90, target_load: 72 }), target_load: 150, reason: 'More.' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.target_load).toBe(72);
  });

  it('re-derives the load when the length changes, re-scoring a designed structure', async () => {
    const designed = {
      source: 'designer', predicted_load: 55, warmup_min: 10, cooldown_min: 6,
      intervals: [{ repeats: 3, duration_min: 12, target_pct_ftp_min: 82, target_pct_ftp_max: 86, recovery_min: 4 }],
    };
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12',
        entry: entry({ workout_type: 'sweet_spot', target_duration_min: 60, target_load: 55, details: { prescription: designed } }),
        target_duration_min: 90, reason: 'Longer.' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    // 36 min @84% + 8 min @50% + 46 min filler @65% → 78, not the stale 55.
    expect(update.payload.target_load).toBe(78);
  });

  it('leaves the load alone when an update touches nothing that sets it', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: entry({ target_load: 90 }), title: 'Renamed', reason: 'r' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload).not.toHaveProperty('target_load');
  });

  it('files strength and mobility work as other even when the coach says cycling', async () => {
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-11-20', title: 'Hip Mobility & Flexibility', workout_type: 'strength', sport: 'cycling', target_duration_min: 20, reason: 'x' },
    ]);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.sport).toBe('other');
    expect(insert.payload.target_load).toBeNull();
  });
});

describe('retyping a session', () => {
  const OLD = { version: 1, source: 'designer', predicted_load: 70, intervals: [{ repeats: 2, duration_min: 20, target_pct_ftp_min: 95, target_pct_ftp_max: 100, recovery_min: 5 }] };

  it('drops the old structure when the coach changes the type without intervals', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12',
        entry: entry({ workout_type: 'threshold', target_duration_min: 60, details: { prescription: OLD, timing: 'AM' } }),
        workout_type: 'endurance', reason: 'Easier day.' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.details).toEqual({ timing: 'AM' });
    expect(update.payload.target_load).toBe(48);
  });

  it('designs the new type afresh when it is one the designer builds', async () => {
    const NEW = { version: 1, source: 'designer', predicted_load: 66, intervals: [{ repeats: 4, duration_min: 4, target_pct_ftp_min: 110, target_pct_ftp_max: 120, recovery_min: 4 }] };
    const design = (draft) => (draft.workout_type === 'vo2max' ? { prescription: NEW, patch: {} } : null);
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12',
        entry: entry({ workout_type: 'threshold', target_duration_min: 60, sport: 'cycling', details: { prescription: OLD } }),
        workout_type: 'vo2max', reason: 'Switch to VO2.' },
    ], { design });
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.details.prescription).toEqual(NEW);
    expect(update.payload.target_load).toBe(66);
  });

  it('keeps the structure when the type is unchanged', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12',
        entry: entry({ workout_type: 'threshold', target_duration_min: 60, details: { prescription: OLD } }),
        title: 'Renamed', reason: 'r' },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update.payload.details).toBeUndefined();
  });
});

describe('the injected session designer', () => {
  const SET = { repeats: 5, duration_min: 4, target_pct_ftp_min: 110, target_pct_ftp_max: 120, recovery_min: 4 };
  const stub = (draft, meta) => (draft.workout_type === 'vo2max'
    ? {
      prescription: { version: 1, source: 'designer', intervals: [SET], rationale: [`week ${meta?.weekIndex ?? 'n/a'}`] },
      patch: {},
      summary: '5×4min, about 80 RSS.',
    }
    : null);

  it('fills a create that has no structure, and reports the design', async () => {
    const r = await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'VO2', workout_type: 'vo2max', target_load: 80, reason: 'Top end.' },
    ], { design: stub });
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.details.prescription.source).toBe('designer');
    expect(insert.payload).not.toHaveProperty('__design');
    expect(r.results[0].design).toBe('5×4min, about 80 RSS.');
  });

  it('never overrides a set the coach gave explicitly', async () => {
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'VO2', workout_type: 'vo2max', intervals: [{ ...SET, repeats: 3 }], reason: 'Mine.' },
    ], { design: stub });
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.details.prescription.source).toBe('coach');
    expect(insert.payload.details.prescription.intervals[0].repeats).toBe(3);
  });

  it('designs every pattern day of a block with its week index', () => {
    const { entries } = expandBlock({
      from: '2026-09-07', to: '2026-09-20',
      weekly_pattern: [{ day: 'tue', title: 'VO2', workout_type: 'vo2max', target_load: 80 }],
    }, new Set(), stub);
    expect(entries).toHaveLength(2);
    expect(entries[0].details.prescription.rationale).toEqual(['week 0']);
    expect(entries[1].details.prescription.rationale).toEqual(['week 1']);
  });

  it('writes the entry undesigned when the designer throws', async () => {
    const r = await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'VO2', workout_type: 'vo2max', reason: 'x' },
    ], { design: () => { throw new Error('boom'); } });
    expect(r.applied).toBe(1);
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.details).toBeNull();
  });

  it('applies the designer\'s patch when a gate eases the day', async () => {
    const easing = () => ({ prescription: null, patch: { workout_type: 'endurance', target_load: 55 }, summary: 'eased' });
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-10-06', title: 'VO2', workout_type: 'vo2max', target_load: 90, reason: 'x' },
    ], { design: easing });
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert.payload.workout_type).toBe('endurance');
    expect(insert.payload.target_load).toBe(55);
  });
});

describe('expandBlock — two-a-days (multisport phase 3)', () => {
  // 2026-09-07 is a Monday.
  const WEEK = { op: 'generate_block', from: '2026-09-07', to: '2026-09-13' };

  it('puts a run pattern beside existing rides in slot 1', async () => {
    const { buildDayIndex } = await import('./calendarOccupancy.js');
    const index = buildDayIndex([{ date: '2026-09-08', slot: 0, type: 'workout', sport: 'cycling' }]);
    const { entries, skipped } = expandBlock(
      { ...WEEK, weekly_pattern: [{ day: 'tue', title: 'Easy Run', sport: 'running' }] },
      index,
    );
    expect(skipped).toEqual([]);
    expect(entries).toEqual([expect.objectContaining({ date: '2026-09-08', slot: 1, sport: 'running' })]);
  });

  it('skips race days, rest days and same-sport days, and says why', async () => {
    const { buildDayIndex } = await import('./calendarOccupancy.js');
    const index = buildDayIndex([
      { date: '2026-09-07', slot: 0, type: 'race', workout_type: 'gravel' },
      { date: '2026-09-08', slot: 0, type: 'rest' },
      { date: '2026-09-09', slot: 0, type: 'workout', workout_id: 'run_easy' },
    ]);
    const { entries, skipped } = expandBlock(
      {
        ...WEEK,
        weekly_pattern: [
          { day: 'mon', title: 'Run', sport: 'running' },
          { day: 'tue', title: 'Run', sport: 'running' },
          { day: 'wed', title: 'Run', sport: 'running' },
          { day: 'thu', title: 'Run', sport: 'running' },
        ],
      },
      index,
    );
    expect(entries.map((e) => e.date)).toEqual(['2026-09-10']);
    expect(skipped.map((s) => s.reason)).toEqual(['race day', 'rest day', 'day already has a running session']);
  });

  it('gives a session with no sport the athlete primary sport', () => {
    const { entries } = expandBlock(
      { ...WEEK, weekly_pattern: [{ day: 'mon', title: 'Session' }] },
      new Map(),
      null,
      'running',
    );
    expect(entries[0].sport).toBe('running');
  });

  it('never hands a run to the %FTP session designer', () => {
    const design = vi.fn(() => ({ patch: { title: 'designed' } }));
    const { entries } = expandBlock(
      { ...WEEK, weekly_pattern: [{ day: 'mon', title: 'Run', sport: 'running' }, { day: 'mon', title: 'Ride', sport: 'cycling' }] },
      new Map(),
      design,
    );
    expect(design).toHaveBeenCalledTimes(1);
    expect(entries.find((e) => e.sport === 'running').title).toBe('Run');
  });

  it('stores a run interval set as a pace prescription', () => {
    const { entries } = expandBlock(
      {
        ...WEEK,
        weekly_pattern: [{
          day: 'mon', title: 'Cruise', sport: 'running',
          intervals: [{ repeats: 4, duration_min: 5, target_pct_threshold_pace_min: 95, target_pct_threshold_pace_max: 100, recovery_min: 2 }],
        }],
      },
      new Map(),
    );
    expect(entries[0].details.prescription).toMatchObject({
      basis: 'pace',
      intervals: [{ target_pct_threshold_pace_min: 95, target_pct_threshold_pace_max: 100 }],
    });
  });
});

describe('race priority', () => {
  const race = (over = {}) => entry({
    type: 'race', title: 'The Rad',
    details: { race_type: 'gravel', distance_km: 182 }, ...over,
  });

  it('merges priority into the race details without dropping what is there', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: race(), priority: 'B', reason: 'Athlete said it is a B race.' },
    ]);
    const update = calls.find((c) => c.table === 'calendar_entries' && c.op === 'update');
    expect(update.payload.details).toEqual({ race_type: 'gravel', distance_km: 182, priority: 'B' });
  });

  it('mirrors the priority onto the race_goals twin, scoped to the athlete', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: race(), priority: 'C', reason: 'Training race now.' },
    ]);
    const mirror = calls.find((c) => c.table === 'race_goals' && c.op === 'update');
    expect(mirror.payload).toEqual({ priority: 'C' });
    expect(mirror.filters).toMatchObject({ user_id: USER, id: race().id });
  });

  it('leaves details alone when no priority is given', async () => {
    await applyCalendarOps(USER, [
      { op: 'update', handle: 'sess_1af3bc12', entry: race(), title: 'The Rad 2026', reason: 'Name.' },
    ]);
    const update = calls.find((c) => c.table === 'calendar_entries' && c.op === 'update');
    expect(update.payload).not.toHaveProperty('details');
    expect(calls.some((c) => c.table === 'race_goals')).toBe(false);
  });

  it('stores priority on a created race', async () => {
    await applyCalendarOps(USER, [
      { op: 'create', date: '2026-11-07', title: 'Wild West CX', type: 'race', priority: 'B', reason: 'Athlete told me.' },
    ]);
    expect(calls.find((c) => c.op === 'insert').payload.details).toEqual({ priority: 'B' });
  });
});

describe('expandBlock — strength beside rides and runs, with timing', () => {
  // 2026-09-07 is a Monday.
  const WEEK = { op: 'generate_block', from: '2026-09-07', to: '2026-09-13' };

  it('puts a strength session beside an existing ride instead of skipping it as a second ride', async () => {
    const { buildDayIndex } = await import('./calendarOccupancy.js');
    const index = buildDayIndex([{ date: '2026-09-09', slot: 0, type: 'workout', sport: 'cycling' }]);
    const { entries, skipped } = expandBlock(
      { ...WEEK, weekly_pattern: [{ day: 'wed', title: 'Full Body Strength', workout_type: 'strength', timing: 'PM, 6h+ after the ride' }] },
      index,
      null,
      'cycling',
    );
    expect(skipped).toEqual([]);
    expect(entries).toEqual([expect.objectContaining({ date: '2026-09-09', slot: 1, sport: 'other' })]);
    expect(entries[0].details).toEqual({ timing: 'PM, 6h+ after the ride' });
  });

  it('never hands a strength session to the %FTP designer', () => {
    const design = vi.fn(() => ({ patch: { title: 'designed' } }));
    expandBlock(
      { ...WEEK, weekly_pattern: [{ day: 'mon', title: 'Lift', sport: 'other' }] },
      new Map(),
      design,
    );
    expect(design).not.toHaveBeenCalled();
  });
});

describe('expandBlock — weekly availability and date overrides', () => {
  // Mon 2026-09-07 .. Sun 2026-09-13 (Thu = 2026-09-10, Fri = 2026-09-11)
  const WEEK = { op: 'generate_block', from: '2026-09-07', to: '2026-09-13' };

  it('skips blocked dates (weekly and override) and allows dates freed by an override', () => {
    const availability = {
      weeklyAvailability: [
        { dayOfWeek: 5, status: 'blocked' }, // Fridays usually blocked
      ],
      dateOverrides: [
        { specific_date: '2026-09-10', is_blocked: true, notes: 'Work travel' },  // Block Thu override
        { specific_date: '2026-09-11', is_blocked: false, notes: 'Day off' },     // Free up Fri override
      ],
    };

    const { entries, skipped } = expandBlock(
      {
        ...WEEK,
        weekly_pattern: [
          { day: 'tue', title: 'Threshold', workout_type: 'threshold' },
          { day: 'thu', title: 'Sweet Spot', workout_type: 'sweet_spot' },
          { day: 'fri', title: 'Endurance', workout_type: 'endurance' },
        ],
      },
      new Map(),
      null,
      'cycling',
      availability,
    );

    expect(entries.map((e) => e.date)).toEqual(['2026-09-08', '2026-09-11']);
    expect(skipped).toEqual([{ date: '2026-09-10', reason: 'day is blocked' }]);
  });
});
