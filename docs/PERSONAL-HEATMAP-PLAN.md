# Personal heatmap — plan (Phase 3 item 7)

**Status: PAUSED 2026-11-30.** The plan is approved, and the first piece of the work is done. The
rest is on hold until it's picked up again; resume at "Next" under Progress below.


## Context
The user picked the personal heatmap (`docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md` Phase 3 item 7): a
route-builder layer showing where the rider has ridden (or run), built from their own synced
activities, so they can plan something new. A community heatmap is out: the Strava and Garmin terms
forbid pooling data across users.

**User decisions:**
- **Ship behind a flag.** Build it behind `VITE_RIDE_HEATMAP` (default off) with Powered by
  Strava/Garmin badges. The user emails Garmin today (I draft the email) and turns the flag on after
  the 30-day notice the Garmin program requires for a new surface showing Garmin data.
- **Extra:** a "% new to you" figure for the current route. No time filter.

**What exists:**
- **Geometry:** `activities.map_summary_polyline` is the only geometry column (Google polyline,
  precision 5).
  - Strava rows carry Strava's sparse summary line.
  - Garmin, Wahoo, FIT upload and GPX rows carry a dense ~11 m simplified track.
  - COROS rows have no geometry, so they can't appear.
- **Filters:** `duplicate_of IS NULL`, `is_hidden` false/null, `trainer` / `type = 'VirtualRide'`
  for indoor rides, and sport via `api/utils/sportTypes.js` (`isCyclingActivityRow`,
  `isRunningActivityRow`).
- **Production size (read-only SQL, 2026-11-30):** ~41k activities with a polyline across ~60
  riders. The biggest rider has 2,330 polylines totalling **13 MB** (FIT polylines average 8.6 KB, up
  to 83 KB). That is far too much to send to the browser, so the server bins it.
- **Template:** `layers/FamiliarSegmentsLayer.tsx` (viewport bbox, 500 ms debounce, bbox-hash dedupe,
  `onLoadFailure` → `setOverlayError`).
- **Toggles:** `LayerToggles.tsx` (`LayerVisibilityState`, `familiarHint` guest copy),
  `DEFAULT_VISIBILITY` and the two `activeLayerCount` sums in `RouteBuilder2.tsx`.
- **Badges:** `PoweredByStrava` (`src/components/StravaBranding.jsx`) and `PoweredByGarmin`
  (`src/components/GarminBranding.jsx`), shown per provider the way `RecentRidesMap.jsx` does.
- **Palette:** `MAP_PALETTE`; no orange or red, so Mapbox's default heat ramp can't be used.

## Approach

### 1. Pure grid model — new `api/utils/rideHeat/grid.js` (used by the API and the browser)
- **Cells:** slippy-map tile indices at fixed levels.
  - **Levels:** `CELL_LEVELS = [19, 17, 15, 13]`, roughly 58 m, 230 m, 920 m and 3.7 km at 40°N.
  - **Conversion:** `lngLatToCell(lng, lat, z)` → `{x, y}`.
  - **By map zoom:** `levelForZoom(mapZoom)` picks ≥13 → 19, 11–13 → 17, 9–11 → 15, and below 9 → 13.
- **Rasterizing one activity:** `cellsForLine(coords, z)` walks each segment in steps of at most half
  a cell, so Strava's sparse lines don't skip cells. It returns the set of cells the line crosses; each
  activity counts at most once per cell.
- **Aggregating:** `aggregateActivities(rows)` → `{ key: { sport, z, x, y, rides, last_ridden } }`
  across all levels.
  - It decodes with the existing `api/utils/polylineDecode.js`, which returns `[lat, lng]`; convert to
    `[lng, lat]` once there.
- **Novelty:** `noveltyOf(routeCoords, riddenCells)` samples the route every 25 m.
  - A sample is "ridden" when its level-19 cell or one of the 8 cells around it has rides, which
    absorbs GPS offset and the sparse Strava lines.
  - It returns `{ new_pct, new_km, total_km }`.
- **Tests:** `grid.test.js` covers:
  - tile math against known tiles;
  - densifying a 1 km straight segment;
  - counting once per activity;
  - level by zoom;
  - novelty: a ridden road reads 0% new, a parallel road 300 m away reads 100% new, and a neighbour
    cell counts as ridden.

### 2. Migration `144_ride_heat.sql` (applied via Supabase, confirmed with read-only SQL)
- **`ride_heat_cells`:**
  - columns: `user_id → auth.users ON DELETE CASCADE`, `sport` (cycling|running), `z smallint`,
    `x int`, `y int`, `rides int`, `last_ridden date`;
  - primary key `(user_id, sport, z, x, y)`, which serves the bbox reads as x/y ranges.
- **`ride_heat_state`:**
  - columns: `user_id` (primary key), `built_count`, `built_through timestamptz` (the last
    `created_at` folded in), `cursor_created_at`, `cursor_id`, `status` (building|ready), `lease_until`,
    `version`, `updated_at`;
  - the lease stops two tabs from building at once.
- **Function `ride_heat_add(p_user uuid, p_rows jsonb)`:**
  - `INSERT … ON CONFLICT DO UPDATE SET rides = rides + excluded.rides, last_ridden =
    greatest(...)`, so increments never lose a count;
  - `SECURITY INVOKER`, `SET search_path = public`, execute revoked from anon and authenticated.
- **RLS:** on for both tables, nothing granted to anon or authenticated (API only).
- **Schema contract:** add the tables and function to the expectations (`scripts/lib/schemaExpectations.js`)
  if it counts functions; otherwise just the tables.

### 3. API — new `api/ride-heat.js`
- **Endpoint rules:**
  - Supabase singleton;
  - `requireAuth`;
  - `user_id` from the token only;
  - `rateLimitByUser`;
  - no Claude calls.
- **`build`:** brings the user's cells up to date, under a time budget of about 8 s per call.
  1. Counts qualifying activities (has a polyline, not a duplicate, not hidden, not indoor) and their
     latest `created_at`.
  2. **Already current:** if the count and latest time match the state → `ready`.
  3. **Incremental:** only new rows exist when `built_count + new rows == current count`. It folds in
     activities created after `built_through`.
  4. **Full rebuild:** any other difference means something was deleted, hidden or unhidden. It
     deletes the user's cells and rebuilds from a cursor ordered by `(created_at, id)`.
  - Activities are read in pages of 200, selecting only `id, created_at, type, sport_type, trainer,
    provider, start_date, map_summary_polyline`.
  - **Response:** `{ status: 'ready' | 'building', progress, providers: [...] }`, where `providers`
    drives the badges. The client calls again while `building`.
- **`cells`:** `{ bbox, zoom, sport }` → level-`levelForZoom` cells in the bbox (x/y ranges), at most
  25,000 rows, as `{ x, y, rides }` plus the level.
  - The client turns each cell into its center point. Big bboxes at low zoom read the coarse levels,
    so the row count stays bounded.
- **`novelty`:** `{ coords, sport }` with the route sampled client-side and capped at 4,000 points.
  - It reads level-19 cells in chunks of the route's bbox (at most ~10 km of route per chunk) and
    returns `noveltyOf`.
  - It answers `{ status: 'building' }` until the heat is ready.
- **Deletion and disconnect:** cells derive only from `activities`, so deleting activities triggers a
  rebuild on the next open.
  - Disconnecting a provider must not leave derived data behind. Add `clearRideHeat(userId)` (in
    `api/utils/rideHeat/store.js`), which deletes the cells and state.
  - Call it from the Strava disconnect and the Garmin disconnect/deregistration paths, plus Wahoo.
  - This is one fail-soft line each. For Garmin it supports compliance (data removal) and doesn't touch
    the sync path.
- **Tests:** `api/ride-heat.test.js` with the in-memory stub from `route-discovery.test.js`:
  - an incremental build;
  - a deletion forcing a rebuild;
  - the lease;
  - indoor, duplicate and hidden activities excluded;
  - a running-only filter;
  - the bbox read at a level;
  - novelty;
  - 401 for guests.

### 4. Client
- **Flag:** `src/utils/rideHeatFlag.ts` (`isRideHeatEnabled()` reads `VITE_RIDE_HEATMAP === 'true'`).
- **API calls:** `src/utils/rideHeatApi.ts`.
- **`src/hooks/route-builder/useRideHeat.ts`:**
  - when enabled, runs `build` (polling every 1.5 s while building, with a progress figure);
  - then fetches `cells` for the viewport bbox and zoom, debounced 500 ms, deduped by bbox+level, and
    sequence-guarded;
  - exposes `{ status, progress, points: GeoJSON, providers, error }`.
- **`src/hooks/route-builder/useRouteNovelty.ts`:**
  - only with the flag on, signed in and heat ready;
  - debounced 1.5 s on the route's `geometryKey`;
  - result `{ new_pct, new_km } | null`.
- **`layers/RideHeatLayer.tsx`:** a Mapbox `heatmap` layer.
  - **Weight:** `ln(1 + rides)`.
  - **Radius and intensity:** scaled by zoom.
  - **Colours:** transparent → cyan `#00C2FF` → ultramarine `#2B2BFF` → ink, with white for the peak
    in dark mode.
  - **Order:** placed under the route line with `beforeId`, like `BikeInfraLayer`.
- **Badges:** `RideHeatAttribution` shows `PoweredByStrava` / `PoweredByGarmin` in the map corner while
  the layer is on, from `providers`.
- **Toggle:** `LayerToggles` gets a "Your rides" row (key `rideHeat`).
  - Shown only when the flag is on.
  - Disabled for guests ("Sign in to see where you've ridden").
  - The row shows "Building… 40%" while building, and "No rides with GPS yet" when there are none.
- **RB2 wiring:**
  - `DEFAULT_VISIBILITY.rideHeat = false`;
  - both `activeLayerCount` sums;
  - an overlay error-copy key `ride_heat_failed`;
  - the layer's sport follows the builder's (`cycling`/`running`).
- **"% new to you":** shown in `StatsOverlay` as "38% new roads" (with "all ridden before" at 0%) when
  the novelty is known.
  - Not shown while building or for guests.
  - The copy says "about", with no absolutes.
- **Telemetry:** `ride_heat_built { activities, ms, rebuild }`, `ride_heat_shown`,
  `route_novelty { new_pct }`.
- **Tests:**
  - `RideHeatLayer.test.tsx` (mocked `react-map-gl`; builds the ramp with no orange or red hex);
  - `useRideHeat.test.ts` (build polling, bbox debounce, guest no-op);
  - `useRouteNovelty.test.ts`;
  - `LayerToggles` (row hidden when the flag is off, guest disabled);
  - `StatsOverlay` novelty line.

### 5. Docs and the Garmin notice (last commit)
- **`docs/garmin-heatmap-notice.md`:** the draft email to connect-support@developer.garmin.com. It
  covers:
  - what the surface shows (the rider's own activities as a density map in the route builder);
  - attribution;
  - that there is no cross-user aggregation;
  - the deletion behaviour;
  - the planned launch date.

  Add the surface to `docs/garmin-program-v2-compliance.md`.
- **Plan doc:** item 7 done (code), flag off pending the notice.
- **`CLAUDE.md`:** a short note covering:
  - the cells are derived from `activities` only and are never pooled across users;
  - `ride_heat_add` increments;
  - incremental vs rebuild by count;
  - disconnects call `clearRideHeat`;
  - the flag stays off until the Garmin notice period ends.
- **`.env.example`:** `VITE_RIDE_HEATMAP`.

## Progress (paused 2026-11-30)
- **Done:** `api/utils/rideHeat/grid.js` with 14 tests (commit `d593399`). A 200-activity FIT-sized
  page aggregates in ~0.5 s, well inside the 8 s build budget.
- **Applied:** migration `144_ride_heat.sql` is in production (2026-11-30). Read-only SQL confirmed:
  - both tables have RLS on and no anon/authenticated grants;
  - both primary keys are in place;
  - `ride_heat_add` is SECURITY INVOKER and executable by service_role only.

  `ride_heat_state` also has `target_count` and `providers text[]` (not listed above). The tables are
  **empty and unused**: no code reads or writes them yet. Leave them in place.
- **Next (not started):**
  1. `api/ride-heat.js` and `api/utils/rideHeat/store.js` (`clearRideHeat`), plus the disconnect calls
     and tests (§3).
  2. The client (§4).
  3. Docs and the Garmin notice draft (§5).
- **Before turning the flag on:** send Garmin the 30-day notice for a new surface showing Garmin data
  (`docs/garmin-program-v2-compliance.md`).

## Order of commits (each tested, pushed to `claude/great-davinci-0qza25`)
1. `grid.js` with tests.
2. Migration 144 (applied and confirmed), `api/ride-heat.js`, `clearRideHeat` plus the disconnect
   calls, with tests.
3. The client API, `useRideHeat`, `useRouteNovelty`, `RideHeatLayer`, attribution, toggle and stats
   line, with tests.
4. Docs and the Garmin notice draft, then full verification and a browser smoke test.

## Guardrails
- Own data only, never aggregated across users; RLS with no client grants.
- Supabase singleton; `user_id` from the token.
- No Garmin request is triggered (reads stored `activities` only).
- Garmin sync code is untouched apart from the fail-soft `clearRideHeat` call on disconnect.
- `[lng, lat]` and `_km` / `_m` naming.
- No orange or red, and no absolute claims in rider-facing copy.

## Verification
- Targeted Vitest per commit, then `npm run test:run`, `type-check`, `lint` (545-warning baseline) and
  `build`.
- Migration 144 confirmed with read-only SQL: tables, primary key, function, RLS, and no
  anon/authenticated grants.
- **Timing:** time `aggregateActivities` on a synthetic 13 MB set (the biggest rider's size), to
  confirm a 200-row page fits the 8 s budget.
- **Playwright smoke on the dev server, with `VITE_RIDE_HEATMAP=true` and the API mocked:**
  1. Turn on "Your rides" and see "Building… 40%" then ready.
  2. The heat layer is present in the map style, under the route.
  3. The Strava/Garmin badges show.
  4. Draw a route and see "% new roads" in the stats.
  5. As a guest the row is disabled.
