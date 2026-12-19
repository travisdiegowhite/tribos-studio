# Route Builder 2 — colour, the edit bar and the empty map (2026-12-19)

Three complaints about the desktop builder (`/ride/new`), and what was done
about each. The look was chosen from rendered mockups ("Measured", with the
tuned Light map); the mockups compared three looks on Light, tuned Light,
Outdoors and Dark.

1. Nothing stood out, and the sections ran together.
2. Clear route was hard to find (it was the last item of the ⋯ menu).
3. The "Build your first route" card stayed in the way until a line
   existed, so it sat on the map while the rider placed points.

The light map was also too hard to read, and on Dark some markers and the
black stats block disappeared.

## 1. Colour roles (`RB2_ROLE` in `components/brand.ts`)

Each fill has one job, so a section reads at a glance:

| Role | Where | Why |
|---|---|---|
| `rule` (2px ink) | between the rail, the map, the chat dock and the elevation dock | the sections are defined by lines, not shadows |
| `edge` (1px ink) | everything over the map: edit bar, summary, map buttons, scale bar | flat, and the edge holds controls apart from any basemap |
| `accent` (ultramarine) | the open rail item | where you are |
| `signal` (magenta) | Save while unsaved, Send, Generate, the NEW ROUTE tag | the next action |
| `highlight` (lime) | the coach chat header and the left bar on its replies | the coach |

Shadows on the builder's chrome are gone (design system: flat surfaces).

**Ink text stays white.** The builder's chrome is light in either colour
scheme, so its ink fills don't flip, and `RB2_ROLE.onInk` is a fixed white.
`--tribos-on-ink` turns near-black in dark mode, which would put black text
on the builder's black fills.

## 2. The edit bar (`MobileEditBar`, `variant="desktop"`)

- **No ⋯ menu on desktop.** In its place:
  - a labelled **Shape ▾** menu: reverse, back to start, out and back, clip
    a spur (`rb2-shape-*`);
  - a visible **Start over** button (`rb2-start-over`).
- **Units** moved to the foot of the Layers panel (`UnitsToggle`).
- **Colour by traffic** was a copy of the Layers switch; it's now only in
  Layers.
- **Phones keep the ⋯ menu.** Its clear item now reads "Start over"
  (`rb2-more-clear`).
- **The bar fits on one row** at 1280 px with the chat open (measured with
  a 16 mi route). A longer summary still wraps under the tools, as before.

### Start over and Undo

Clearing was always undoable: `useRouteHistory` watches the store and
snapshots every change, a clear included, so ⌘Z brought the route back.
Nothing said so, though. Now Start over shows **"Route cleared · Undo"**
(`RouteClearedToast`) for `CLEARED_TOAST_MS` (8 s):

- on desktop it sits under the edit bar, in the top bar's left column;
- on phones it sits under the edit row.

Undo calls `history.undo()` (line, waypoints, stats, name). It then puts
back what the history stack doesn't track, from a snapshot taken at the
clear (`CLEAR_RESTORE_KEYS` in `RouteBuilder2.tsx`): cues, the multi-day
split, the target, the attached workout and race, freehand. It also
restores the "saved" marker, so a saved route doesn't come back marked
unsaved. AI suggestion cards stay gone.

The offer ends once the rider places a point or a route arrives, since Undo
would then throw that away.

## 3. The empty map

- **The hand note** (`EmptyState`) replaces the card and is the screen's
  one "moment". It reads "click anywhere to start your route — or tell the
  coach what you're after →", and guests also get the no-account line and
  the /welcome link.
- **It leaves at the first waypoint,** not when a line exists.
- **With one point down**, `FirstPointHint` reads "START SET · click the
  next point".
- **Placement.** Both sit in the top bar's flow, centred between the two
  card columns (`rb2-map-prompt`), so they can't land on a card. Both let
  the pointer through.
- **Colour follows the basemap,** because the note is read against the
  map:
  - light maps: magenta `#C4007A` and ink with a white halo;
  - dark and satellite maps: `#FF6FCB` and white with a dark halo.
- **Phones.** They never showed the card; their bottom bar does the
  teaching.

## 4. The basemaps

### Light, tuned (`src/utils/tuneLightBasemap.ts`)

Applied in code at each `style.load`, and only when the loaded style is
Mapbox Light (by name or sprite). A basemap switch rebuilds the style, so
the tuning comes back with Light and never leaks onto Dark or Outdoors.
Rules key on Light's layer ids and types. A layer Mapbox renames is
skipped, each property is set in its own try/catch, and nothing is
fetched.

| What | Stock Light | Tuned |
|---|---|---|
| land (`background`) | near-white grey | `#F6F6F3` |
| `water` | grey | `#C4DBEA` |
| `waterway` | grey | `#A9CDE6` |
| `national-park` | grey | `#E1EDD8` |
| road casings `(road\|bridge\|tunnel)-*-case` | pale grey | minor `#D3D3DA`, primary/secondary/tertiary `#AEAEBB`, motorway/trunk `#8E8E9E` |
| labels with text | mid grey | `#3C3C4A`, places `#0A0A14`, white halo 1.25 |

Road fills, shields, exits and water labels are left alone.

**Not yet checked on real tiles.** The sandbox can't reach api.mapbox.com.
The screenshots used a stand-in style with Light's layer ids and name, so
the code path ran, but Mapbox's real Light may differ in ways the stand-in
didn't. Check a preview deploy at zoom 10–15 on Light; if a layer is off,
change its rule or its colour in `LIGHT_TUNING`.

### Dark and satellite maps

- **Waypoint markers** carry a 2px white ring (`MARKER_RING`). Ink markers
  were black on black.
- **The hover ✕** on a marker is white. It was ink on ink on every map.
- **Ink chrome over the map** gets a white edge (`onDarkMap`): the route
  summary, the Start over toast and the first-point hint.

## Tests and checks

- Unit tests:
  - `tuneLightBasemap.test.ts`;
  - `MapPrompts.test.tsx` (the note, the hint, the toast, units);
  - desktop cases in `MobileEditBar.test.tsx`;
  - Start over, Undo, the toast's end and the note's exit in
    `RouteBuilder2.test.tsx`.
- **`npm run check:map-gestures`:** 13/13 pass. `findLine` finds the route
  by its magenta. It skipped the UI above and below the map, but not beside
  it, so the now-magenta Send button joined "the line" and the
  next-click-after-a-reshape check clicked in the chat. The search now
  stops at the map canvas's left and right edges.
