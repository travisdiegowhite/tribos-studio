# Map gesture checks

`npm run check:map-gestures` runs 13 taps, drags and holds on Route Builder
2's map. It uses a real Mapbox GL map in headless Chromium, as a phone
(iPhone 13, touch) and as a desktop (1280×800, mouse). A run takes about
two and a half minutes and exits 1 if any check fails.

Code: `scripts/map-gesture-checks/`. `run.mjs` is the runner, `checks.mjs`
holds the checks and `harness.mjs` has the helpers.

## Why it exists

The unit tests (`Map.touch.test.tsx`) mock `react-map-gl`. They test our
handlers with the events we expect mapbox-gl to send. They can't see what
mapbox-gl and the browser actually do. On 2026-12-08, four bugs showed up
only on a live map:

- On touch, dragging the line only panned the map. Reshaping needed a mouse.
- After a mouse drag on the line, the rider's next click was ignored.
  Mapbox fires no click after a press that moved, so the "swallow the next
  click" flag waited for the next real one.
- A mouse press on a waypoint started a line drag, so the waypoint didn't
  move.
- The map controls' box swallowed taps and clicks in the empty space beside
  its buttons.

Each fix was undone once, and each time at least one check failed.

## When to run it

Run it after changing any of these:

- the gesture handlers in `Map.tsx`;
- anything layered over the map (`MapControls`, hints, sheets, markers);
- the `mapbox-gl` or `react-map-gl` version.

It isn't in CI, because it needs Chromium and takes a few minutes.

## Setup

Playwright and Chromium aren't dependencies of the repo. Claude's cloud
sessions already have both. Anywhere else, install them once:

```bash
npm install --no-save playwright && npx playwright install chromium
```

`npm ci` removes a `--no-save` install, so repeat it after a clean install.
Without Playwright, the script prints the same instructions and exits 2.

## Options

```bash
npm run check:map-gestures -- --only touch     # only checks whose name contains "touch"
npm run check:map-gestures -- --shots shots/   # save before/after screenshots
npm run check:map-gestures -- --url http://localhost:3000   # use a dev server that's already running
```

A failed check always saves a screenshot. It goes in the `--shots` folder,
or in `<tmpdir>/map-gesture-checks/` if you didn't pass one, and the output
prints the path.

## How it works

- **Its own dev server.** The script starts Vite on a free port with a stub
  `VITE_MAPBOX_TOKEN`. A variable that's already set beats `.env` files, so
  a real token is never used.
- **No network.** Mapbox style requests get a blank style, other Mapbox
  requests get an empty 204, and every other host is blocked. The map draws
  no tiles, but the route line, the markers and the gestures are real.
- **A seeded route.** Before the page loads, the script writes the route
  builder store into `localStorage`: a freehand route running north–south
  through the middle of the screen. It's freehand so that a reshape draws a
  straight segment and never calls a router. The mobile edit hint is
  marked dismissed so it doesn't cover the map. Each check gets a fresh
  browser context and starts from the same route.
- **Finding the line.** It takes a screenshot, decodes it in the page and
  looks for the route's magenta, `#FF3DB8`. It skips the UI above and below
  the map, some of which uses the same colour. It aims at the points 30%,
  50% and 70% along the line.
- **Touch.** Touches go through the DevTools protocol
  (`Input.dispatchTouchEvent`), so multi-finger and held touches work.
  Playwright's own touch API only taps.
- **The results.** Waypoint count and map centre come from the store in
  `localStorage`. Whether the road inspector or the line-drag ghost is open
  comes from the page.
- **Timings.** `LINE_HOLD_MS` and `TRAILING_CLICK_MS` are read from
  `Map.tsx`, so the checks follow those values when they change. Holds run
  150 ms past `LINE_HOLD_MS`, because software WebGL is slow.

## The checks

| Check | Guards |
|---|---|
| touch: tap on the line inspects | a tap still reaches the road inspector |
| touch: quick drag on the line pans | a swipe over the line is a pan |
| touch: drag before the hold ends pans | moving early cancels the pick-up |
| touch: hold then drag reshapes | the hold-to-reshape gesture, and its touch-sized ring |
| touch: hold and release in place changes nothing | picking the line up and putting it back neither adds a point nor inspects |
| touch: a second finger cancels the pick-up | pinch still wins |
| touch: a tap after a reshape adds a point | the touch side of the swallowed-click bug |
| touch: dragging the end marker moves it | marker drags on touch |
| touch: a tap beside the map buttons adds a point | the dead zone beside the controls |
| mouse: dragging the end marker moves it | a marker press is never also a line drag |
| mouse: dragging the line reshapes | the desktop reshape |
| mouse: the next click after a reshape adds a point | the swallowed-click bug |
| mouse: a click on the line inspects | a click still inspects |

## Adding a check

Add an entry to `CHECKS` in `checks.mjs`. Each check has four fields:

- `name`: shown in the output and matched by `--only`.
- `phone`: `true` for the iPhone 13 with touch, `false` for the 1280×800
  desktop with a mouse.
- `run({ page, line, t, shot })`: performs the gesture.
  - `line` holds the points `q1`, `mid` and `q3` on the line, plus its
    `bbox`.
  - `t` holds the timings read from `Map.tsx`.
  - `shot(label)` saves a screenshot when `--shots` is set.
  - Anything `run` returns is added to the result.
- `expect`: the result fields that must match. These are `added`
  (waypoints added), `inspector`, `panned`, `ghostLeft` and your own.

The helpers in `harness.mjs` are `touchInput(page)` (`tap`, `drag`, `hold`
and a raw `send`), `mouseDrag` and `markerAt(page, i)`.

## Limits

- **Chromium only.** It doesn't run iOS Safari or Android's real touch
  stack, so test gesture changes on a real phone as well.
- **A blank basemap.** It checks gestures, not how the map looks.
- **Tied to the page.** It depends on test ids such as `rb2-fit-route`,
  `rb2-map-controls`, `rb2-waypoint-marker-N` and `rb2-line-drag-ghost`, and
  on the store's `localStorage` shape. Rename one and the checks fail: a
  missing element the script looks up is named in the error, and a missing
  ghost or inspector shows as a result that doesn't match.
