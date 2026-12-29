import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.join(process.cwd(), 'database', 'migrations');

// Frozen historical duplicates that shipped before this CI guard existed.
// Never add new entries here — always use the next unique 3-digit prefix.
const LEGACY_DUPLICATE_PREFIXES = new Set([
  '002', '008', '011', '023', '083', '090', '091', '092', '145',
]);

const LEGACY_UNNUMBERED_FILES = new Set([
  '027b_fix_cafe_rls.sql',
  'add_unique_scheduled_date_constraint.sql',
]);

describe('database/migrations hygiene', () => {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  it('prevents any new duplicate numeric migration prefixes', () => {
    const byPrefix = new Map();
    for (const file of files) {
      const match = file.match(/^(\d+)_/);
      if (!match) continue;
      const prefix = match[1];
      const list = byPrefix.get(prefix) || [];
      list.push(file);
      byPrefix.set(prefix, list);
    }

    const newDuplicates = [...byPrefix.entries()].filter(
      ([prefix, list]) => list.length > 1 && !LEGACY_DUPLICATE_PREFIXES.has(prefix)
    );

    expect(
      newDuplicates,
      `Duplicate migration prefixes detected: ${JSON.stringify(newDuplicates)}`
    ).toEqual([]);
  });

  it('prevents any new unnumbered SQL migration files', () => {
    const unnumbered = files.filter(
      (f) => !/^\d{3}_.+\.sql$/.test(f) && !LEGACY_UNNUMBERED_FILES.has(f)
    );
    expect(
      unnumbered,
      `Migration files must use NNN_description.sql naming: ${unnumbered.join(', ')}`
    ).toEqual([]);
  });

  it('requires SET search_path = public on SECURITY DEFINER functions in migrations >= 148', () => {
    const violations = [];
    for (const file of files) {
      const match = file.match(/^(\d+)_/);
      if (!match || Number(match[1]) < 148) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      if (/SECURITY\s+DEFINER/i.test(sql) && !/SET\s+search_path\s*=\s*public/i.test(sql)) {
        violations.push(file);
      }
    }
    expect(
      violations,
      `SECURITY DEFINER migrations missing SET search_path = public: ${violations.join(', ')}`
    ).toEqual([]);
  });
});
