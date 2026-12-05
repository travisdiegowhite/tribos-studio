/**
 * The coach's memory of its own calendar changes.
 *
 * The regression this guards (2026-12-03): the coach turned today's "Core
 * Stability" into an "FTP Test", deleted the FTP Test when the athlete changed
 * their mind, then — asked to "go back to what we had" — read the empty day
 * off the calendar and said it had always been empty. These tests run that
 * conversation against an in-memory calendar and check that the record shows
 * what was there, and that one revert puts it back.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

// ─── A tiny in-memory PostgREST ──────────────────────────────────────────────

const db = { calendar_entries: [], coach_calendar_changes: [], calendar_change_proposals: [] };
let idSeq = 0;

function query(table) {
  const filters = [];
  let op = 'select';
  let payload = null;
  let order = null;
  let limit = null;
  let single = null;
  let returning = false;

  const rows = () => db[table].filter((r) => filters.every((f) => f(r)));
  const run = () => {
    if (op === 'insert') {
      const list = (Array.isArray(payload) ? payload : [payload]).map((r) => ({
        id: r.id ?? randomUUID(),
        created_at: r.created_at ?? new Date(Date.now() + ++idSeq).toISOString(),
        ...r,
      }));
      for (const r of list) {
        if (db[table].some((x) => x.id === r.id)) return { data: null, error: { message: 'duplicate key' } };
      }
      db[table].push(...list);
      return { data: single ? list[0] : list, error: null };
    }
    if (op === 'update') {
      const hit = rows();
      for (const r of hit) Object.assign(r, payload);
      return { data: returning ? hit.map((r) => ({ id: r.id })) : null, error: null };
    }
    if (op === 'delete') {
      const hit = new Set(rows());
      db[table] = db[table].filter((r) => !hit.has(r));
      return { data: null, error: null };
    }
    let out = rows().map((r) => ({ ...r }));
    if (order) out.sort((a, b) => (a[order.col] < b[order.col] ? -1 : 1) * (order.asc ? 1 : -1));
    if (limit != null) out = out.slice(0, limit);
    if (single === 'maybe') return { data: out[0] ?? null, error: null };
    if (single) return { data: out[0] ?? null, error: out[0] ? null : { message: 'no rows' } };
    return { data: out, error: null };
  };

  const b = {
    select() { if (op === 'insert' || op === 'update') returning = true; return b; },
    insert(p) { op = 'insert'; payload = p; return b; },
    update(p) { op = 'update'; payload = p; return b; },
    delete() { op = 'delete'; return b; },
    eq(col, val) { filters.push((r) => r[col] === val); return b; },
    gte(col, val) { filters.push((r) => r[col] >= val); return b; },
    lte(col, val) { filters.push((r) => r[col] <= val); return b; },
    in(col, vals) { filters.push((r) => vals.includes(r[col])); return b; },
    order(col, opts = {}) { if (!order) order = { col, asc: opts.ascending !== false }; return b; },
    limit(n) { limit = n; return b; },
    single() { single = true; return b; },
    maybeSingle() { single = 'maybe'; return b; },
    then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
  };
  return b;
}

vi.mock('./supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({ from: (t) => query(t) }),
  supabase: { from: (t) => query(t) },
}));

const {
  describeAppliedOps, recordCoachChange, fetchChangeMemory, formatChangeMemoryBlock,
  planRevert, handleRevertOps, changeHandle, proposalHandle,
} = await import('./coachChangeLog.js');
const { applyCalendarOps } = await import('./calendarChangeApply.js');
const { validateOps, buildHandleMap, entryHandle } = await import('./calendarChangeTool.js');

const USER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const OTHER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const TODAY = '2026-12-03';

function seedEntry(over = {}) {
  const row = {
    id: over.id ?? randomUUID(),
    user_id: USER, date: TODAY, slot: 0, type: 'workout', title: 'Core Stability',
    workout_type: 'core', sport: 'other', target_duration_min: 30, target_load: 20,
    status: 'planned', pinned: false, notes: 'Planks and dead bugs', details: null,
    source: 'plan', plan_id: null, coach_rationale: null, completed_at: null, activity_id: null,
    ...over,
  };
  db.calendar_entries.push(row);
  return row;
}

/** One coach turn: resolve handles against the live table, apply, journal. */
async function coachTurn(operations, summary) {
  const entries = db.calendar_entries.filter((r) => r.user_id === USER).map((r) => ({ ...r }));
  const { byHandle, ambiguous } = buildHandleMap(entries);
  const { valid, errors, resolved } = validateOps(operations, byHandle, ambiguous, 'cycling');
  expect(errors).toEqual([]);
  expect(valid).toBe(true);
  const applyResult = await applyCalendarOps(USER, resolved, { source: 'coach' });
  const logged = await recordCoachChange(USER, {
    summary, items: describeAppliedOps(resolved, applyResult), undo: applyResult.undo,
  });
  return { applyResult, logged };
}

beforeEach(() => {
  db.calendar_entries = [];
  db.coach_calendar_changes = [];
  db.calendar_change_proposals = [];
});

describe('the 2026-12-03 conversation', () => {
  it('remembers what a retyped-then-deleted session was, and one revert puts it back', async () => {
    const core = seedEntry();
    const handle = entryHandle(core.id);

    // "Could try adding the FTP test again" → Core Stability becomes FTP Test.
    const t1 = await coachTurn([{
      op: 'update', handle, title: 'FTP Test', workout_type: 'threshold', sport: 'cycling',
      target_duration_min: 45, reason: 'A current FTP sharpens every hard session.',
    }], 'Swap today for an FTP test');
    // "No, remove the FTP test" → deleted.
    await coachTurn([{ op: 'delete', handle, reason: 'Athlete changed their mind.' }], 'Remove the FTP test');

    expect(db.calendar_entries).toHaveLength(0);

    // Next turn: the record is in the prompt, with what the day used to hold.
    const memory = await fetchChangeMemory(USER);
    const block = formatChangeMemoryBlock(memory, 'America/Denver');
    expect(block).toContain('YOUR RECENT CALENDAR CHANGES');
    expect(block).toMatch(/WAS "Core Stability" \(workout, other, 30min, 2026-12-03\) → NOW "FTP Test"/);
    expect(block).toMatch(/REMOVED "FTP Test"/);
    expect(block).toContain(t1.logged.handle);

    // "Go back to what we had" → revert the EARLIEST change.
    const r = await handleRevertOps(USER, [{ op: 'revert', change: t1.logged.handle, reason: 'Back to the original week.' }], memory);
    expect(r.success).toBe(true);
    expect(r.reverted).toHaveLength(2); // the delete is undone first, then the retype

    const back = db.calendar_entries.filter((e) => e.user_id === USER);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({
      id: core.id, title: 'Core Stability', workout_type: 'core', sport: 'other',
      target_duration_min: 30, notes: 'Planks and dead bugs', source: 'plan', status: 'planned',
    });
    expect(db.coach_calendar_changes.every((c) => c.reverted_at)).toBe(true);

    // And the record says so, so it is not reverted twice.
    const after = formatChangeMemoryBlock(await fetchChangeMemory(USER), 'UTC');
    expect(after.match(/REVERTED/g)).toHaveLength(2);
  });

  it('a coach move leaves a "moved here" note, and reverting it takes the note away', async () => {
    // provenance: null, as the coach's window read returns it (WINDOW_COLUMNS).
    const core = seedEntry({ provenance: null });
    const startedOn = core.date;
    const handle = entryHandle(core.id);
    const t1 = await coachTurn([{ op: 'move', handle, date: '2026-12-05', reason: 'Work ran late.' }], 'Move it to Saturday');

    const moved = db.calendar_entries.find((e) => e.id === core.id);
    expect(moved).toMatchObject({
      date: '2026-12-05',
      coach_rationale: 'Work ran late.',
      provenance: { original_date: startedOn, moved_by: 'coach' },
    });

    const r = await handleRevertOps(USER, [{ op: 'revert', change: t1.logged.handle, reason: 'Undo.' }], await fetchChangeMemory(USER));
    expect(r.success).toBe(true);
    const back = db.calendar_entries.find((e) => e.id === core.id);
    expect(back.date).toBe(startedOn);
    expect(back.provenance).toBeNull();
  });

  it('withdraws a pending proposal the athlete called off', async () => {
    db.calendar_change_proposals.push({
      id: 'cccccccc-0000-4000-8000-000000000001', user_id: USER, outcome: 'pending', summary: 'Swap Sweet Spot for FTP test',
      ops: [{ op: 'update', entry_id: 'dddddddd-0000-4000-8000-000000000001', before: { title: 'Sweet Spot', date: TODAY }, after: { title: 'FTP Test' } }],
      created_at: new Date().toISOString(),
    });
    const memory = await fetchChangeMemory(USER);
    const block = formatChangeMemoryBlock(memory, 'UTC');
    const handle = proposalHandle('cccccccc-0000-4000-8000-000000000001');
    expect(block).toContain(`${handle}`);
    expect(block).toContain('PENDING');

    const r = await handleRevertOps(USER, [{ op: 'revert', change: handle, reason: 'Called off.' }], memory);
    expect(r.success).toBe(true);
    expect(r.withdrawn).toEqual([handle]);
    expect(db.calendar_change_proposals[0].outcome).toBe('expired');
  });
});

describe('revert safety', () => {
  it('leaves a session the athlete has since completed alone', async () => {
    const e = seedEntry({ title: 'Easy Spin', sport: 'cycling', workout_type: 'endurance' });
    const { logged } = await coachTurn([{ op: 'move', handle: entryHandle(e.id), date: '2026-12-04', reason: 'Fresher legs.' }]);
    db.calendar_entries[0].status = 'done';

    const r = await handleRevertOps(USER, [{ op: 'revert', change: logged.handle, reason: 'Undo.' }], await fetchChangeMemory(USER));
    expect(r.success).toBe(true);
    expect(r.kept?.[0]).toMatch(/completed/);
    expect(db.calendar_entries[0].date).toBe('2026-12-04');
  });

  it('removes what a create added', async () => {
    const { logged } = await coachTurn([{ op: 'create', date: TODAY, title: 'FTP Test', sport: 'cycling', reason: 'Test.' }]);
    expect(db.calendar_entries).toHaveLength(1);
    const r = await handleRevertOps(USER, [{ op: 'revert', change: logged.handle, reason: 'Undo.' }], await fetchChangeMemory(USER));
    expect(r.success).toBe(true);
    expect(db.calendar_entries).toHaveLength(0);
  });

  it('removes a generated block, but not a session from it the athlete has done', async () => {
    const { logged } = await coachTurn([{
      op: 'generate_block', from: '2026-12-07', to: '2026-12-20', sport: 'cycling', reason: 'Base.',
      weekly_pattern: [{ day: 'tue', title: 'Endurance', workout_type: 'endurance', target_duration_min: 60 }],
    }]);
    expect(db.calendar_entries).toHaveLength(2);
    db.calendar_entries[0].status = 'done';
    const r = await handleRevertOps(USER, [{ op: 'revert', change: logged.handle, reason: 'Undo.' }], await fetchChangeMemory(USER));
    expect(r.success).toBe(true);
    expect(r.applied).toBe(1);
    expect(r.kept).toHaveLength(1);
    expect(db.calendar_entries).toHaveLength(1);
    expect(db.calendar_entries[0].status).toBe('done');
  });

  it('refuses an unknown or already-reverted handle, and changes nothing', async () => {
    const memory = await fetchChangeMemory(USER);
    const r = await handleRevertOps(USER, [{ op: 'revert', change: 'chg_deadbeef', reason: 'x' }], memory);
    expect(r.success).toBe(false);
    expect(r.applied).toBe(0);
  });

  it('only sees this athlete\'s changes', async () => {
    db.coach_calendar_changes.push({
      id: 'eeeeeeee-0000-4000-8000-000000000001', user_id: OTHER, items: [], undo: [],
      created_at: new Date().toISOString(), reverted_at: null,
    });
    const memory = await fetchChangeMemory(USER);
    expect(memory.changes).toHaveLength(0);
    const r = await handleRevertOps(USER, [{ op: 'revert', change: changeHandle('eeeeeeee-0000-4000-8000-000000000001'), reason: 'x' }], memory);
    expect(r.success).toBe(false);
  });

  it('refuses to revert without a readable record', async () => {
    const r = await handleRevertOps(USER, [{ op: 'revert', change: 'chg_12345678', reason: 'x' }], null);
    expect(r.success).toBe(false);
  });
});

describe('planRevert', () => {
  const c = (id, t, ids, reverted = null) => ({
    id, created_at: `2026-12-03T10:0${t}:00Z`, reverted_at: reverted,
    items: ids.map((entry_id) => ({ op: 'update', entry_id })), undo: [],
  });

  it('also undoes later changes to the same entries, newest first, and leaves others', () => {
    const c1 = c('1', 1, ['x']);
    const c2 = c('2', 2, ['y']);
    const c3 = c('3', 3, ['x', 'z']);
    const c4 = c('4', 4, ['z']);
    expect(planRevert(c1, [c4, c2, c3, c1]).map((x) => x.id)).toEqual(['4', '3', '1']);
  });

  it('skips changes already reverted', () => {
    const c1 = c('1', 1, ['x']);
    const c2 = c('2', 2, ['x'], '2026-12-03T11:00:00Z');
    expect(planRevert(c1, [c1, c2]).map((x) => x.id)).toEqual(['1']);
    expect(planRevert(c2, [c1, c2])).toEqual([]);
  });
});

describe('describeAppliedOps', () => {
  it('leaves out failed ops and deduped creates', () => {
    const resolved = [
      { op: 'create', date: TODAY, title: 'A', reason: 'r' },
      { op: 'create', date: TODAY, title: 'B', reason: 'r' },
      { op: 'delete', handle: 'sess_1', entry: { id: 'e1', date: TODAY, title: 'C' }, reason: 'r' },
    ];
    const items = describeAppliedOps(resolved, {
      results: [{ ok: true, id: 'n1' }, { ok: true, deduped: true }, { ok: false, error: 'x' }],
      undo: [{ opIndex: 0, op: 'delete', id: 'n1' }],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ op: 'create', entry_id: 'n1', after: { title: 'A' } });
  });
});

describe('formatChangeMemoryBlock', () => {
  it('costs nothing on a quiet week', () => {
    expect(formatChangeMemoryBlock({ ok: true, changes: [], proposals: [] })).toBe('');
  });
  it('says so when the record could not be read', () => {
    expect(formatChangeMemoryBlock({ ok: false, changes: [], proposals: [] })).toMatch(/UNAVAILABLE/);
  });
});
