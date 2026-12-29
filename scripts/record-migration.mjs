#!/usr/bin/env node
/**
 * Schema migrations ledger helper.
 *
 * Compares database/migrations/*.sql against public.schema_migrations (created
 * by migration 150) so you can immediately see which committed migrations have
 * not yet been applied in Supabase, and record applied migrations with SHA-256
 * checksums.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/record-migration.mjs --status
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/record-migration.mjs --record 149_user_entitlements.sql
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/record-migration.mjs --baseline-all
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'database', 'migrations');

const args = process.argv.slice(2);
const modeStatus = args.includes('--status') || args.length === 0;
const modeBaseline = args.includes('--baseline-all');
const recordIdx = args.indexOf('--record');
const recordTarget = recordIdx >= 0 ? args[recordIdx + 1] : null;

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY;
if (!url || !key) {
  console.error('record-migration: SUPABASE_URL and SUPABASE_SERVICE_KEY are required.');
  process.exit(2);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

const diskFiles = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

async function main() {
  if (recordTarget) {
    if (!diskFiles.includes(recordTarget)) {
      console.error(`Migration file not found in database/migrations/: ${recordTarget}`);
      process.exit(1);
    }
    const checksum = sha256File(path.join(MIGRATIONS_DIR, recordTarget));
    const { error } = await supabase
      .from('schema_migrations')
      .upsert({ filename: recordTarget, checksum, applied_by: 'cli' }, { onConflict: 'filename' });
    if (error) throw error;
    console.log(`Recorded ${recordTarget} (${checksum.slice(0, 12)})`);
    return;
  }

  if (modeBaseline) {
    const rows = diskFiles.map((filename) => ({
      filename,
      checksum: sha256File(path.join(MIGRATIONS_DIR, filename)),
      applied_by: 'baseline',
    }));
    const { error } = await supabase
      .from('schema_migrations')
      .upsert(rows, { onConflict: 'filename', ignoreDuplicates: true });
    if (error) throw error;
    console.log(`Baselined ${rows.length} migrations into public.schema_migrations.`);
    return;
  }

  if (modeStatus) {
    const { data, error } = await supabase
      .from('schema_migrations')
      .select('filename, checksum, applied_at');
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        console.error('public.schema_migrations does not exist yet — apply 150_schema_migrations_ledger.sql first.');
        process.exit(1);
      }
      throw error;
    }

    const appliedMap = new Map((data || []).map((r) => [r.filename, r]));
    const pending = diskFiles.filter((f) => !appliedMap.has(f));
    const drifted = diskFiles.filter((f) => {
      const row = appliedMap.get(f);
      if (!row?.checksum) return false;
      return row.checksum !== sha256File(path.join(MIGRATIONS_DIR, f));
    });

    console.log(`Disk migrations: ${diskFiles.length} | Recorded: ${appliedMap.size} | Pending: ${pending.length}`);
    if (pending.length > 0) {
      console.log('\nPending migrations:');
      for (const f of pending) console.log(`  - ${f}`);
    }
    if (drifted.length > 0) {
      console.log('\nChecksum drift (edited after applying):');
      for (const f of drifted) console.log(`  ! ${f}`);
    }
    if (pending.length > 0) process.exit(1);
  }
}

main().catch((err) => {
  console.error('record-migration failed:', err.message || err);
  process.exit(1);
});
