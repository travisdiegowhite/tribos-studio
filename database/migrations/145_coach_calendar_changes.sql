-- ============================================================================
-- Migration 145: coach_calendar_changes
--
-- The coach's memory of what it has done to the athlete's calendar.
--
-- WHY. Conversation history reaches the coach as text only: the client sends
-- the prose of earlier replies, never the calendar_change calls behind them or
-- their results. So a coach that turned "Core Stability" into "FTP Test" one
-- turn and deleted the FTP Test two turns later had no record that a Core
-- Stability session ever existed. Asked to "go back to what we had", it read
-- the (now empty) day off the calendar and told the athlete that was how it
-- had always been (2026-12-03). The before-state was computed on every write —
-- applyCalendarOps has returned an `undo` list since it was written — and then
-- thrown away.
--
-- One row per calendar_change call that the server APPLIED. Proposals already
-- have their own table (117); a proposal the athlete accepts is applied by the
-- browser and is not logged here.
--
--   items  jsonb array, one per op, for the coach to READ:
--          { "op", "entry_id", "date", "before": {...}|null, "after": {...}|null }
--          generate_block: { "op", "from", "to", "created", "entry_ids": [...] }
--   undo   jsonb array, for the server to EXECUTE on a revert:
--          { "op": "delete", "id" } | { "op": "delete_many", "ids" }
--          | { "op": "restore", "row": {...the entry as it was...} }
--
-- Written and read only by api/ on the service-role client
-- (api/utils/coachChangeLog.js). RLS is on with a read policy for the athlete
-- so the table is not deny-all if the browser ever wants a history view.
-- ============================================================================

CREATE TABLE IF NOT EXISTS coach_calendar_changes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  summary       text,
  items         jsonb NOT NULL DEFAULT '[]'::jsonb,
  undo          jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Set when the coach reverted this change. A reverted change stays listed
  -- (so the coach knows it already undid it) but cannot be reverted twice.
  reverted_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coach_calendar_changes_user_recent
  ON coach_calendar_changes (user_id, created_at DESC);

ALTER TABLE coach_calendar_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Athletes read their own coach calendar changes"
  ON coach_calendar_changes;
CREATE POLICY "Athletes read their own coach calendar changes"
  ON coach_calendar_changes
  FOR SELECT USING (auth.uid() = user_id);

COMMENT ON TABLE coach_calendar_changes IS
  'Every calendar_change the server applied for the coach, with the before-state. Read back into the coach prompt (YOUR RECENT CALENDAR CHANGES) and used by the calendar_change revert op. See api/utils/coachChangeLog.js.';
