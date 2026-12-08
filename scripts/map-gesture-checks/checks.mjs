/**
 * The map gesture checks. Each one opens the route builder with the seeded
 * freehand route, performs a gesture, and compares the result to `expect`.
 *
 * Every result has:
 *   added      waypoints added (a reshape adds one)
 *   inspector  the road inspector (card or its loading/failed status) is open
 *   panned     the map's centre moved
 *   ghostLeft  the line-drag ghost is still on screen after the gesture
 * plus whatever the check's `run` returns.
 *
 * `t` is { lineHoldMs, trailingClickMs } read from Map.tsx.
 */

import { markerAt, mouseDrag, touchInput } from './harness.mjs';

/** An empty spot on the map, beside the line. */
const besideLine = (line) => [line.mid[0] - 110, line.mid[1]];

/** Past the hold that picks the line up. */
const pickUp = (t) => t.lineHoldMs + 150;

export const CHECKS = [
  // ── Phone (iPhone 13, touch) ──
  {
    name: 'touch: tap on the line inspects',
    phone: true,
    run: async ({ page, line }) => (await touchInput(page)).tap(line.q1),
    expect: { added: 0, inspector: true, panned: false },
  },
  {
    name: 'touch: quick drag on the line pans',
    phone: true,
    run: async ({ page, line }) => (await touchInput(page)).drag(line.q1, [line.q1[0] + 90, line.q1[1]]),
    expect: { added: 0, inspector: false, panned: true },
  },
  {
    name: 'touch: drag before the hold ends pans',
    phone: true,
    run: async ({ page, line, t }) =>
      (await touchInput(page)).drag(line.q1, [line.q1[0] + 90, line.q1[1]], {
        holdMs: Math.round(t.lineHoldMs * 0.6),
      }),
    expect: { added: 0, panned: true },
  },
  {
    name: 'touch: hold then drag reshapes',
    phone: true,
    run: async ({ page, line, t, shot }) => {
      const touch = await touchInput(page);
      await touch.send('touchStart', [line.q1]);
      await page.waitForTimeout(pickUp(t));
      for (let i = 1; i <= 8; i++) {
        await touch.send('touchMove', [[line.q1[0] + 10 * i, line.q1[1] - 3 * i]]);
        await page.waitForTimeout(16);
      }
      // Mid-drag: the line is picked up, with the touch-sized ring.
      const ring = await page.evaluate(
        () => document.querySelector('[data-testid="rb2-line-drag-ghost"]')?.getAttribute('data-touch'),
      );
      await shot('lifted');
      await touch.send('touchEnd', []);
      return { liftedWithRing: ring === 'true' };
    },
    expect: { added: 1, inspector: false, panned: false, ghostLeft: false, liftedWithRing: true },
  },
  {
    name: 'touch: hold and release in place changes nothing',
    phone: true,
    run: async ({ page, line, t }) => (await touchInput(page)).hold(line.q1, t.lineHoldMs + 300),
    expect: { added: 0, inspector: false, ghostLeft: false },
  },
  {
    name: 'touch: a second finger cancels the pick-up',
    phone: true,
    run: async ({ page, line, t }) => {
      const touch = await touchInput(page);
      const [x, y] = line.q1;
      await touch.send('touchStart', [[x, y]]);
      await page.waitForTimeout(pickUp(t));
      await touch.send('touchStart', [[x, y], [x + 80, y + 80]]);
      await touch.send('touchMove', [[x + 5, y], [x + 120, y + 120]]);
      await page.waitForTimeout(30);
      await touch.send('touchEnd', []);
    },
    expect: { added: 0, ghostLeft: false },
  },
  {
    name: 'touch: a tap after a reshape adds a point',
    phone: true,
    run: async ({ page, line, t }) => {
      const touch = await touchInput(page);
      await touch.drag(line.q1, [line.q1[0] + 80, line.q1[1]], { holdMs: pickUp(t) });
      await page.waitForTimeout(t.trailingClickMs + 600);
      await touch.tap(besideLine(line));
    },
    expect: { added: 2 },
  },
  {
    name: 'touch: dragging the end marker moves it',
    phone: true,
    run: async ({ page }) => {
      const m = await markerAt(page, 1);
      await (await touchInput(page)).drag(m, [m[0] + 60, m[1] + 20]);
      await page.waitForTimeout(900);
      const m2 = await markerAt(page, 1);
      return { markerMoved: Math.abs(m2[0] - m[0]) > 30 };
    },
    expect: { added: 0, markerMoved: true },
  },
  {
    name: 'touch: a tap beside the map buttons adds a point',
    phone: true,
    run: async ({ page }) => {
      // Inside the controls' box but not on a button: this used to be a dead zone.
      const at = await page.evaluate(() => {
        const rect = (sel) => {
          const el = document.querySelector(sel);
          if (!el) throw new Error(`No ${sel} on the page`);
          return el.getBoundingClientRect();
        };
        const box = rect('[data-testid="rb2-map-controls"]');
        const buttons = rect('[data-testid="rb2-map-control-buttons"]');
        return [Math.round((box.left + buttons.left) / 2), Math.round(buttons.top + 10)];
      });
      await (await touchInput(page)).tap(at);
    },
    expect: { added: 1 },
  },

  // ── Desktop (1280×800, mouse) ──
  {
    name: 'mouse: dragging the end marker moves it',
    phone: false,
    run: async ({ page }) => {
      const m = await markerAt(page, 1);
      const lineDragToo = await mouseDrag(page, m, [m[0] + 60, m[1] + 24], {
        steps: 12,
        beforeUp: () => page.evaluate(() => !!document.querySelector('[data-testid="rb2-line-drag-ghost"]')),
      });
      await page.waitForTimeout(900);
      const m2 = await markerAt(page, 1);
      return { markerMoved: Math.abs(m2[0] - m[0]) > 30, lineDragToo };
    },
    expect: { added: 0, markerMoved: true, lineDragToo: false },
  },
  {
    name: 'mouse: dragging the line reshapes',
    phone: false,
    run: async ({ page, line }) => mouseDrag(page, line.q1, [line.q1[0] + 90, line.q1[1]]),
    expect: { added: 1, panned: false },
  },
  {
    name: 'mouse: the next click after a reshape adds a point',
    phone: false,
    run: async ({ page, line, t }) => {
      await mouseDrag(page, line.q1, [line.q1[0] + 90, line.q1[1]]);
      await page.waitForTimeout(t.trailingClickMs + 600);
      await page.mouse.click(...besideLine(line));
    },
    expect: { added: 2 },
  },
  {
    name: 'mouse: a click on the line inspects',
    phone: false,
    run: async ({ page, line }) => page.mouse.click(...line.q1),
    expect: { added: 0, inspector: true },
  },
];
