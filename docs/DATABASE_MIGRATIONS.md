# Database Migrations Workflow

All SQL schema changes live in `database/migrations/` using unique 3-digit sequential prefixes (`NNN_short_description.sql`).

## Automated CI Guards

Two Vitest guards run automatically on every PR:

1. **`api/utils/schemaContract.test.js`** — ensures every Supabase table queried in `api/` is created by a migration in `database/migrations/`.
2. **`api/utils/migrationHygiene.test.js`** — blocks any new duplicate numeric prefix, any unnumbered `.sql` file, and any new `SECURITY DEFINER` function missing `SET search_path = public`.

## Applying & Recording a Migration

1. Apply the SQL file in Supabase SQL Editor (or via `psql`).
2. Record it in the `public.schema_migrations` ledger (created by migration `150_schema_migrations_ledger.sql`):
   ```bash
   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/record-migration.mjs --record 150_schema_migrations_ledger.sql
   ```
3. Verify production has every migration-backed table and zero pending files:
   ```bash
   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... npm run audit:schema
   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/record-migration.mjs --status
   ```

## First-Time Ledger Baseline

After applying `150_schema_migrations_ledger.sql` once, run `npm run audit:schema` to confirm all historical tables exist, then baseline the ledger:

```bash
SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/record-migration.mjs --baseline-all
```
