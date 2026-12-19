# Route Builder 2 — desktop layout & UX audit (2026-12-08)

This follows the mobile audit (`docs/rb2-mobile-ux-audit-2026-12.md`), whose
three phases have shipped. It covers the desktop branch of
`src/pages/RouteBuilder2.tsx`, which is everything wider than 768 px:

- `RB2DesktopLayout` is the page frame;
- `ControlRail` is the icon rail on the left;
- the top bar over the map holds `EditToolbar`, the hints and
  `StatsOverlay`;
- `ElevationDock` sits under the map;
- `ChatDock` is on the right.

## Status (2026-12-09): phases 1, 2 and 3 shipped

(Later, 2026-12-19: the edit bar's ⋯ menu became a Shape menu and a
Start over button, and the empty-map card became a hand note. See
`docs/rb2-colour-and-tools-2026-12.md`.)

Measured the same way after the change (same seeded loop, same windows):

| Window | Map box before | Map box after | Route hidden before | after |
|---|---|---|---|---|
| 1536×730 | 1128×336 | 1128×634 | 8% | 0% |
| 1280×600 | 872×206 | 872×504 | 11% | 0% |
| 1512×860 | 1104×466 | 1104×564 | 31% | 0% |
| 1920×910 | 1512×516 | 1512×606 | 6% | 0% |
| 1180×690 | 772×296 | 1084×594 | 59% | 0% |
| 940×970 | 532×576 | 844×657 | 0% | 0% |

- **The canvas.** Before, it was stale at every size: it was drawn to the
  window's height and ran under the elevation dock. It now matches its box
  at every size.
- **Free map.** Overlays now leave 92–96% of the map free with a route
  loaded, up from 57–87%.
- **No collisions.** Nothing overlaps and nothing is truncated at any size.

Where the build differs from the proposal below:

- **Top bar.** It reuses `MobileEditBar` with `variant="desktop"`:
  - 36 px controls, with the keyboard shortcut in each tooltip;
  - the ⋯ menu beside the mode chip;
  - `DesktopRouteSummary` on the right end.
- **The summary.**
  - The stats line opens the full stats card.
  - A target chip appears when the route misses the rider's target.
  - The comfort chip shows or hides the comfort check.
  - Save sits at the end.
- **`EditToolbar` is deleted.** Its profile lists moved to
  `routeProfileOptions.ts`.
- **The hint** shows only once there's a route (or in freehand). Before
  that, the empty-state card says what to do. After the first edit it
  hides for good (`rb2.desktopEditHintSeen.v1`).
- **The elevation dock.**
  - The chart is 16% of the window's height, held between 96 and 160 px
    (`chartHeightForWindow`).
  - The climbs sit beside the chart when the dock is at least 900 px wide.
    Narrower, they're behind a "Climbs (N)" toggle.
  - Below 760 px of window height the dock starts collapsed. The collapsed
    bar shows the climbing total and the sparkline.
  - The chart and the legend use the map's grade bands (`GRADE_BANDS` in
    `elevationGrade.ts`, from `routeGradient.js`).
- **Fit route.** `src/utils/mapFitPadding.ts` pads each side by the
  overlays marked `data-map-inset`, plus 40 px. It then scales the padding
  down so at least 40% of each axis stays free, because Mapbox ignores a fit
  that over-pads. It's used by `useMapInteraction.fitBounds`, the Fit route
  button and the refit after a resize. Phones mark their top column and
  bottom sheet the same way.
- **Resizing.** `followMapContainer` (`mapResize.ts`) resizes the canvas
  with its box. If the route was fully in view and no longer fits, it fits
  it again.
- **Map controls.**
  - The compass shows only when the map is rotated, and Fit route only when
    there's a route.
  - Below a 320 px map the zoom buttons go. Below 240 px the scale bar goes
    too.
- **Narrow windows.** Below 1200 px wide:
  - the chat starts closed;
  - opening the generate form opens the chat, since the form lives there;
  - rail panels float over the map.
- **The app header** is a three-column grid, so the nav can't run into the
  logo or the account buttons. Below 1100 px the About link hides and the
  tabs tighten.

**Phase 3 (2026-12-09).**

- **The rail is six labelled groups** in a 64 px rail: Layers, Plan,
  Route, Ride day, Road prefs and Routes.
  - Plan holds Search, Discover, Workout and Quick loop.
  - Route holds Waypoints, Cues and Days.
  - Ride day holds Weather, Fuel and Tire PSI.
  - A group's flyout shows a tab per panel. It reopens on the tab last
    used.
- **How the rail works.**
  - `openId` still names a panel, not a group, so the page opens
    `'discover'` or `'routes'` directly.
  - A tab that needs a route is greyed, with a hint. A group whose panels
    all need one is disabled.
  - A run hides the bike-only panels, which leaves Ride day with Weather
    only. A group of one shows as that panel, so a run's rail has Weather
    where Ride day was.
- **Targets.**
  - The chat chips are now 28 px tall.
  - The dock's collapse control is a 28 px button in the chart's header
    row. The strip it sat in is gone, which gives the chart back about
    10 px.
  - The whole closed chat strip opens the chat, not just its label. Its
    icon used to be ink on the dark strip and couldn't be seen.
  - The road card's close button is 28 px, and its Zoom to and Try again
    links are 28 px tall.
  - The climb rows and the "Climbs (N)" toggle are 24 px.
- **The audit now finds no control under 24 px** at any of the six sizes.
  The one exception is the "What is tribos?" link, which is exempt because
  it sits inside a sentence.

### Follow-up (2026-12-09): the road card and the comfort numbers

A rider reported "not getting full road comfort settings" on a ride route
at about 1200×640 CSS px (a laptop at 125%). Reproduced in the harness with
the road card, route details and comfort check all open. Three things were
wrong:

- **The right column stacked every card and ran off the map.** The road
  card (its own 70vh scroll) came first, so "Something off?" and "It felt"
  were below its fold. The route details card showed only its title, and
  the comfort check sat at y 719 against a map bottom of 604. Now the road
  card has the column to itself, and the route cards (details, comfort
  check, limits, stress legend) step aside until it closes. The top-bar
  toggles read closed while the road card hides their cards. Clicking one
  closes the road card and shows that card, so a toggle always does what
  it says.
- **The road card was 635 px of content in a 474 px column.** It now sizes
  to the column (the map's height, not the window's). Its facts sit in two
  columns, label over value. Each correction is one line, a label and its
  28 px chips: Paved, Gravel, Dirt; Easier, About right, Harder, whose
  accessible names say "than shown". The sign-in link sits beside the
  heading. The whole card, "It felt" included, fits at 1200×640 and
  1180×690. At 1440×800 the open elevation chart shortens the map, and
  only the attribution line scrolls.
- **QUIET ROADS and BIKE LANES stuck on "—".** `useRouteStress` depended
  on the geometry object as well as its key, and skipped a key it had
  already started. A re-render that rebuilt the object for the same route
  ran the cleanup, which cancelled the debounced measure, and the re-run
  then skipped it, leaving the status on `loading` for good.
  React's StrictMode double run did the same in development.
  `useRouteSurface` and the uncontrolled `GradientLayer`, `SurfaceLayer`
  and `TrafficStressLayer` had the same pattern. All five now key their
  effect on the coordinates only and read the geometry through a ref.

The road card's grade also read "0.0% max" on a descent. The max is the
steepest climb inside the stretch, so it is now shown only at 1% or more
(the elevation panel's rule), as `formatGrade` in `RoadInspectorCard`.

Still open:

- **Floating panels cover the route** on narrow windows: 34% at 1180×690
  and 43% at 940×970. That's the price of not squeezing the map.

## Method

**Window sizes.** These come from PostHog: desktop `$pageview`s on `/ride*`
over the last 90 days, about 40 people. They are inner window sizes, what
is left after the browser's own toolbars:

| Size | Why |
|---|---|
| 1536×730 | the most-used real size: a 1536-wide laptop with the browser's chrome |
| 1280×600 | the smallest seen (~1290×600) |
| 1180×690 | a small laptop |
| 1512×860 | a 14" MacBook |
| 1920×910 | a 1080p monitor |
| 940×970 | half of a 1920 screen |

The many 800×600 visits look like crawlers (headless browsers default to
that size), so they were left out.

**Setup.**

- The page was rendered as a guest at `/ride/new` in Playwright.
- The route is a seeded 25 mi road loop with five waypoints, fitted with
  the Fit route button.
- Elevation was stubbed with a hilly profile.
- Mapbox and every other host were stubbed or blocked, so:
  - the basemap is blank;
  - the road-data cards (comfort, quiet roads, bike lanes) show their
    empty states.

**States.** Each size was captured in six states:

- an empty map;
- a route;
- a route with a rail panel open (Layers);
- a route with the road inspector open;
- a route with the chat closed;
- a route in freehand mode.

**What was measured, and how.**

- **Map free.** The share of the map box not covered by UI. Sampled every
  10 px with `elementFromPoint`.
- **Route under UI.** The share of the route's on-screen pixels with a
  panel on top. The route was found by its colour with the overlays
  hidden, then hit-tested with them shown.
- **Overlaps.** Overlaps between pinned overlays.
- **Small targets.** Click targets under 24 px.
- **Clipped text.** Text cut off by its box.
- **Unnamed buttons.** Buttons with no accessible name.

The audit script and the before screenshots stayed in the session
scratchpad. The board is `rb2-desktop-today.png`.

## The screen budget today

The map height is with a route loaded. The page is the window minus the
63 px app header.

| Window | Map | Map share of the page height | Elevation dock | Map free | Route under UI |
|---|---|---|---|---|---|
| 1280×600 | 872×**206** | 38% | 331 | 58% | 11% |
| 1180×690 | 772×296 | 47% | 331 | 57% | 59% |
| 1536×730 | 1128×**336** | 50% | 331 | 74% | 8% |
| 1512×860 | 1104×466 | 58% | 331 | 81% | 31% |
| 1920×910 | 1512×516 | 61% | 331 | 87% | 6% |
| 940×970 | 532×576 | 64% | 331 | 68% | 0% |

The parts are the same at every size:

- a 48 px rail;
- a 360 px chat dock;
- a 331 px elevation dock;
- a 462×233 px column over the map's top-left: the toolbar, the hint, the
  stats card and the comfort note.

The "Route under UI" column counts only the part of the route that is on
screen. The first finding below hides a good share of it.

## Findings

### Broken

1. **The map's canvas never follows its box.**
   - **Cause.** mapbox-gl 3.16 resizes its canvas only on a *window*
     `resize`. It has no `ResizeObserver`.
   - **When it happens.** Every layout change that resizes the map leaves
     the canvas at its old size:
     - the elevation dock appearing (the map's box shrinks by 331 px);
     - the dock collapsing or expanding;
     - the chat opening or closing;
     - a rail panel opening or closing.
   - **How often.** Every route state at every size measured had a stale
     canvas. At 1536×730 the canvas is 667 px tall in a 336 px box.
   - **What the rider sees:**
     - **The map is centred 165 px too low.** Fit route centres the route
       on a canvas half hidden under the elevation dock, so 2 of the 5
       waypoints were off screen. Pressing Fit route again changes
       nothing.
     - **Closing the chat leaves a band with no map** (the right 312 px).
       With real tiles that's an empty strip.
     - **With a rail panel open, the right 320 px of the canvas sit under
       the chat.**

   A window resize put everything right in the test: all five waypoints
   then fitted.
2. **Map controls fall off short maps.**
   - The stack is six 37 px buttons, 223 px in all.
   - At 1280×600 the map is 206 px tall, so zoom in, zoom out and the
     compass sit above its top edge and can't be clicked.
   - At ≤ 1280 wide, the persona dropdown also sits on the top of the
     stack (a 38×43 overlap).
3. **Overlays spill out of the map.**
   - **1280×600:** the column over the map (233 px) is taller than the map,
     so the comfort note lies across the elevation chart's title.
   - **1180×690, Layers open:** the persona wraps below the column and
     lands on the elevation chart.
   - **940×970, Layers open:** the map is 212 px wide. The toolbar and
     stats card run out over the chat dock, and the toolbar's buttons
     draw on top of the "COACH CHAT" header.
4. **The road inspector covers the map controls.**
   - Both are pinned to the top right (`top: 60, right: 12` against the
     control column).
   - At every size up to 1536 wide, the card sits on the zoom and compass
     buttons.
   - At 940 wide it also overlaps the stats column.
5. **The app header's nav collides between 769 and 1079 px wide.**
   - Logged out, "Garage" runs into "About", and at 860 px also into
     "Log in".
   - This is `AppShell`, so every page has it, not just the builder.
   - The logged-in header wasn't measured.
6. **The elevation chart is orange and red.**
   - `GRADE_RAMP` in `elevationGrade.ts` runs teal → mustard → `#DE7F2C`
     → `#C9561E` → `#B03122`. The design system rules out orange and red
     anywhere.
   - The map's gradient layer (`routeGradient.js`) already uses the
     magenta ramp. So the same grades show in two colour schemes on one
     screen: magenta on the map, orange and red in the chart.

### Wasted space

7. **The elevation dock is 331 px at every size.**
   - At the most-used size it takes as much height as the map.
   - Most of it isn't the chart:
     - the climbs list (up to five rows plus "and N smaller", about
       125 px);
     - the section strip;
     - the header and grade legend rows;
     - an 18 px collapse strip.
   - It doesn't shrink with the window, and it never starts collapsed.
8. **The column over the map is 462×233 at every size.** It stacks four
   things:
   - a ten-button toolbar;
   - a permanent two-line hint ("Drag the line to reshape · drag a point
     to move · right-click a point to remove");
   - the stats card, with Save and Clear on its title row and "Quiet
     roads" and "Bike lanes" cells that show dashes until road data
     loads;
   - the comfort note.

   On a 296–336 px map that's most of the left half.
9. **The chat dock is always 360 px and starts open**, including while the
   rider is editing by hand. Closed, it's a 48 px strip.
10. **The persona dropdown takes the map's top-right corner** (190×43). The
    chat already names the persona above its first message ("THE
    PRAGMATIST"). On phones, the persona moved into the chat.
11. **Two sets of suggestion chips, 13 in all.**
    - Six quick edits: FLATTER, SCENIC, MORE GRAVEL, MORE PAVED, FASTER,
      REVERSE.
    - Seven "TRY:" examples: make it flatter, more gravel, more scenic,
      shorter, longer, reverse it, avoid the highway.

    Four of the examples repeat a quick edit. `ChatBody` hides the
    examples only in its compact (phone) mode.

### Confusing

12. **The rail has 13 icon-only items**, named only on hover: Layers,
    Workout, Search, Discover, Waypoints, Weather, Cues, Fuel, Tire PSI,
    Quick loop, Days, Road prefs and Routes. Saving is in two places
    (the stats card's SAVE and the folder icon at the bottom of the rail).
    Loading and GPX import are only behind the folder icon.
13. **The edit toolbar is icon-only.**
    - Reverse, back to start, out and back, snap, the routing profile and
      clip are named only in tooltips.
    - The routing profile is a route glyph, not a word, so "Road" vs
      "Gravel" can't be read at a glance.
    - Phones now have a labelled mode chip for this.
14. **The empty state names a panel that doesn't exist.** It says "open the
    Generate panel". The bar it means is labelled "Endurance · 60min ·
    Road" with a sparkle icon, and nothing on screen says Generate.
15. **Small click targets:**
    - stats Save and Clear: 19 px tall;
    - chat chips: 23 px;
    - the elevation dock's collapse toggle: an 18 px strip with its
      chevron at the far right;
    - the closed chat's expand strip: 20 px wide.
16. **A rail tooltip covers its own panel's title.** Hovering Layers shows
    a "Layers" tooltip on top of the Layers panel's heading. Minor.

No unnamed buttons, clipped text or page-level scrolling turned up at any
size.

## Proposed layout

**Map first.**

- The canvas follows its box. A `ResizeObserver` on the map container
  calls `map.resize()`.
- Fit route pads for what's actually on top of the map: the top bar, the
  control column and any open card. Then the route lands in the free area,
  not under the stats.

**Top: one bar over the map, about 44 px.**

`[↶ ↷] [ROAD ▾] [⋯]  ……  25 mi · 2,008 ft · 2h 0m · comfort ✓  [SAVE]`

- **The mode chip** is the one from phones: Road / Gravel / … / Freehand.
- **The ⋯ menu** holds Reverse, Back to start, Out and back, Clip spurs,
  Traffic colours, Units and Clear route.
- **The stats** move onto the bar's right end. Comfort becomes a chip that
  opens the full check.
- **The hint** shows until the rider's first edit, then hides and stays
  hidden.
- **The persona** moves into the chat header, as on phones.

**Bottom: an elevation dock sized to the window.**

- The chart's height scales with the window, about 96–160 px.
- The climbs list goes beside the chart on wide windows, and behind a
  "Climbs (5)" toggle on narrow ones.
- Below about 760 px of window height, the dock starts collapsed to a
  28 px bar showing the phone's elevation sparkline and the climbing
  total.

**Right: the chat.**

- One chip row: quick edits when there's a route, examples when there
  isn't.
- Below about 1200 px wide, the chat starts closed, and rail panels float
  over the map instead of pushing it narrower.

**Map controls.**

- Zoom stays on desktop.
- The compass appears only when the map is rotated, as on phones.
- The road inspector opens to the left of the controls, never on them.

**Rail: fewer items, labelled.** Thirteen icons become six labelled items,
in a 64 px rail:

| New item | What it holds |
|---|---|
| Layers | layers |
| Plan | Search, Discover, Workout, Quick loop |
| Route | Waypoints, Cues, Days |
| Ride day | Weather, Fuel, Tire PSI |
| Road prefs | road preferences |
| Routes | save, load, import, export |

**Budget with this layout.**

| Window | Dock state | Map height | Today |
|---|---|---|---|
| 1536×730 | expanded (~170 px) | ≈ 497 px | 336 |
| 1536×730 | collapsed | ≈ 631 px | 336 |
| 1280×600 | starts collapsed | ≈ 501 px | 206 |


## Suggested order

**Phase 1: fixes, small and independent**

1. The map canvas follows its box (`ResizeObserver` → `map.resize()`).
2. The road inspector opens left of the map controls. The compass shows
   only when rotated, and the controls never go above the map's top edge.
3. The persona moves into the chat dock's header, which frees the
   top-right corner.
4. Overlays stay inside the map's region: clip them to it, and let the
   toolbar and stats card shrink with it.
5. The elevation chart uses the map's grade ramp (magenta, ink, cyan), so
   there's one gradient everywhere and no orange or red.
6. The chat shows one chip row, not two.
7. The empty-state copy matches what's on screen: label the generate bar,
   or name it the way it reads.
8. The `AppShell` nav no longer collides between 769 and 1079 px. This is
   app-wide, so it could ship on its own.

**Phase 2: layout**

9. The elevation dock is sized to the window. The climbs list moves beside
   the chart or behind a toggle. The dock starts collapsed on short
   windows, showing the sparkline.
10. One top bar replaces the column: undo and redo, the mode chip, the ⋯
    menu, inline stats with Save, and the comfort chip. The hint shows
    until the first edit.
11. Fit route pads for the overlays.
12. Narrow windows: the chat starts closed and rail panels float over the
    map.

**Phase 3: the rail and the targets**

13. The rail drops to six labelled items.
14. Targets reach at least 28 px: Save, chips, the dock toggle and the
    closed chat strip.

Phase 1's first item matters most on its own. It changes what every
desktop rider sees on every route, and it's a few lines.

## Notes for whoever builds it

- **The live-map checks.** `npm run check:map-gestures` already drives the
  desktop map at 1280×800. Run it after any change to the map's box, the
  controls or the overlays.
- **The canvas fix.** Observe the map's container element, not the window,
  and call `getMap().resize()`. `react-map-gl` 7.1 doesn't do this either.
- **Shared toolbar.** `EditToolbar` is shared with nothing on phones any
  more (phones use `MobileEditBar`). Its desktop replacement can reuse
  `MobileEditBar`'s mode chip and ⋯ menu. (Done: `EditToolbar` is deleted.)
- **The sparkline.** `ElevationSparkline.tsx`, from the phone peek, is the
  collapsed dock's sparkline.
- **What wasn't measured:**
  - the logged-in builder: the workout picker with planned sessions, saved
    routes and the logged-in header;
  - real road data: the comfort strip, quiet roads and bike lanes;
  - Mapbox's logo and attribution, which a real style draws in the map's
    bottom corners.
