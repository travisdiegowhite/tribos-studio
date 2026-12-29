-- Migration 150: Schema Migrations Ledger
--
-- Additive tracking table so we can record and audit which SQL migrations in
-- database/migrations/ have been applied to production without relying on
-- memory or silent table-missing failures.
--
-- Strictly service-role only (no anon or authenticated PostgREST access).

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY,
  checksum TEXT,
  applied_by TEXT DEFAULT 'manual',
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.schema_migrations IS
  'Ledger of applied database/migrations/*.sql files. Managed via scripts/record-migration.mjs.';

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.schema_migrations FROM anon;
REVOKE ALL ON public.schema_migrations FROM authenticated;
