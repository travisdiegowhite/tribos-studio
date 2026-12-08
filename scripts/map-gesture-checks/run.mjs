#!/usr/bin/env node
/**
 * Map gesture checks for Route Builder 2: taps, drags and holds on a real
 * Mapbox GL map in headless Chromium, on a phone (touch) and a desktop
 * (mouse). The unit tests mock the map, so they can't see what these see:
 * an invisible box that swallows taps, or a marker press that mapbox-gl
 * also hands to the line. docs/map-gesture-checks.md has the details.
 *
 *   npm run check:map-gestures
 *   npm run check:map-gestures -- --only touch     # checks whose name contains "touch"
 *   npm run check:map-gestures -- --shots shots/   # save before/after screenshots
 *   npm run check:map-gestures -- --url http://localhost:3000   # use a running dev server
 *
 * Without --url it starts its own Vite dev server on a free port with a stub
 * Mapbox token. Mapbox requests are answered locally and every other host is
 * blocked, so it needs no network and no keys. Exits 1 if a check fails.
 */

import { createServer as createNetServer } from 'node:net';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS } from './checks.mjs';
import {
  CHROMIUM_ARGS,
  STUB_MAPBOX_TOKEN,
  findLine,
  loadPlaywright,
  openBuilder,
  readMapTimings,
  readState,
} from './harness.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const USAGE = `Usage: npm run check:map-gestures [-- options]

  --only <text>   run only the checks whose name contains <text>
  --shots <dir>   save a screenshot before and after each check
  --url <url>     test a dev server that is already running (it needs some
                  VITE_MAPBOX_TOKEN, or the map won't render; requests are
                  stubbed either way)`;

function parseArgs(argv) {
  const args = { only: null, url: null, shots: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) {
        console.error(`${a} needs a value\n\n${USAGE}`);
        process.exit(2);
      }
      return argv[++i];
    };
    if (a === '--only') args.only = value();
    else if (a === '--url') args.url = value().replace(/\/+$/, '');
    else if (a === '--shots') args.shots = resolve(value());
    else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else {
      console.error(`Unknown option ${a}\n\n${USAGE}`);
      process.exit(2);
    }
  }
  return args;
}

function freePort() {
  return new Promise((done, fail) => {
    const s = createNetServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
}

async function startVite() {
  // Vite gives variables already in the environment priority over .env
  // files, so a real token in .env.local is never used (or billed) here.
  process.env.VITE_MAPBOX_TOKEN = STUB_MAPBOX_TOKEN;
  const { createServer } = await import('vite');
  const port = await freePort();
  const server = await createServer({
    root,
    configFile: resolve(root, 'vite.config.js'),
    logLevel: 'warn',
    clearScreen: false,
    server: { host: '127.0.0.1', port, strictPort: true, open: false },
  });
  await server.listen();
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function runCheck(check, { browser, devices, baseUrl, timings, shotsDir }) {
  const { ctx, page, errors } = await openBuilder(browser, devices, baseUrl, { phone: check.phone });
  const shot = async (label, dir = shotsDir) => {
    if (!dir) return null;
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${slug(check.name)}-${label}.png`);
    await page.screenshot({ path, scale: 'css' });
    return path;
  };
  try {
    const line = await findLine(page);
    const before = await readState(page);
    await shot('before');
    const extra = (await check.run({ page, line, t: timings, shot })) || {};
    // Let trailing events, the inspector and the map's moveend settle.
    await page.waitForTimeout(1300);
    const after = await readState(page);
    const result = {
      added: after.waypoints - before.waypoints,
      inspector: after.inspector,
      panned:
        !!(before.center && after.center) &&
        (before.center[0] !== after.center[0] || before.center[1] !== after.center[1]),
      ghostLeft: after.ghost,
      ...extra,
    };
    await shot('after');
    const misses = Object.entries(check.expect).filter(([k, v]) => result[k] !== v);
    const failShot = misses.length ? await shot('failed', shotsDir ?? join(tmpdir(), 'map-gesture-checks')) : null;
    return { ok: misses.length === 0, result, misses, failShot, errors };
  } catch (error) {
    const failShot = await shot('failed', shotsDir ?? join(tmpdir(), 'map-gesture-checks')).catch(() => null);
    return { ok: false, error, failShot, errors };
  } finally {
    await ctx.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checks = CHECKS.filter((c) => !args.only || c.name.includes(args.only));
  if (!checks.length) {
    console.error(`No check name contains "${args.only}".`);
    process.exit(2);
  }
  const { chromium, devices } = loadPlaywright();
  const timings = readMapTimings(root);

  const server = args.url ? { url: args.url, close: async () => {} } : await startVite();
  const browser = await chromium.launch({ args: CHROMIUM_ARGS });
  let failed = 0;
  try {
    // The first load makes Vite transform the app (and maybe re-bundle its
    // dependencies, which reloads the page); do that outside any check.
    const warm = await openBuilder(browser, devices, server.url, { phone: true });
    await warm.ctx.close();

    const ctx = { browser, devices, baseUrl: server.url, timings, shotsDir: args.shots };
    for (const check of checks) {
      const started = Date.now();
      const r = await runCheck(check, ctx);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${check.name}  (${secs} s)`);
      if (!r.ok) {
        failed++;
        if (r.error) console.log(`      error: ${r.error.message}`);
        for (const [k, v] of r.misses ?? []) console.log(`      ${k}: expected ${v}, got ${r.result[k]}`);
        if (r.result) console.log(`      result: ${JSON.stringify(r.result)}`);
        if (r.failShot) console.log(`      screenshot: ${r.failShot}`);
      }
      for (const e of r.errors) console.log(`      page error: ${e}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  if (args.shots) console.log(`Screenshots: ${args.shots}`);
  // Vite's file watcher keeps the process alive; leave explicitly.
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
