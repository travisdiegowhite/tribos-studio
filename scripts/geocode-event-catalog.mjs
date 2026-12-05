#!/usr/bin/env node
/**
 * Geocode event_catalog rows to town centroids from the US Census Gazetteer
 * (public domain; places, then county subdivisions for New England towns).
 * Offline after one download, deterministic, no API key and no rate limit.
 * The matcher is api/utils/eventGeocode.js.
 *
 * Which rows:
 *   --from-seeds     the seed JSON files in database/seeds (no database needed)
 *   (default)        rows with lat IS NULL, read with SUPABASE_URL + SUPABASE_SERVICE_KEY
 *
 * What it does with them:
 *   (default)        prints matches and the unmatched list; writes nothing
 *   --sql <file>     writes UPDATE statements (only fill NULL rows) to a migration file
 *   --write          updates lat/lng through the service key
 *
 * Unmatched rows stay NULL and are printed for a hand fix. The race list and
 * race page still draw a state-only map for them.
 *
 * The Gazetteer zips (~3 MB) are cached in $TMPDIR/tribos-gazetteer.
 * Needs the `unzip` command.
 *
 *   node scripts/geocode-event-catalog.mjs --from-seeds --sql database/migrations/146_event_catalog_geocode.sql
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/geocode-event-catalog.mjs --write
 *
 * New events: the weekly refresh never changes city or state, so new
 * coordinates are only needed when a new seed adds rows. Run this after
 * applying the seed (it only touches rows whose lat is NULL).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, geocodeEvent, geocodeSql, parseGazetteer } from '../api/utils/eventGeocode.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const YEAR = '2024';
const FILES = {
  place: `${YEAR}_Gaz_place_national`,
  cousub: `${YEAR}_Gaz_cousubs_national`,
};

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

function loadGazetteer(kind) {
  const dir = join(tmpdir(), 'tribos-gazetteer');
  mkdirSync(dir, { recursive: true });
  const base = FILES[kind];
  const zip = join(dir, `${base}.zip`);
  if (!existsSync(zip)) {
    const url = `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/${YEAR}_Gazetteer/${base}.zip`;
    console.error(`Downloading ${url}`);
    execFileSync('curl', ['-sSfL', '-o', zip, url], { stdio: 'inherit' });
  }
  const text = execFileSync('unzip', ['-p', zip], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
  return parseGazetteer(text, kind);
}

async function loadEvents() {
  if (flag('--from-seeds')) {
    const seeds = ['gravel_events_2027.json', 'run_events_2027.json'];
    return seeds.flatMap((f) => {
      const data = JSON.parse(readFileSync(join(ROOT, 'database/seeds', f), 'utf8'));
      const list = Array.isArray(data) ? data : data.events;
      return list.map((e) => ({ id: e.id, name: e.name, city: e.city, state: e.state }));
    });
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    console.error('geocode-event-catalog: SUPABASE_URL and SUPABASE_SERVICE_KEY are required (or pass --from-seeds).');
    process.exit(1);
  }
  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await supabase
    .from('event_catalog')
    .select('id, name, city, state')
    .is('lat', null)
    .order('id');
  if (error) throw new Error(`event_catalog read failed: ${error.message}`);
  return { rows: data ?? [], supabase };
}

async function main() {
  const loaded = await loadEvents();
  const events = Array.isArray(loaded) ? loaded : loaded.rows;
  const supabase = Array.isArray(loaded) ? null : loaded.supabase;

  const idx = buildIndex(loadGazetteer('place'), loadGazetteer('cousub'));
  const matched = [];
  const unmatched = [];
  for (const e of events) {
    const hit = geocodeEvent(e, idx);
    if (hit) matched.push({ id: e.id, ...hit, city: e.city, state: e.state });
    else unmatched.push(e);
  }

  const viaCousub = matched.filter((m) => m.via === 'cousub').length;
  const ambiguous = matched.filter((m) => m.ambiguous);
  const fallback = matched.filter((m) => m.matched !== String(m.city).trim());
  console.log(`${events.length} events: ${matched.length} matched (${viaCousub} via county subdivisions), ${unmatched.length} unmatched.`);
  if (fallback.length) {
    console.log(`\nMatched on a cleaned-up or alternate name (${fallback.length}):`);
    for (const m of fallback) console.log(`  ${m.id}: "${m.city}, ${m.state}" → ${m.matched}`);
  }
  if (ambiguous.length) {
    console.log(`\nSame name twice in the state; the incorporated or larger one was used (${ambiguous.length}):`);
    for (const m of ambiguous) console.log(`  ${m.id}: ${m.matched}, ${m.state}`);
  }
  if (unmatched.length) {
    console.log(`\nUnmatched, left NULL — fix by hand (${unmatched.length}):`);
    for (const e of unmatched) console.log(`  ${e.id}: "${e.city ?? ''}", ${e.state}`);
  }

  const sqlPath = option('--sql');
  if (sqlPath) {
    const header = [
      '-- Event catalog coordinates: town centroids from the US Census Gazetteer',
      `-- (${YEAR} places + county subdivisions). Generated by`,
      '-- scripts/geocode-event-catalog.mjs; do not edit by hand, regenerate.',
      '--',
      `-- ${matched.length} of ${events.length} events. Unmatched rows stay NULL and get a`,
      '-- state-only map. Only NULL rows are filled, so a later hand fix is kept.',
      '--',
      '-- APPLY BY HAND.',
      '',
    ].join('\n');
    const unmatchedNote = unmatched.length
      ? `\n\n-- Unmatched (fix by hand):\n${unmatched.map((e) => `--   ${e.id}: "${e.city ?? ''}", ${e.state}`).join('\n')}\n`
      : '\n';
    writeFileSync(join(ROOT, sqlPath), `${header}${geocodeSql(matched)}${unmatchedNote}`);
    console.log(`\nWrote ${sqlPath}`);
  }

  if (flag('--write')) {
    if (!supabase) {
      console.error('--write needs the database (drop --from-seeds).');
      process.exit(1);
    }
    let ok = 0;
    for (const m of matched) {
      const { error } = await supabase
        .from('event_catalog')
        .update({ lat: m.lat, lng: m.lng })
        .eq('id', m.id)
        .is('lat', null);
      if (error) console.error(`  ${m.id}: ${error.message}`);
      else ok += 1;
    }
    console.log(`\nUpdated ${ok} of ${matched.length} rows.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
