# Route Builder 2 — mobile layout & UX audit (2026-12-08)

Prompted by a rider not realising they were in freehand mode on a phone: the
route drew as a straight line and nothing on screen said why. The audit looks
at the whole mobile layout of `src/pages/RouteBuilder2.tsx` (the `isMobile`
branch, `max-width: 768px`), not just that one control.

Method: the dev server rendered `/ride/new` as a guest in Playwright at
iPhone 13 (390×664 CSS px) and iPhone SE (320×568) with a route seeded into
the persisted store; element boxes were measured with
`getBoundingClientRect`. No Mapbox token was available, so the basemap is
blank in the captures, but every overlay is real. The rider's own
production screenshot matches.

## Status (2026-12-08): phases 1, 2 and 3 shipped

Measured the same way after the change, the map now has 444 px of 664
(67%) on an iPhone 13 and 348 px of 568 (61%) on an SE, up from 39% and 29%.
The page now ends at the app nav, and nothing scrolls.

Where the build differs from the proposal below:

- **The details tab is named Route**, not Details. The tabs are Build
  (Discover is a New/Discover switch in its header), Layers (a half-height
  sheet), Route, and Chat.
- **The peek row is 48 px**, with 48 px tabs under it, not one 64 px peek.
  The row shows the stats line, the route name (or the rider's target), and
  Save. Tapping it opens Route. The swipe handle lets a half sheet grow to
  full height and lets any sheet swipe down to close.
- **Zoom buttons are gone on phones** (pinch does it). That leaves Locate and
  Basemap, plus Fit route once there is a route and the compass once the map
  is rotated or tilted.
- **Phase 3 item 10 (the empty-state call to action)**: "Plan a route"
  opens Build. There is no search in the peek.
- **Phase 3 item 11 (the elevation sparkline)**: once the route has an
  elevation profile, a 16 px silhouette runs edge to edge under the stats
  row, start to finish, in ink on grey rather than the chart's grade colours.
  Tapping it opens Route. The peek is then 64 px, so the map has 428 px
  (64%) on an iPhone 13 and 332 px (58%) on an SE while it shows. With no
  profile (still loading, or no elevation data) the peek stays 48 px rather
  than holding an empty strip. The page sets the bar's height in the CSS
  variable `--rb2-mobile-bar`, and map overlays sit above it through
  `mobileBarBottom()`. Flat routes stay flat: the vertical scale never
  covers less than 60 m (`ElevationSparkline.tsx`).
- **Errors show as a compact notice above the bar**, inside the sheet's
  stack, instead of a floating toast, which covered the edit row.
- **Reshaping the line works on touch (2026-12-08).** A rider holds the line
  still for 0.4 s to pick it up, then drags. A swipe over the line still
  pans, a tap still inspects the road, and a second finger cancels. The
  phone hint says so, under a new dismissal key so riders who closed the
  first hint see it once. The same change fixed three desktop bugs found
  while testing on a live map:
  - dragging a waypoint started a line drag instead, so the point didn't
    move;
  - the click after a line drag was swallowed;
  - the map-controls box was an invisible dead zone beside the buttons.

Code: `MobileEditBar.tsx` (the top row), `MobileRoutePeek.tsx` (the peek
row), `ElevationSparkline.tsx`, `MobileControlSheet.tsx` (sheet sizes,
`parentId` sections, the notice slot, the bar height), and the mobile branch
of `RouteBuilder2.tsx`.

## The screen budget today

iPhone 13, a ride route on the map:

| Band | px | Source |
|---|---|---|
| App header | 60 | `AppShell` |
| Edit toolbar + persona row | 54 | `EditToolbar`, `PersonaDropdown` |
| Stats card | 164 (112 for a run) | `StatsOverlay` |
| Hint card | 48 | `ClickToPlaceHint` |
| App bottom nav | 64 | `AppShell` `MobileBottomNav` |
| **Map left over** | **≈ 262 (39%)** | |

On an iPhone SE the map gets ≈ 166 px (29%), and the six stacked map
controls (`MapControls`, ≈ 280 px tall) sit on top of that.

## Findings

### Broken

1. **The builder's tab strip is hidden under the app bottom nav.** The page is
   `height: calc(100dvh - 63px)`, which subtracts the header only.
   `MobileBottomNav` is `position: fixed`, 64 px tall, and covers the last
   64 px of the page, which is exactly where `MobileControlSheet` puts its
   53 px strip (measured: strip 608–661, nav 600–664). Build, Layers,
   Insights, Route, Discover and Coach are invisible unless the rider scrolls
   the whole page, which then slides the toolbar under the sticky header.
   That makes AI generation, location search, layers, save/load/export,
   elevation and the route chat all effectively unreachable on a phone. On an
   empty map a first-time visitor sees a blank map, a row of disabled icons
   and no way to start except tapping the map.
2. **Toolbar buttons are crushed to 18 px wide.** The toolbar sits in a
   `flex: 1 1 auto; minWidth: 0; overflowX: auto` box beside the persona
   dropdown, and `ToolbarButton` has no `flexShrink: 0`, so ten 38 px buttons
   shrink to 18×44 (MI to 15 px). The dividers disappear, icons touch,
   "TRAFFIC" is clipped to "TRAFF", and Clear is scrolled out of view. The
   recommended minimum touch target is 44×44.
3. **Freehand mode is nearly invisible.** The only signal is the pencil glyph,
   one 18 px icon among ten. In freehand the routing-profile menu also
   disappears (`onChangeProfile && snapEnabled`), the hint keeps the generic
   copy once a route exists, and the map draws the freehand line exactly like
   a snapped one (v1 dashed it; RB2 doesn't). `snapToRoads` is persisted and
   survives Clear, so one accidental tap turns every later route into
   straight lines.
4. **Coach sheet on small screens.** On an iPhone SE the open Coach sheet
   leaves about 25 px for messages; the coach-mode toggle, six quick-edit chips
   (two wrapped rows) and the input take the rest.
5. **Route sheet truncation.** On an iPhone SE: "SAV", "LOA", "EXPOR"; the
   stage-split segmented control clips "Hours/day"; the number input's
   steppers spill out of the field.

### Wasted space

6. **The persona dropdown takes 46% of the top row** (178 px) for a setting
   most riders change once. It squeezes the toolbar that riders actually use.
7. **The stats card spends a whole row on Save/Clear.** The name sits on one
   line, then Save/Clear sit right-aligned on a second, mostly empty, line.
   For a ride the QUIET ROADS / BIKE LANES row adds another 60 px, including
   while they still show placeholder dashes.
8. **The hint card is permanent** (48 px, two lines) and uses desktop words:
   "Click the map", "right-click a point to remove". On touch, removal is a
   long-press (`Map.tsx`), which the copy never mentions.
9. **Six map controls stacked down the right edge** (zoom in, zoom out,
   compass, fit route, locate, basemap). Pinch already zooms; the compass only
   matters when rotated.
10. **An open sheet covers the map completely** (fixed 58vh with no peek or
    half height). Layer toggles can't be seen taking effect until the sheet is
    closed.

### Duplicated / confusing

11. Clear appears twice (toolbar trash and stats card CLEAR); Save twice
    (stats card and Route tab); traffic stress three times (toolbar TRAFFIC,
    the QUIET ROADS cell and the Layers tab).
12. **Two "Coach" tabs stacked.** The sheet's route chat is labelled COACH
    directly above the app nav's Coach (the training coach page).
13. The **MI/KM units toggle** is a preference but takes a toolbar slot.
14. **Elevation only appears inside the Route tab**, so on a phone you can't
    see the profile and the map at the same time.

## Proposed layout

**Top: one 44 px row over the map.**
`[↶] [↷] [ROAD ▾] ………… [⋯]`
- A **labelled mode chip** merges the snap toggle and the routing-profile
  menu: Road / Gravel / Mountain / Commute / Walking (or Road & Path / Trail
  for a run) / **Freehand**. When freehand is on, the chip reads FREEHAND and
  is filled in signal magenta.
- **⋯ menu** with labelled 44 px rows: Reverse, Back to start, Out and back,
  Clip spurs, Traffic colours, Units, Clear route.
- **Persona** moves into the chat sheet's header, where it actually applies.

**Bottom: a peek sheet that sits above the app nav.**
- Peek (≈ 64 px): one line of stats (`32 mi · 2,008 ft · 2h 1m`) plus SAVE.
  With no route yet it becomes the call to action instead: "Plan a route"
  (opens Build) with search.
- Swipe or tap up to half height (map still visible: Layers, Details) or full
  height (Build form, Chat).
- Fewer tabs: **Build** (with Discover inside), **Layers**, **Details**
  (Insights, elevation, cues, split, save/export), **Chat** (renamed so it
  can't be confused with the app's Coach).

**On the map:** the freehand line is dashed. Controls are trimmed to zoom +
locate, and the compass appears only when the map is rotated. Hints are touch
worded and shown once, then dismissed. Freehand stays announced for as long
as it's on, and Clear turns it back off.

Budget with this layout: 60 header + 52 top row + 64 peek + 64 nav = 240 px,
leaving **≈ 424 px (64%) on an iPhone 13** and ≈ 328 px (58%) on an SE,
against 39% and 29% today.

## Suggested order

**Phase 1: fixes, small and independent**
1. Lift `MobileControlSheet` above the app nav: subtract the nav (64 px +
   `env(safe-area-inset-bottom)`) from the page height, or offset the sheet.
2. `flexShrink: 0` on toolbar buttons (and give the profile menu target the
   same 44 px).
3. Freehand visibility: hint copy while freehand is on, a dashed line, and
   Clear resets `snapToRoads` (in `CLEARED_ROUTE`).
4. Touch wording for hints (tap / long-press).
5. Chat sheet: one horizontally scrolling chip row on small screens; Route
   sheet: icon-first action buttons and a scrolling segmented control.

Fix 1 alone gives the map *less* room (it surfaces the 53 px strip), which is
why phase 2 matters.

**Phase 2: layout**
6. Top row: mode chip + ⋯ menu; persona into the chat sheet.
7. Stats into the bottom peek; delete the duplicate Clear/Save.
8. Sheet heights (peek / half / full) and the tab merge (6 → 4).
9. Map controls trimmed.

**Phase 3: first run and glanceability**
10. Empty-state peek: "Plan a route" call to action.
11. Elevation sparkline in the peek when a route exists.

## Notes for whoever builds it

- `AppShell`'s mobile nav has no in-page alternative: the avatar menu holds
  Settings, Community and so on, not Ride/Today/Train/Coach/Garage. So hiding
  the app nav on the builder (a full-screen tool mode) would need a
  navigation replacement. This audit keeps the nav and stacks the builder
  above it.
- The mobile tab set is assembled in `RouteBuilder2.tsx` (`mobileTabs`); the
  desktop rail in the same file shares most panels, so a tab merge is mostly
  moving nodes.
- `EditToolbar` is shared with desktop. Keep the desktop toolbar as is and
  give the mobile branch its own compact variant, rather than changing both.
