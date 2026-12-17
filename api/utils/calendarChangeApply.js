/**
 * Server-side executor for `calendar_change`.
 *
 * The write half of the coach's calendar access. `calendarChangeTool.js`
 * decides WHETHER a validated operation list runs; this runs it.
 *
 * Deliberately a separate module from `src/lib/calendar/calendarMutations.ts`
 * rather than an import of it. That file binds the BROWSER Supabase singleton,
 * which carries the athlete's session and is subject to RLS; this one runs on
 * the service-role client, where RLS does not apply and `user_id` scoping is
 * therefore load-bearing rather than belt-and-braces. Every statement below
 * filters on `user_id`, and every id the model supplied has already been
 * resolved through a handle map built from that same athlete's rows.
 *
 * Uses the shared admin singleton per CLAUDE.md — there is no `createClient`
 * in this file, and there must not be.
 */

import { randomUUID } from 'node:crypto';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { WEEKDAYS } from './calendarChangeTool.js';
import { normalizeIntervals, buildPrescription, withPrescription } from './prescription.js';
import { entrySport, isStrengthSession } from './entrySport.js';
import { buildDayIndex, placeSession, OCCUPANCY_COLUMNS } from './calendarOccupancy.js';
import { selectWithSportFallback, writeWithSportFallback } from './calendarSportColumn.js';
import { plannedLoadFor } from './plannedLoad.js';
import { isDateBlocked } from './availability.js';

/** Fields an op may write onto an entry. Anything else the model sends is dropped. */
const WRITABLE = [
  'type', 'title', 'workout_id', 'workout_type',
  'target_load', 'target_duration_min', 'target_distance_km', 'notes',
  'sport',
];

/**
 * The stored prescription for an op's `intervals`, or undefined when the op
 * carries none (leave the row's details alone) — an explicit empty array
 * means "remove the structure" and yields null.
 */
function prescriptionFrom(op, sport = null, source = 'coach') {
  if (op.intervals === undefined) return undefined;
  const { intervals } = normalizeIntervals(op.intervals, 'intervals', sport);
  return intervals ? buildPrescription(intervals, source) : null;
}

/**
 * The sport a new entry gets: what the coach said, else 'other' for strength
 * or mobility work, else the athlete's primary sport for a workout, else what
 * the row itself implies (entrySport.js). Rest days and notes have none.
 */
function sportFor(draft, defaultSport = null) {
  const type = draft.type || 'workout';
  if (type === 'rest' || type === 'note') return null;
  // Gym and mobility work is 'other' whatever sport the coach named: a "Hip
  // Mobility" session stored as cycling was auto-linked to the day's ride
  // (2026-11-20) and took the ride's load off the real session.
  if (type === 'workout' && isStrengthSession(draft)) return 'other';
  if (draft.sport) return draft.sport;
  if (type === 'workout' && defaultSport) return defaultSport;
  return entrySport({ ...draft, type });
}

/**
 * A race's priority, merged into `details` beside whatever is already there
 * (course, distance, the race_goals mirror). Undefined when the op sets none.
 */
function withPriority(details, priority) {
  if (priority == null) return details;
  const base = details && typeof details === 'object' && !Array.isArray(details) ? { ...details } : {};
  base.priority = priority;
  return base;
}

/**
 * A double day's order-and-gap cue, merged into `details.timing` beside
 * whatever is already there. Undefined when the op sets none; an empty string
 * removes it.
 */
function withTiming(details, timing) {
  if (timing == null) return details;
  const base = details && typeof details === 'object' && !Array.isArray(details) ? { ...details } : {};
  const cue = String(timing).trim();
  if (cue) base.timing = cue;
  else delete base.timing;
  return Object.keys(base).length > 0 ? base : null;
}

/**
 * Pull the writable subset out of a raw op. `intervals` becomes
 * `details.prescription` and `priority` becomes `details.priority`, both
 * merged over the entry's existing details so a race's own detail JSON
 * survives a coach edit.
 */
function draftFrom(op, existingDetails = null, sport = null) {
  const draft = {};
  for (const key of WRITABLE) {
    if (op[key] !== undefined) draft[key] = op[key];
  }
  let details = existingDetails;
  let touched = false;
  const prescription = prescriptionFrom(op, op.sport ?? sport);
  if (prescription !== undefined) { details = withPrescription(details, prescription); touched = true; }
  if (op.priority != null) { details = withPriority(details, op.priority); touched = true; }
  if (op.timing != null) { details = withTiming(details, op.timing); touched = true; }
  if (touched) draft.details = details;
  return draft;
}

/**
 * A retyped session must not keep the old session's structure.
 *
 * When the coach changes what a session IS (its type or its library workout)
 * without sending new `intervals`, the stored prescription still describes
 * the old session: a threshold day turned into endurance kept drawing its
 * threshold sets under the new name. Drop it; and when the new type is one the
 * designer builds (a hard ride), design it afresh.
 */
function reshapeOnRetype(patch, entry, op, design) {
  if (op.intervals !== undefined) return patch;
  const retyped =
    (patch.workout_type !== undefined && patch.workout_type !== entry.workout_type) ||
    (patch.workout_id !== undefined && patch.workout_id !== entry.workout_id);
  const baseDetails = patch.details !== undefined ? patch.details : entry.details ?? null;
  if (!retyped || !baseDetails?.prescription) return patch;
  patch.details = withPrescription(baseDetails, null);
  const merged = { ...entry, ...patch };
  const designed = applyDesign(merged, design);
  if (designed.details?.prescription) {
    patch.details = designed.details;
    if (designed.target_duration_min !== merged.target_duration_min) patch.target_duration_min = designed.target_duration_min;
  }
  return patch;
}

/**
 * Recompute an update's planned load from the row it will produce. A bare
 * `target_load` from the coach is not stored; changing the length, the type
 * or the structure re-derives it. A designer prediction stops describing the
 * row once its length changes, so the structure is re-scored then.
 */
function withPlannedLoad(patch, entry) {
  const relevant = ['target_load', 'target_duration_min', 'workout_type', 'workout_id', 'details', 'type'];
  if (!relevant.some((k) => patch[k] !== undefined)) return patch;
  const merged = { ...entry, ...patch };
  const durationChanged =
    patch.target_duration_min !== undefined && patch.target_duration_min !== entry.target_duration_min;
  const load = plannedLoadFor(merged, { trustPrediction: !durationChanged });
  if (load == null && (merged.type || 'workout') === 'race') {
    // A race keeps whatever load it was given; nothing to derive it from.
    return patch;
  }
  patch.target_load = load;
  return patch;
}

/**
 * Lowest free slot on a day, honouring `UNIQUE (user_id, date, slot)`.
 *
 * `skipEntryId` exists for `move`: an entry moving to a date it already
 * occupies must not treat its own row as an obstacle and step to slot 1.
 */
async function nextFreeSlot(supabase, userId, dateKey, skipEntryId = null) {
  const { data, error } = await supabase
    .from('calendar_entries')
    .select('id, slot')
    .eq('user_id', userId)
    .eq('date', dateKey);

  if (error) throw new Error(`Could not read slots for ${dateKey}: ${error.message}`);

  const taken = new Set(
    (data || []).filter((r) => r.id !== skipEntryId).map((r) => r.slot)
  );
  let slot = 0;
  while (taken.has(slot)) slot += 1;
  return slot;
}

/**
 * The fields worth capturing before a change, for the undo token and for the
 * "before" side of a proposal's diff card.
 */
/**
 * The provenance an entry carries after a move: its FIRST original date and
 * who moved it. A move back onto the original date drops both — the session is
 * where it started. Mirrors `movedProvenance` in src/lib/calendar/calendarMutations.ts.
 */
export function movedProvenance(provenance, fromDate, toDate, movedBy) {
  const prev = provenance && typeof provenance === 'object' ? provenance : {};
  const original = typeof prev.original_date === 'string' && prev.original_date ? prev.original_date : fromDate;
  const next = { ...prev, moved_by: movedBy };
  if (original === toDate) {
    delete next.original_date;
    delete next.moved_by;
  } else {
    next.original_date = original;
  }
  return next;
}

export function snapshot(entry) {
  if (!entry) return null;
  const keep = [
    'id', 'date', 'slot', 'type', 'title', 'workout_id', 'workout_type',
    'target_load', 'target_duration_min', 'target_distance_km',
    'status', 'skipped_reason', 'notes', 'coach_rationale', 'pinned', 'details', 'sport',
  ];
  return Object.fromEntries(keep.map((k) => [k, entry[k] ?? null]));
}

/**
 * Expand a weekly pattern across a date range into concrete entries.
 *
 * THE REASON THIS EXISTS. The coach's reply is capped at 4096 tokens (often
 * 1024). A cyclocross season is ~14 weeks at ~5 sessions a week — around 70
 * operations at ~80 tokens each, so roughly 5,600 tokens of tool input. It
 * does not fit. On 2026-08-25 the athlete asked for "my cyclocross season,
 * planned out with training"; the coach emitted the nine races, ran out of
 * room, and delivered no training at all. Nothing errored. It just quietly
 * did half the job.
 *
 * One compact pattern plus a range is ~200 tokens for the same season. That is
 * the whole point: the SERVER does the expansion, so the size of a training
 * block is bounded by the calendar rather than by the model's output budget.
 *
 * NON-DESTRUCTIVE BY CONSTRUCTION. A session is skipped on a race day, a rest
 * day, or a day that already holds a session of the SAME sport — never stacked
 * on and never overwritten. A run may join a day that holds a ride
 * (multisport phase 3, calendarOccupancy.js) and takes the next free slot.
 * Training therefore fills in around a race season rather than burying it, and
 * re-running a generator is safe. Skips are reported so the coach can say what
 * it did.
 *
 * @param {Map|Set} occupied  buildDayIndex() of the range's existing rows. A
 *   plain Set of dates is accepted for older callers and blocks those days
 *   outright.
 * @param {string|null} defaultSport  Sport for a session that names none.
 * @returns {{entries: Array, skipped: Array}}  Entries carry `slot` and `sport`.
 */
export function expandBlock(op, occupied = new Map(), design = null, defaultSport = null, availability = null) {
  const index = occupied instanceof Map ? occupied : blockedDates(occupied);
  const entries = [];
  const skipped = [];

  const start = Date.parse(`${op.from}T00:00:00Z`);
  const end = Date.parse(`${op.to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return { entries, skipped };

  const byDay = new Map();
  for (const d of op.weekly_pattern || []) {
    if (!byDay.has(d.day)) byDay.set(d.day, []);
    byDay.get(d.day).push(d);
  }

  const progression = Number(op.load_progression) || 0;

  // Step day by day in UTC so DST can neither add nor drop one.
  for (let t = start, dayIndex = 0; t <= end; t += 86400000, dayIndex += 1) {
    const date = new Date(t);
    const dateKey = date.toISOString().slice(0, 10);
    // getUTCDay: 0=Sun. WEEKDAYS is mon-first.
    const dow = WEEKDAYS[(date.getUTCDay() + 6) % 7];
    const sessions = byDay.get(dow);
    if (!sessions) continue;

    if (availability && isDateBlocked(dateKey, availability)) {
      skipped.push({ date: dateKey, reason: 'day is blocked' });
      continue;
    }

    const weekIndex = Math.floor(dayIndex / 7);
    for (const session of sessions) {
      const sport = sportFor({ ...session, sport: session.sport ?? op.sport, type: 'workout' }, defaultSport);
      const placed = placeSession(index, dateKey, {
        type: 'workout',
        sport,
        workout_id: session.workout_id ?? null,
        workout_type: session.workout_type ?? null,
      });
      if ('skip' in placed) {
        skipped.push({ date: dateKey, reason: placed.skip });
        continue;
      }
      // `target_load` from the coach is the DOSE it wants — the designer sizes
      // intervals to it — never the stored planned load, which is computed
      // from the session's structure once it has one (plannedLoad.js).
      // Progression grows that dose for a designed session and the duration
      // for a steady one, since more time is how a steady session gets bigger.
      const growth = 1 + progression * weekIndex;
      const base = Number(session.target_load);
      const dose = Number.isFinite(base) && base > 0 ? Math.round(base * growth) : null;
      const entry = {
        date: dateKey,
        slot: placed.slot,
        sport,
        title: String(session.title).trim(),
        type: 'workout',
        workout_id: session.workout_id ?? null,
        workout_type: session.workout_type ?? null,
        target_load: dose,
        target_duration_min: session.target_duration_min ?? null,
        target_distance_km: session.target_distance_km ?? null,
        notes: session.notes ?? null,
        details: withTiming(
          withPrescription(null, prescriptionFrom(session, sport) ?? null),
          session.timing ?? op.timing,
        ),
      };
      const designed = applyDesign(entry, design, { weekIndex });
      if (!designed.details?.prescription && growth !== 1 && Number(designed.target_duration_min) > 0) {
        designed.target_duration_min = Math.max(5, Math.round((designed.target_duration_min * growth) / 5) * 5);
      }
      designed.target_load = plannedLoadFor(designed);
      entries.push(designed);
    }
  }

  return { entries, skipped };
}

/** A day index in which every given date is blocked outright. */
function blockedDates(dates) {
  const index = new Map();
  for (const date of dates ?? []) {
    index.set(date, { slots: new Set([0]), blocked: 'day already has an entry', sports: new Set(), count: 1 });
  }
  return index;
}

/**
 * Let the session designer fill a draft that carries no structure of its own.
 * The designer is injected (see designForCalendar.js) so this module stays a
 * pure writer; a draft the coach gave `intervals` to is left exactly as is.
 */
function applyDesign(entry, design, meta = {}) {
  if (typeof design !== 'function' || entry.details?.prescription) return entry;
  // The designer prescribes %FTP structure: rides only. A run keeps the
  // coach's own description (or its pace intervals) untouched.
  if (entry.sport && entry.sport !== 'cycling') return entry;
  let result;
  try {
    result = design(entry, meta);
  } catch (err) {
    console.error('session design failed (entry written undesigned):', err?.message || err);
    return entry;
  }
  if (!result) return entry;
  const out = { ...entry, ...(result.patch || {}) };
  if (result.prescription) out.details = withPrescription(entry.details, result.prescription);
  if (result.summary) out.__design = result.summary;
  return out;
}

/** What this athlete already has on each day of [from, to], for placement. */
async function dayIndexIn(supabase, userId, fromKey, toKey) {
  const { data, error } = await selectWithSportFallback(OCCUPANCY_COLUMNS, (columns) =>
    supabase
      .from('calendar_entries')
      .select(columns)
      .eq('user_id', userId)
      .gte('date', fromKey)
      .lte('date', toKey),
  );
  if (error) throw new Error(`Could not read the block's range: ${error.message}`);
  return buildDayIndex(data || []);
}

/**
 * Execute one validated, adjudicated operation list.
 *
 * Ops run in order and independently: one failure does NOT roll back the ones
 * before it. That is a deliberate choice for a list that has already been
 * validated whole — a create that collides on a slot should not un-create the
 * nine races that landed before it. The result reports every op's fate, and
 * `undo` carries enough to reverse the ones that succeeded.
 *
 * @param {string} userId  Verified athlete id — NEVER taken from model output.
 * @param {Array}  resolved  From validateOps: ops with `.entry` attached.
 * @param {object} [opts]
 * @param {string} [opts.source='coach']  Provenance stamp on created rows.
 * @param {boolean} [opts.pin=false]  Whether this run represents a HUMAN
 *   decision about the entries it changes, and should therefore pin them.
 *   False for a coach change the server applied on its own authority; true
 *   only when the athlete approved a proposal.
 * @param {Function} [opts.design]  Session designer for creates that carry no
 *   structure (designForCalendar.js makeCalendarDesigner). Optional; without
 *   it entries are written as the coach described them.
 * @param {string|null} [opts.defaultSport]  The athlete's primary sport, for a
 *   workout op that names none (multisport phase 3).
 * @returns {Promise<{success: boolean, applied: number, failed: number,
 *                    results: Array, undo: Array, error?: string}>}
 */
export async function applyCalendarOps(userId, resolved, opts = {}) {
  if (!userId) return { success: false, applied: 0, failed: 0, results: [], undo: [], error: 'Missing user' };

  const supabase = getSupabaseAdmin();
  const source = opts.source || 'coach';
  const pin = opts.pin === true;
  const design = typeof opts.design === 'function' ? opts.design : null;
  const defaultSport = opts.defaultSport ?? null;
  const availability = opts.availability ?? null;
  const results = [];
  const undo = [];

  for (const [opIndex, op] of resolved.entries()) {
    try {
      if (op.op === 'generate_block') {
        const occupied = await dayIndexIn(supabase, userId, op.from, op.to);
        const { entries, skipped } = expandBlock(op, occupied, design, defaultSport, availability);

        if (entries.length === 0) {
          results.push({
            op: 'generate_block', handle: null, ok: true, created: 0, skipped: skipped.length,
            note: 'Every day in that range was a race or rest day, or already had a session of that sport; nothing was added.',
          });
          continue;
        }

        // Batch insert: one round trip for a season, not seventy. Each entry
        // carries the slot the expander placed it in — 0 on an empty day, the
        // next free one beside another sport's session.
        const designs = entries.filter((e) => e.__design);
        const rows = entries.map(({ __design, ...e }) => ({
          id: randomUUID(),
          user_id: userId,
          status: 'planned',
          source,
          coach_rationale: op.reason ?? null,
          pinned: false,
          ...e,
        }));
        const { error } = await writeWithSportFallback(rows, (payload) =>
          supabase.from('calendar_entries').insert(payload),
        );
        if (error) throw error;

        results.push({
          op: 'generate_block', handle: null, ok: true,
          created: rows.length, skipped: skipped.length,
          from: op.from, to: op.to,
          skipped_dates: skipped.slice(0, 10).map((s2) => s2.date),
          designed: designs.length,
          // The first few, so the coach can describe the block's sessions truthfully.
          designs: designs.slice(0, 4).map((e) => `${e.date} ${e.title}: ${e.__design}`),
        });
        undo.push({ opIndex, op: 'delete_many', ids: rows.map((r) => r.id) });
        continue;
      }

      if (op.op === 'create') {
        // DEDUPE. Slot allocation makes a second entry on a day legitimate —
        // that is how doubles and bricks work — but it also means a repeated
        // create silently stacks. On 2026-08-27 the athlete asked for their
        // cyclocross season three times, the coach truncated and retried each
        // time, and they ended up with three copies of all nine races at slots
        // 0, 1 and 2. The calendar should be idempotent for the same thing on
        // the same day: same date, same type, same title — and same sport —
        // is the SAME entry. (A "Long session" ride and a "Long session" run
        // on one day are two.)
        const createSport = sportFor(op, defaultSport);
        const { data: dupes, error: dupeError } = await selectWithSportFallback(
          'id, title, type, workout_id, workout_type, sport',
          (columns) =>
            supabase
              .from('calendar_entries')
              .select(columns)
              .eq('user_id', userId)
              .eq('date', op.date)
              .eq('type', op.type || 'workout'),
        );
        if (dupeError) throw dupeError;

        const wanted = String(op.title).trim().toLowerCase();
        const existing = (dupes || []).find(
          (d) =>
            String(d.title || '').trim().toLowerCase() === wanted &&
            entrySport(d) === (createSport ?? entrySport(d)),
        );
        if (existing) {
          results.push({
            op: 'create', handle: null, id: existing.id, date: op.date, ok: true,
            deduped: true,
            note: `"${op.title}" was already on ${op.date}; kept the existing entry.`,
          });
          continue;
        }

        const slot = await nextFreeSlot(supabase, userId, op.date);
        const id = randomUUID();
        const draft = applyDesign({
          date: op.date,
          type: op.type || 'workout',
          title: String(op.title).trim(),
          workout_id: op.workout_id ?? null,
          workout_type: op.workout_type ?? null,
          target_load: op.target_load ?? null,
          target_duration_min: op.target_duration_min ?? null,
          target_distance_km: op.target_distance_km ?? null,
          notes: op.notes ?? null,
          sport: createSport,
          details: withTiming(
            withPriority(withPrescription(null, prescriptionFrom(op, createSport) ?? null), op.priority),
            op.timing,
          ),
        }, design);
        // Stored planned load comes from the structure, not the coach's number.
        draft.target_load = plannedLoadFor(draft);
        const { __design, ...fields } = draft;
        const { error } = await writeWithSportFallback(
          {
            id,
            user_id: userId,
            slot,
            ...fields,
            coach_rationale: op.reason ?? null,
            status: 'planned',
            source,
            // A coach entry the athlete has not touched is NOT pinned: a
            // generator may still reshape it. Pinning happens when a human
            // decision is expressed — the athlete editing it, or approving a
            // proposal that changes it.
            pinned: false,
          },
          (payload) => supabase.from('calendar_entries').insert(payload),
        );
        if (error) throw error;
        results.push({ op: 'create', handle: null, id, date: op.date, ok: true, ...(__design ? { design: __design } : {}) });
        undo.push({ opIndex, op: 'delete', id });
        continue;
      }

      const entry = op.entry;
      const before = snapshot(entry);
      // The undo row is fuller than the diff snapshot: a revert that has to
      // RE-INSERT a deleted entry (coachChangeLog.js) needs its provenance and
      // its activity link back too, not just what the athlete sees.
      const undoRow = {
        ...before,
        plan_id: entry.plan_id ?? null,
        source: entry.source ?? null,
        completed_at: entry.completed_at ?? null,
        activity_id: entry.activity_id ?? null,
        // Only when it was read: an entry loaded without the column must not
        // have a revert blank its provenance.
        ...(entry.provenance !== undefined ? { provenance: entry.provenance } : {}),
      };

      if (op.op === 'delete') {
        const { error } = await supabase
          .from('calendar_entries')
          .delete()
          .eq('user_id', userId)
          .eq('id', entry.id);
        if (error) throw error;
        results.push({ op: 'delete', handle: op.handle, id: entry.id, ok: true });
        undo.push({ opIndex, op: 'restore', row: undoRow });
        continue;
      }

      let patch;
      if (op.op === 'move') {
        const slot = await nextFreeSlot(supabase, userId, op.date, entry.id);
        patch = { date: op.date, slot };
        // Record where it began and that the coach moved it, so the calendar
        // shows "moved here" with the coach's reason (coach_rationale, below).
        if (op.date !== entry.date) {
          patch.provenance = movedProvenance(entry.provenance, entry.date, op.date, 'coach');
        }
      } else if (op.op === 'set_status') {
        patch = {
          status: op.status,
          completed_at: op.status === 'done' ? new Date().toISOString() : null,
          // The coach's reason is the skip reason the athlete and the next
          // conversation will see; any other status clears it.
          skipped_reason: op.status === 'skipped' ? (op.reason ?? null) : null,
        };
      } else {
        patch = draftFrom(op, entry.details ?? null, entrySport(entry));
        if (patch.workout_type !== undefined || patch.workout_id !== undefined) {
          // A strength session is 'other' whatever the coach called it.
          const next = { ...entry, ...patch };
          if ((next.type || 'workout') === 'workout' && isStrengthSession(next)) patch.sport = 'other';
        }
        reshapeOnRetype(patch, entry, op, design);
        withPlannedLoad(patch, entry);
      }

      // PINNING IS A HUMAN ACT. This used to set pinned:true on every write,
      // which made the coach pin whatever it touched — so its own next edit to
      // the same entry hit adjudicateOps' `pinned` branch and was queued for
      // approval. One unremarkable coach change was enough to make every
      // subsequent one need a tap. That is how the weekend swap ended up in a
      // proposal queue.
      //
      // `pinned` means the ATHLETE decided about this entry: they edited it on
      // /train, or they approved a proposal that changed it. A change the
      // server applied on the coach's own authority is neither, so it leaves
      // the flag exactly as it found it — including leaving an athlete's
      // existing pin intact, since an unpin is a decision too.
      const { error } = await writeWithSportFallback(
        {
          ...patch,
          coach_rationale: op.reason ?? entry.coach_rationale ?? null,
          ...(pin ? { pinned: true } : {}),
        },
        (payload) =>
          supabase
            .from('calendar_entries')
            .update(payload)
            .eq('user_id', userId)
            .eq('id', entry.id),
      );
      if (error) throw error;

      // A race that came from race_goals shares its id (migration 115), and
      // the Race tab reads priority there — keep the two in step. A coach-made
      // race has no twin and this matches nothing. Non-fatal.
      if (op.op === 'update' && op.priority != null) {
        const { error: goalErr } = await supabase
          .from('race_goals')
          .update({ priority: op.priority })
          .eq('user_id', userId)
          .eq('id', entry.id);
        if (goalErr) console.warn('calendar_change: race_goals priority mirror failed:', goalErr.message);
      }

      results.push({ op: op.op, handle: op.handle, id: entry.id, ok: true });
      undo.push({ opIndex, op: 'restore', row: undoRow });
    } catch (err) {
      const message = err?.message || String(err);
      console.error(`calendar_change ${op.op} failed:`, message);
      results.push({ op: op.op, handle: op.handle ?? null, ok: false, error: message });
    }
  }

  const applied = results.filter((r) => r.ok).length;
  const failed = results.length - applied;
  return { success: failed === 0, applied, failed, results, undo };
}

/**
 * Persist an operation list the server declined to apply.
 *
 * Targets are stored as CONCRETE entry ids resolved right now, not as
 * selectors. `check-in-apply.js:297` resolves `'next_quality'` at apply time,
 * so with any approval delay the athlete accepts one session and a different
 * one changes; pinning the ids here is the fix.
 *
 * @returns {Promise<{success: boolean, proposalId?: string, error?: string}>}
 */
export async function persistProposal(userId, resolved, verdict, summary, conversationId = null) {
  const supabase = getSupabaseAdmin();

  const ops = resolved.map((op) => ({
    op: op.op,
    entry_id: op.entry?.id ?? null,
    handle: op.handle ?? null,
    before: snapshot(op.entry),
    after: op.op === 'move'
      ? { date: op.date }
      : op.op === 'set_status'
        ? { status: op.status }
        : op.op === 'delete'
          ? null
          : withPlannedLoad(
            draftFrom(op, op.entry?.details ?? null, op.entry ? entrySport(op.entry) : null),
            op.entry ?? {},
          ),
    reason: op.reason ?? null,
  }));

  const { data, error } = await supabase
    .from('calendar_change_proposals')
    .insert({
      user_id: userId,
      reason_code: verdict.reasonCode,
      summary: summary || null,
      ops,
      conversation_id: conversationId,
    })
    .select('id')
    .single();

  if (error) {
    console.error('persistProposal failed:', error.message);
    return { success: false, error: error.message };
  }
  return { success: true, proposalId: data.id };
}
