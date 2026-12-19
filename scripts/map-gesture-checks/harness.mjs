/**
 * Helpers for the map gesture checks (see docs/map-gesture-checks.md).
 *
 * The checks drive Route Builder 2 on a real Mapbox GL map in Chromium. The
 * map has no tiles: every Mapbox request is answered locally with a blank
 * style, and every other host is blocked, so a run needs no token, no
 * network and no account. The route is freehand, so a reshape draws a
 * straight segment and never calls a router.
 */

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);

/** Shaped like a Mapbox public token: mapbox-gl reads the user name from it. */
export const STUB_MAPBOX_TOKEN = 'pk.eyJ1IjoiaGFybmVzcyJ9.harness';

const BLANK_STYLE = {
  version: 8,
  name: 'map-gesture-checks',
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#EDEDF2' } }],
};

/** `localStorage` key of the route builder store (`routeBuilderStore.js`). */
const STORE_KEY = 'tribos-route-builder';
/** `MOBILE_EDIT_HINT_KEY` in `RouteBuilder2.tsx`: dismissed, so the hint doesn't cover the map. */
const MOBILE_HINT_KEY = 'rb2.mobileEditHintDismissed.v2';

/**
 * Loads Playwright with CommonJS resolution, which honours NODE_PATH (a
 * global install) where an ESM import would not.
 */
export function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    console.error(
      'These checks need Playwright and Chromium, which are not dependencies of this repo.\n' +
        'Install them once with:\n\n' +
        '  npm install --no-save playwright && npx playwright install chromium\n',
    );
    process.exit(2);
  }
}

/**
 * Reads the gesture timings from Map.tsx, so the checks hold and wait
 * against the real values rather than copies that drift.
 */
export function readMapTimings(root) {
  const src = readFileSync(resolve(root, 'src/features/route-builder-v2/components/Map.tsx'), 'utf8');
  const read = (name) => {
    const m = src.match(new RegExp(`export const ${name} = (\\d+);`));
    if (!m) throw new Error(`Couldn't find "export const ${name} = <number>;" in Map.tsx`);
    return Number(m[1]);
  };
  return { lineHoldMs: read('LINE_HOLD_MS'), trailingClickMs: read('TRAILING_CLICK_MS') };
}

/** A freehand route running north–south through the middle of the screen. */
function seedState() {
  return {
    state: {
      routeName: 'Map gesture checks',
      routeProfile: 'road',
      sport: 'cycling',
      snapToRoads: false,
      builderMode: 'editing',
      waypoints: [
        { id: 'a', position: [-105.105, 39.985], type: 'start', name: '' },
        { id: 'b', position: [-105.105, 40.015], type: 'end', name: '' },
      ],
      routeGeometry: { type: 'LineString', coordinates: [[-105.105, 39.985], [-105.105, 40.015]] },
      routeStats: { distance_km: 3.3, elevation_gain_m: 0, elevation_loss_m: 0, duration_s: 600 },
      viewport: { longitude: -105.105, latitude: 40.0, zoom: 13 },
      lastSaved: Date.now(),
    },
    version: 0,
  };
}

/** Chromium flags that give a headless browser software WebGL. */
export const CHROMIUM_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

/**
 * Opens the route builder in a fresh context (its own localStorage) with
 * the seeded route fitted to the screen.
 */
export async function openBuilder(browser, devices, baseUrl, { phone }) {
  const ctx = await browser.newContext(
    phone ? { ...devices['iPhone 13'] } : { viewport: { width: 1280, height: 800 } },
  );
  // Playwright tries the most recently registered matching route first.
  await ctx.route((url) => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), (r) => r.abort());
  await ctx.route(/(events|api)\.mapbox\.com/, (r) => r.fulfill({ status: 204, body: '' }));
  await ctx.route(/api\.mapbox\.com\/styles\//, (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(BLANK_STYLE) }),
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`${baseUrl}/`);
  await page.evaluate(
    ({ storeKey, hintKey, seed }) => {
      localStorage.clear();
      localStorage.setItem(storeKey, JSON.stringify(seed));
      localStorage.setItem(hintKey, 'true');
    },
    { storeKey: STORE_KEY, hintKey: MOBILE_HINT_KEY, seed: seedState() },
  );
  await page.goto(`${baseUrl}/ride/new`);
  await page.waitForSelector('.mapboxgl-canvas', { timeout: 60_000 });
  await page.waitForSelector('[data-testid="rb2-fit-route"]', { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.click('[data-testid="rb2-fit-route"]');
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}

/**
 * Finds the route line on screen by its colour (#FF3DB8) and returns points
 * on it at 30%, 50% and 70% of its length, away from the end markers.
 * The search skips the UI above and below the map (the mobile edit bar,
 * hints, the desktop edit bar and the cards under it, the mobile peek, the
 * desktop elevation dock), and beside it (the rail, the chat dock), some of
 * which use the same magenta: the chat's Send button is magenta since
 * 2026-12, and a line search that reached it aimed every check at the chat.
 * The screenshot is decoded in the page, so this needs no image library.
 */
export async function findLine(page) {
  const { top, bottom, left, right } = await page.evaluate(() => {
    const bottomOf = (s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? 0;
    const topOf = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? window.innerHeight;
    const canvas = document.querySelector('.mapboxgl-canvas')?.getBoundingClientRect();
    return {
      left: Math.max(0, canvas?.left ?? 0),
      right: Math.min(window.innerWidth, canvas?.right ?? window.innerWidth),
      top:
        Math.max(
          bottomOf('[data-testid="rb2-mobile-edit-bar"]'),
          bottomOf('[data-testid="rb2-freehand-hint"]'),
          bottomOf('[data-testid="rb2-mobile-edit-hint"]'),
          bottomOf('[data-testid="rb2-desktop-edit-bar"]'),
          bottomOf('[data-testid="rb2-desktop-cards-left"]'),
          60,
        ) + 4,
      bottom:
        Math.min(
          topOf('[data-testid="rb2-mobile-sheet"] [data-testid="rb2-mobile-peek"]'),
          topOf('[data-testid="rb2-elevation-dock"]'),
          window.innerHeight,
        ) - 2,
    };
  });
  const png = await page.screenshot({ scale: 'css' });
  const found = await page.evaluate(
    async ({ b64, top, bottom, left, right }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const g = canvas.getContext('2d');
      g.drawImage(bitmap, 0, 0);
      const { data, width, height } = g.getImageData(0, 0, bitmap.width, bitmap.height);
      const pts = [];
      for (let y = Math.max(0, Math.round(top)); y < Math.min(height, Math.round(bottom)); y++) {
        for (let x = Math.max(0, Math.round(left)); x < Math.min(width, Math.round(right)); x++) {
          const i = (y * width + x) * 4;
          const r = data[i], gr = data[i + 1], b = data[i + 2];
          if (r > 220 && gr > 30 && gr < 110 && b > 150 && b < 220) pts.push([x, y]);
        }
      }
      if (!pts.length) return null;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const [xmin, xmax, ymin, ymax] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const ax = xmax - xmin >= ymax - ymin ? 0 : 1; // walk the line's long axis
      const [lo, hi] = ax === 0 ? [xmin, xmax] : [ymin, ymax];
      const at = (f) => {
        const t = lo + (hi - lo) * f;
        // The freehand line is dashed: take the nearest painted row or column.
        let near = pts[0];
        for (const p of pts) if (Math.abs(p[ax] - t) < Math.abs(near[ax] - t)) near = p;
        const band = pts.filter((p) => p[ax] === near[ax]);
        const other = Math.round(band.reduce((s, p) => s + p[1 - ax], 0) / band.length);
        return ax === 0 ? [near[0], other] : [other, near[1]];
      };
      return { bbox: [xmin, ymin, xmax, ymax], q1: at(0.3), mid: at(0.5), q3: at(0.7) };
    },
    { b64: png.toString('base64'), top, bottom, left, right },
  );
  if (!found) throw new Error('Route line not found on screen');
  return found;
}

/** What the checks compare before and after a gesture. */
export async function readState(page) {
  return page.evaluate((storeKey) => {
    const s = JSON.parse(localStorage.getItem(storeKey) || '{}').state || {};
    return {
      waypoints: (s.waypoints || []).length,
      inspector: !!document.querySelector(
        '[data-testid="rb2-road-inspector"], [data-testid="rb2-road-inspector-status"]',
      ),
      ghost: !!document.querySelector('[data-testid="rb2-line-drag-ghost"]'),
      center: s.viewport ? [+s.viewport.longitude.toFixed(4), +s.viewport.latitude.toFixed(4)] : null,
    };
  }, STORE_KEY);
}

/** Screen centre of waypoint marker `i`. */
export async function markerAt(page, i) {
  return page.evaluate((i) => {
    const sel = `[data-testid="rb2-waypoint-marker-${i}"]`;
    const el = document.querySelector(sel);
    if (!el) throw new Error(`No ${sel} on the page`);
    const r = el.getBoundingClientRect();
    return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
  }, i);
}

/** Real touch input through the DevTools protocol (Playwright's own touch API only taps). */
export async function touchInput(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  return {
    send,
    async tap([x, y]) {
      await send('touchStart', [[x, y]]);
      await page.waitForTimeout(60);
      await send('touchEnd', []);
    },
    async drag([x0, y0], [x1, y1], { holdMs = 0, steps = 12, stepMs = 16 } = {}) {
      await send('touchStart', [[x0, y0]]);
      if (holdMs) await page.waitForTimeout(holdMs);
      for (let i = 1; i <= steps; i++) {
        await send('touchMove', [[x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]]);
        await page.waitForTimeout(stepMs);
      }
      await send('touchEnd', []);
    },
    async hold([x, y], ms) {
      await send('touchStart', [[x, y]]);
      await page.waitForTimeout(ms);
      await send('touchEnd', []);
    },
  };
}

/** A mouse drag in small steps, so mapbox-gl sees a drag rather than a jump. */
export async function mouseDrag(page, [x0, y0], [x1, y1], { steps = 10, stepMs = 16, beforeUp } = {}) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    await page.waitForTimeout(stepMs);
  }
  const extra = beforeUp ? await beforeUp() : undefined;
  await page.mouse.up();
  return extra;
}
