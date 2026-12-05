/**
 * The coach's memory of its own calendar changes.
 *
 * WHY THIS EXISTS. Conversation history reaches the coach as TEXT ONLY: every
 * client sends the prose of earlier replies, never the calendar_change calls
 * behind them or what they returned. On 2026-12-03 the coach turned today's
 * "Core Stability" into an "FTP Test", deleted the FTP Test two turns later
 * when the athlete changed their mind, and then — asked to "go back to what
 * we had" — read the now-empty day off the calendar and told the athlete it
 * had always been empty. Nothing anywhere remembered that Core Stability had
 * existed, although `applyCalendarOps` had computed its before-state (the
 * `undo` list) and handed it back on every write since it was written.
 *
 * Three pieces, all here so they agree on one shape:
 *
 *   1. RECORD — `describeAppliedOps` + `recordCoachChange` journal every
 *      change the server applied, with the before-state of every entry it
 *      touched (migration 145, `coach_calendar_changes`).
 *   2. RECALL — `fetchChangeMemory` + `formatChangeMemoryBlock` put the last
 *      week of those changes, and of the coach's proposals, back into the
 *      system prompt, addressed by `chg_` / `prop_` handles. Proposals were
 *      just as invisible: the coach re-did a swap it had already put up for
 *      approval because it could not see the pending card.
 *   3. REVERT — `planRevert` + `executeRevert` + `withdrawProposal` back the
 *      calendar_change `revert` op, so "go back" restores exactly what was
 *      there, from the journal, rather than the model rebuilding it from a
 *      memory it does not have.
 *
 * Every read and write is fail-soft: a coach without this memory is the coach
 * we shipped yesterday; a coach that 500s is an outage. Failures are logged
 * loudly, because a silent one looks exactly like "nothing changed recently"
 * (see CLAUDE.md, "Migrations are applied by hand").
 *
 * Service-role client only, via the shared singleton. Every statement filters
 * on `user_id` — on this client that IS the security boundary.
 */

import { getSupabaseAdmin } from './supabaseAdmin.js';
import { entryHandle } from './calendarChangeTool.js';
import { writeWithSportFallback } from './calendarSportColumn.js';

export const CHANGE_LOG_TABLE = 'coach_calendar_changes';
/** How far back the coach remembers, and can revert. */
export const CHANGE_MEMORY_DAYS = 7;
export const MAX_REMEMBERED_CHANGES = 12;
export const MAX_REMEMBERED_PROPOSALS = 8;

/** Opaque handles, same derivation as sess_: the model never sees a uuid. */
export function changeHandle(id) {
  return 'chg_' + String(id).replace(/-/g, '').slice(0, 8);
}
export function proposalHandle(id) {
  return 'prop_' + String(id).replace(/-/g, '').slice(0, 8);
}

// ─── 1. Record ────────────────────────────────────────────────────────────────

const BRIEF_KEYS = ['date', 'title', 'type', 'workout_type', 'sport', 'status', 'target_duration_min'];
const OP_AFTER_KEYS = ['title', 'type', 'workout_type', 'sport', 'target_duration_min'];

/** The few fields of an entry worth showing the coach. */
export function brief(row) {
  if (!row) return null;
  const out = {};
  for (const k of BRIEF_KEYS) {
    if (row[k] != null && row[k] !== '') out[k] = row[k];
  }
  return out;
}

/**
 * What an applied operation list did, entry by entry, for the coach to read
 * back later. `applyResult.results` is index-aligned with `resolved` (one
 * result per op, success or not); `undo` items carry `opIndex`.
 *
 * Failed ops and deduped creates changed nothing and are left out.
 */
export function describeAppliedOps(resolved = [], applyResult = {}) {
  const results = applyResult.results || [];
  const undo = applyResult.undo || [];
  const items = [];

  resolved.forEach((op, i) => {
    const r = results[i];
    if (!r?.ok || r.deduped) return;

    if (op.op === 'generate_block') {
      if (!r.created) return;
      const ids = undo.find((u) => u.opIndex === i && u.op === 'delete_many')?.ids || [];
      items.push({
        op: 'generate_block',
        from: op.from,
        to: op.to,
        created: r.created,
        titles: [...new Set((op.weekly_pattern || []).map((d) => String(d.title || '').trim()).filter(Boolean))].slice(0, 6),
        entry_ids: ids,
      });
      return;
    }

    if (op.op === 'create') {
      items.push({
        op: 'create',
        entry_id: r.id ?? null,
        date: op.date,
        before: null,
        after: brief({ ...op, type: op.type || 'workout' }),
      });
      return;
    }

    const before = brief(op.entry);
    let after;
    if (op.op === 'delete') after = null;
    else if (op.op === 'move') after = { ...before, date: op.date };
    else if (op.op === 'set_status') after = { ...before, status: op.status };
    else {
      after = { ...before };
      for (const k of OP_AFTER_KEYS) if (op[k] != null) after[k] = op[k];
    }
    items.push({ op: op.op, entry_id: op.entry?.id ?? null, date: op.entry?.date ?? null, before, after });
  });

  return items;
}

/**
 * Journal one applied change. Never throws.
 * @returns {Promise<{id?: string, handle?: string, error?: string}>}
 */
export async function recordCoachChange(userId, { summary = null, items = [], undo = [] } = {}) {
  if (!userId || items.length === 0) return {};
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from(CHANGE_LOG_TABLE)
      .insert({ user_id: userId, summary, items, undo })
      .select('id')
      .single();
    if (error) {
      console.error(`[coach-change-log] record failed (is migration 145 applied?): ${error.message}`);
      return { error: error.message };
    }
    return { id: data.id, handle: changeHandle(data.id) };
  } catch (err) {
    console.error('[coach-change-log] record threw:', err?.message || err);
    return { error: err?.message || String(err) };
  }
}

// ─── 2. Recall ────────────────────────────────────────────────────────────────

/**
 * The last week of the coach's changes (oldest first) and proposals.
 * Never throws; `ok: false` means at least one half could not be read.
 */
export async function fetchChangeMemory(userId, now = new Date()) {
  const empty = { ok: true, changes: [], proposals: [], byChange: new Map(), byProposal: new Map() };
  if (!userId) return empty;
  const since = new Date(now.getTime() - CHANGE_MEMORY_DAYS * 86_400_000).toISOString();
  try {
    const supabase = getSupabaseAdmin();
    const [changesRes, proposalsRes] = await Promise.all([
      supabase
        .from(CHANGE_LOG_TABLE)
        .select('id, summary, items, undo, reverted_at, created_at')
        .eq('user_id', userId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(MAX_REMEMBERED_CHANGES),
      supabase
        .from('calendar_change_proposals')
        .select('id, summary, ops, outcome, outcome_at, created_at')
        .eq('user_id', userId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(MAX_REMEMBERED_PROPOSALS),
    ]);
    if (changesRes.error) {
      console.error(`[coach-change-log] read failed (is migration 145 applied?): ${changesRes.error.message}`);
    }
    if (proposalsRes.error) {
      console.error(`[coach-change-log] proposal read failed: ${proposalsRes.error.message}`);
    }
    const changes = (changesRes.data || []).slice().reverse();
    const proposals = (proposalsRes.data || []).slice().reverse();
    return {
      ok: !changesRes.error && !proposalsRes.error,
      changes,
      proposals,
      byChange: new Map(changes.map((c) => [changeHandle(c.id), c])),
      byProposal: new Map(proposals.map((p) => [proposalHandle(p.id), p])),
    };
  } catch (err) {
    console.error('[coach-change-log] read threw:', err?.message || err);
    return { ...empty, ok: false };
  }
}

const SPORT_TAG = { cycling: 'ride', running: 'run', multi: 'multi', other: 'other' };

/** `"Core Stability" (workout, other, 30min, 2026-12-03)` */
export function describeEntry(b, { withDate = true } = {}) {
  if (!b) return '(nothing)';
  const bits = [b.type || 'workout'];
  if (b.sport) bits.push(SPORT_TAG[b.sport] || b.sport);
  if (b.target_duration_min) bits.push(`${b.target_duration_min}min`);
  if (b.status && b.status !== 'planned') bits.push(b.status);
  if (withDate && b.date) bits.push(b.date);
  return `"${b.title || '(untitled)'}" (${bits.join(', ')})`;
}

function describeItem(item) {
  if (item.op === 'generate_block') {
    const what = item.titles?.length ? ` — ${item.titles.join(', ')}` : '';
    return `generate_block ${item.from} → ${item.to}: added ${item.created} sessions${what}`;
  }
  const handle = item.entry_id ? entryHandle(item.entry_id) : '(new)';
  switch (item.op) {
    case 'create':
      return `create ${handle}: added ${describeEntry(item.after)}`;
    case 'delete':
      return `delete ${handle}: REMOVED ${describeEntry(item.before)}`;
    case 'move':
      return `move ${handle}: ${describeEntry(item.before)} moved to ${item.after?.date}`;
    case 'set_status':
      return `set_status ${handle}: ${describeEntry(item.before)} marked ${item.after?.status}`;
    default:
      return `update ${handle}: WAS ${describeEntry(item.before)} → NOW ${describeEntry(item.after, { withDate: false })}`;
  }
}

function describeProposalOp(op) {
  const handle = op.entry_id ? entryHandle(op.entry_id) : '(new)';
  const before = brief(op.before);
  const after = op.after ? { ...before, ...brief(op.after) } : null;
  switch (op.op) {
    case 'delete': return `delete ${handle}: ${describeEntry(before)}`;
    case 'move': return `move ${handle}: ${describeEntry(before)} to ${op.after?.date}`;
    case 'set_status': return `set_status ${handle}: ${describeEntry(before)} → ${op.after?.status}`;
    case 'create': return `create: ${describeEntry(after)}`;
    default: return `update ${handle}: ${describeEntry(before)} → ${describeEntry(after, { withDate: false })}`;
  }
}

function stamp(iso, timezone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      timeZone: timezone || 'UTC',
    });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

const PROPOSAL_STATE = {
  pending: 'PENDING — awaiting the athlete',
  accepted: 'accepted by the athlete',
  rejected: 'rejected by the athlete',
  partial: 'partly accepted by the athlete',
  expired: 'withdrawn',
};

/**
 * The block the coach reads. Empty string when there is nothing to remember,
 * so a quiet week costs no tokens.
 */
export function formatChangeMemoryBlock(memory, timezone = 'UTC') {
  if (!memory) return '';
  const { changes = [], proposals = [] } = memory;
  if (!memory.ok && changes.length === 0 && proposals.length === 0) {
    return `\n\n=== YOUR RECENT CALENDAR CHANGES ===
UNAVAILABLE this turn — the record of your earlier calendar changes could not be read.
If the athlete asks you to undo or restore something, say you cannot see your earlier
changes right now rather than guessing what the calendar used to hold.`;
  }
  if (changes.length === 0 && proposals.length === 0) return '';

  const sections = [];
  if (changes.length > 0) {
    const lines = changes.map((c) => {
      const head = `${changeHandle(c.id)}  ${stamp(c.created_at, timezone)}${c.summary ? `  "${String(c.summary).slice(0, 120)}"` : ''}${c.reverted_at ? `  [REVERTED ${stamp(c.reverted_at, timezone)}]` : ''}`;
      const body = (c.items || []).map((it) => `    - ${describeItem(it)}`);
      return [head, ...body].join('\n');
    });
    sections.push(`=== YOUR RECENT CALENDAR CHANGES (last ${CHANGE_MEMORY_DAYS} days, oldest first) ===
Changes YOU applied with calendar_change, with what each entry WAS before you touched it.
Conversation history shows only your words, never your tool calls: THIS is the record of
what you actually did. An entry you deleted is no longer in the CALENDAR block — it is here.
${lines.join('\n')}`);
  }

  if (proposals.length > 0) {
    const lines = proposals.map((p) => {
      const state = PROPOSAL_STATE[p.outcome] || p.outcome;
      const head = `${proposalHandle(p.id)}  ${stamp(p.created_at, timezone)}  ${state}${p.summary ? `  "${String(p.summary).slice(0, 120)}"` : ''}`;
      const body = (p.ops || []).map((op) => `    - ${describeProposalOp(op)}`);
      return [head, ...body].join('\n');
    });
    sections.push(`=== YOUR CALENDAR PROPOSALS (last ${CHANGE_MEMORY_DAYS} days) ===
Changes you asked the athlete to approve. A PENDING one has changed nothing yet.
${lines.join('\n')}`);
  }

  sections.push(`HOW TO USE THIS RECORD:
- "Undo that", "go back to what we had", "never mind", "that's not how it was": find the
  change(s) above and call calendar_change with ONE operation { "op": "revert", "change": "chg_…" }
  (plus a reason). The server puts every entry that change touched back exactly as it was —
  including entries you deleted — and also undoes any LATER change of yours to the same
  entries. To go back to how things were before several changes, revert the EARLIEST one.
  Never rebuild the old state by hand with create/update, and never "undo" by deleting: a
  session you retyped and then deleted loses what was there before.
- A PENDING proposal the athlete no longer wants, or that a later change replaced, is
  withdrawn with { "op": "revert", "change": "prop_…" }. Withdraw it in the same breath as
  any revert, or the athlete can still approve a change they already called off. Do not
  make the same change again while it is pending — tell them it is waiting for their tap.
- When the athlete asks what was there before, answer from the WAS side above, not from the
  current CALENDAR block.`);

  return `\n\n${sections.join('\n\n')}`;
}

// ─── 3. Revert ────────────────────────────────────────────────────────────────

/** Every calendar entry id a journalled change touched. */
export function changeEntryIds(change) {
  const ids = new Set();
  for (const it of change?.items || []) {
    if (it.entry_id) ids.add(it.entry_id);
    for (const id of it.entry_ids || []) ids.add(id);
  }
  for (const u of change?.undo || []) {
    if (u.id) ids.add(u.id);
    if (u.row?.id) ids.add(u.row.id);
    for (const id of u.ids || []) ids.add(id);
  }
  return ids;
}

/**
 * Which changes a revert of `target` has to undo, newest first.
 *
 * Reverting a change means "put its entries back as they were before it", so
 * any LATER, unreverted change that touched one of those entries has to be
 * undone first — otherwise restoring the old Core Stability would leave the
 * FTP Test a later edit made of it, or fail on a row a later delete removed.
 * The overlap is followed transitively. Changes to other entries are left
 * alone: the athlete may still want them.
 *
 * Pure. `changes` in any order.
 *
 * @returns {Array} changes to undo, newest first; [] if the target is reverted.
 */
export function planRevert(target, changes = []) {
  if (!target || target.reverted_at) return [];
  const ordered = changes
    .filter((c) => !c.reverted_at)
    .slice()
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const start = ordered.findIndex((c) => c.id === target.id);
  const chosen = [target];
  const touched = changeEntryIds(target);
  if (start === -1) return chosen;
  for (const later of ordered.slice(start + 1)) {
    const ids = changeEntryIds(later);
    if ([...ids].some((id) => touched.has(id))) {
      chosen.push(later);
      for (const id of ids) touched.add(id);
    }
  }
  return chosen.reverse();
}

const RESTORE_FIELDS = [
  'date', 'type', 'title', 'workout_id', 'workout_type', 'target_load', 'target_duration_min',
  'target_distance_km', 'status', 'completed_at', 'skipped_reason', 'notes', 'coach_rationale',
  'details', 'sport',
  // A move writes original_date / moved_by here; reverting it must take the
  // "moved here" note away too. Older journal rows have no provenance key and
  // pick() skips it.
  'provenance',
];
const REINSERT_FIELDS = [...RESTORE_FIELDS, 'pinned', 'plan_id', 'source', 'activity_id'];

/** Has the athlete acted on this entry since the coach changed it? */
function athleteActedOn(current, wasRow = null) {
  if (!current) return null;
  if (current.status === 'done' && wasRow?.status !== 'done') return 'it has since been completed';
  if (current.pinned === true && wasRow?.pinned !== true) return 'the athlete has since adjusted it';
  return null;
}

async function readRow(supabase, userId, id) {
  const { data, error } = await supabase
    .from('calendar_entries')
    .select('id, date, slot, title, status, pinned')
    .eq('user_id', userId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`Could not read entry: ${error.message}`);
  return data || null;
}

async function freeSlot(supabase, userId, dateKey, preferred = 0, skipId = null) {
  const { data, error } = await supabase
    .from('calendar_entries')
    .select('id, slot')
    .eq('user_id', userId)
    .eq('date', dateKey);
  if (error) throw new Error(`Could not read slots for ${dateKey}: ${error.message}`);
  const taken = new Set((data || []).filter((r) => r.id !== skipId).map((r) => r.slot));
  if (Number.isInteger(preferred) && !taken.has(preferred)) return preferred;
  let slot = 0;
  while (taken.has(slot)) slot += 1;
  return slot;
}

function pick(row, keys) {
  const out = {};
  for (const k of keys) if (row[k] !== undefined) out[k] = row[k];
  return out;
}

/**
 * Undo one journal item. Returns a line for the coach, and whether it wrote.
 */
async function undoItem(supabase, userId, u) {
  if (u.op === 'delete') {
    const current = await readRow(supabase, userId, u.id);
    if (!current) return { changed: 0, line: null, kept: [] }; // already gone
    const acted = athleteActedOn(current);
    if (acted) return { changed: 0, line: null, kept: [`${current.date} "${current.title}" kept — ${acted}`] };
    const { error } = await supabase.from('calendar_entries').delete().eq('user_id', userId).eq('id', u.id);
    if (error) throw new Error(`Could not remove "${current.title}": ${error.message}`);
    return { changed: 1, line: `removed ${current.date} "${current.title}"`, kept: [] };
  }

  if (u.op === 'delete_many') {
    // A generated block: one read and one delete, not one per session.
    const ids = u.ids || [];
    if (ids.length === 0) return { changed: 0, line: null, kept: [] };
    const { data, error: readErr } = await supabase
      .from('calendar_entries')
      .select('id, date, title, status, pinned')
      .eq('user_id', userId)
      .in('id', ids);
    if (readErr) throw new Error(`Could not read the block's sessions: ${readErr.message}`);
    const kept = [];
    const removable = [];
    for (const row of data || []) {
      const acted = athleteActedOn(row);
      if (acted) kept.push(`${row.date} "${row.title}" kept — ${acted}`);
      else removable.push(row.id);
    }
    if (removable.length > 0) {
      const { error } = await supabase.from('calendar_entries').delete().eq('user_id', userId).in('id', removable);
      if (error) throw new Error(`Could not remove the block's sessions: ${error.message}`);
    }
    const n = removable.length;
    return { changed: n, line: n ? `removed ${n} session${n === 1 ? '' : 's'} you had added` : null, kept };
  }

  if (u.op === 'restore' && u.row?.id) {
    const was = u.row;
    const current = await readRow(supabase, userId, was.id);
    if (current) {
      const acted = athleteActedOn(current, was);
      if (acted) return { changed: 0, line: null, kept: [`${current.date} "${current.title}" kept as is — ${acted}`] };
      const patch = pick(was, RESTORE_FIELDS);
      if (was.date && was.date !== current.date) {
        patch.slot = await freeSlot(supabase, userId, was.date, was.slot, was.id);
      }
      const { error } = await writeWithSportFallback(patch, (payload) =>
        supabase.from('calendar_entries').update(payload).eq('user_id', userId).eq('id', was.id));
      if (error) throw new Error(`Could not restore "${was.title}": ${error.message}`);
      return { changed: 1, line: `restored ${was.date} "${was.title}"`, kept: [] };
    }
    // The row is gone — the change being undone deleted it. Put it back with
    // its own id so its handle, and anything pointing at it, works again.
    const slot = await freeSlot(supabase, userId, was.date, was.slot);
    const row = {
      id: was.id,
      user_id: userId,
      slot,
      ...pick(was, REINSERT_FIELDS),
      status: was.status || 'planned',
      source: was.source || 'coach',
      pinned: was.pinned === true,
    };
    const { error } = await writeWithSportFallback(row, (payload) =>
      supabase.from('calendar_entries').insert(payload));
    if (error) throw new Error(`Could not put back "${was.title}": ${error.message}`);
    return { changed: 1, line: `put back ${was.date} "${was.title}"`, kept: [] };
  }

  return { changed: 0, line: null, kept: [] };
}

/**
 * Undo the given changes (from planRevert: newest first), each item in reverse
 * order, and mark each one reverted. Something the athlete has completed or
 * adjusted since is left as it is and reported, never overwritten.
 *
 * @returns {Promise<{success: boolean, changed: number, restored: string[], kept: string[], reverted: string[], error?: string}>}
 */
export async function executeRevert(userId, chosen = []) {
  const supabase = getSupabaseAdmin();
  const restored = [];
  const kept = [];
  const reverted = [];
  let changed = 0;

  for (const change of chosen) {
    let failed = null;
    for (const u of (change.undo || []).slice().reverse()) {
      try {
        const r = await undoItem(supabase, userId, u);
        changed += r.changed;
        if (r.line) restored.push(r.line);
        kept.push(...(r.kept || []));
      } catch (err) {
        failed = err?.message || String(err);
        console.error(`[coach-change-log] revert ${changeHandle(change.id)} failed:`, failed);
        break;
      }
    }
    if (failed) {
      return {
        success: false, changed, restored, kept, reverted,
        error: `Stopped while undoing ${changeHandle(change.id)}: ${failed}`,
      };
    }
    const { error } = await supabase
      .from(CHANGE_LOG_TABLE)
      .update({ reverted_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('id', change.id);
    if (error) console.error(`[coach-change-log] could not mark ${changeHandle(change.id)} reverted:`, error.message);
    reverted.push(changeHandle(change.id));
  }

  return { success: true, changed, restored, kept, reverted };
}

/**
 * Withdraw a pending proposal. Stored as outcome 'expired' — the one outcome
 * that is not the athlete's decision — so the approval card disappears.
 */
export async function withdrawProposal(userId, proposal) {
  if (!proposal) return { success: false, error: 'Unknown proposal.' };
  if (proposal.outcome !== 'pending') {
    return { success: true, already: proposal.outcome };
  }
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('calendar_change_proposals')
    .update({ outcome: 'expired', outcome_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('id', proposal.id)
    .eq('outcome', 'pending')
    .select('id');
  if (error) return { success: false, error: error.message };
  if (!data || data.length === 0) return { success: true, already: 'decided' };
  return { success: true };
}

/**
 * Handle a calendar_change call made only of `revert` ops.
 *
 * @param {string} userId  Verified from the auth token.
 * @param {Array} ops  [{ op: 'revert', change: 'chg_…' | 'prop_…', reason }]
 * @param {object|null} memory  From fetchChangeMemory — handles resolve only
 *   against THIS athlete's recent changes.
 */
export async function handleRevertOps(userId, ops, memory) {
  if (!memory) {
    return { success: false, applied: 0, error: 'Your earlier changes could not be read this turn, so nothing was reverted. Tell the athlete, and do not rebuild the calendar from memory.' };
  }
  const errors = [];
  const targets = [];
  const proposals = [];
  for (const [i, op] of ops.entries()) {
    const at = `operation ${i + 1}`;
    const handle = String(op.change || op.handle || '').trim();
    if (!op.reason || !String(op.reason).trim()) errors.push(`${at}: every operation needs a one-sentence reason.`);
    if (handle.startsWith('chg_')) {
      const change = memory.byChange.get(handle);
      if (!change) errors.push(`${at}: "${handle}" is not one of your recent changes (YOUR RECENT CALENDAR CHANGES).`);
      else if (change.reverted_at) errors.push(`${at}: ${handle} was already reverted.`);
      else targets.push(change);
    } else if (handle.startsWith('prop_')) {
      const proposal = memory.byProposal.get(handle);
      if (!proposal) errors.push(`${at}: "${handle}" is not one of your recent proposals.`);
      else proposals.push({ handle, proposal });
    } else {
      errors.push(`${at}: revert needs \`change\`: a chg_ handle from YOUR RECENT CALENDAR CHANGES or a prop_ handle from YOUR CALENDAR PROPOSALS.`);
    }
  }
  if (errors.length > 0) {
    return { success: false, applied: 0, errors, error: `Nothing was reverted. Fix these and call the tool again: ${errors.join(' ')}` };
  }

  // Merge the plans of every targeted change, newest first, each change once.
  const seen = new Set();
  const chosen = targets
    .flatMap((t) => planRevert(t, memory.changes))
    .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  const outcome = chosen.length > 0
    ? await executeRevert(userId, chosen)
    : { success: true, changed: 0, restored: [], kept: [], reverted: [] };

  const withdrawn = [];
  const withdrawErrors = [];
  for (const { handle, proposal } of proposals) {
    const w = await withdrawProposal(userId, proposal);
    if (!w.success) withdrawErrors.push(`${handle}: ${w.error}`);
    else if (w.already) withdrawn.push(`${handle} (was already ${w.already})`);
    else withdrawn.push(handle);
  }

  const success = outcome.success && withdrawErrors.length === 0;
  return {
    success,
    outcome: success ? 'reverted' : 'partially_reverted',
    applied: outcome.changed,
    reverted: outcome.reverted,
    restored: outcome.restored,
    kept: outcome.kept.length ? outcome.kept : undefined,
    withdrawn: withdrawn.length ? withdrawn : undefined,
    error: [outcome.error, ...withdrawErrors].filter(Boolean).join(' ') || undefined,
    guidance: success
      ? 'Reverted. Tell the athlete what is back on their calendar, naming the sessions in `restored`'
        + (outcome.kept.length ? ', and which you left alone (`kept`) because they have acted on them since' : '')
        + (withdrawn.length ? '. Say the pending proposal is withdrawn' : '')
        + '. Do not make any other change unless they ask.'
      : 'Only part of the revert went through. Tell the athlete exactly what was restored and what was not, using the error.',
  };
}
