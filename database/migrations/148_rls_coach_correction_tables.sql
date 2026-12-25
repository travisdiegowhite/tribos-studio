-- Migration 148: Enable Row Level Security on coach correction tables
--
-- Fixes RLS gap on public.coach_correction_proposals (migration 084) and
-- public.coach_correction_trigger_log (migration 085).
--
-- Access model:
-- - coach_correction_proposals:
--     * authenticated users may SELECT only their own rows (used by
--       src/hooks/useCoachCheckIn.ts)
--     * all writes happen server-side via service_role
--       (api/coach-correction-trigger.js, api/correction-proposal-apply.js)
-- - coach_correction_trigger_log:
--     * internal observability log written only via service_role
--     * deny all direct anon/authenticated access
--
-- Apply manually in Supabase SQL Editor and verify with `npm run audit:schema`.

-- 1. public.coach_correction_proposals
ALTER TABLE public.coach_correction_proposals ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.coach_correction_proposals FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.coach_correction_proposals FROM authenticated;

DROP POLICY IF EXISTS "Users can view own coach correction proposals"
  ON public.coach_correction_proposals;

CREATE POLICY "Users can view own coach correction proposals"
  ON public.coach_correction_proposals
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- 2. public.coach_correction_trigger_log (service_role only)
ALTER TABLE public.coach_correction_trigger_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.coach_correction_trigger_log FROM anon, authenticated;

-- Verification query:
-- SELECT tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN ('coach_correction_proposals', 'coach_correction_trigger_log');
