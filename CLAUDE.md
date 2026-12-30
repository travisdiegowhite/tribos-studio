# Claude Code Project Guidelines

## Project Overview

**tribos.studio** is a production cycling and running training platform (SaaS) built with React 19, Vite, Supabase, and Vercel serverless functions. It provides AI-powered route building, training plan management, multi-provider activity sync (Strava, Garmin, Wahoo), community features, and gear tracking.

## Metrics Rollout — FROZEN

The canonical Tribos metrics specification lives at `docs/TRIBOS_METRICS_SPECIFICATION.md`. Historical rollout context is in `docs/METRICS_ROLLOUT_STATUS.md` and `docs/METRICS_ROLLOUT_REMAINING.md`. **The current policy lives in `docs/METRICS_ROLLOUT_FREEZE.md` and overrides anything those docs imply about future cut-over PRs.**

Four amendments apply on top of the spec (D1, D2 and D4 from Part A implementation, D5 from multisport phase 1):

- **(D1) `rss_source` has 6 tiers, not 4**: `device`, `power`, `kilojoules`, `hr`, `rpe`, `inferred`.
- **(D2) Confidence values are calibrated**: `device` 0.95 / `power` 0.95 / `kJ-with-FTP` 0.75 / `kJ-no-FTP` 0.50 / `hr` 0.65 / `inferred` 0.40.
- **(D4) Terrain multiplier applies only to `kJ` and `inferred` tiers**, not all tiers.
- **(D5) Run load uses the athlete's thresholds** (`api/utils/runLoad.js`, 2026-10): `power` also means threshold-pace rTSS for runs (0.75 entered pace / 0.65 estimated), `hr` means hrTSS vs LTHR (0.65 / 0.55 estimated), and the old fixed-band run heuristic is `inferred` at 0.40. Still six tiers. `training_load_daily` carries a per-sport split (`{rss,tfi,afi}_{cycling,running,other}`, migration 133) that sums to the combined columns. Details in `docs/METRICS_ROLLOUT_FREEZE.md`.

### The B0–B10 rename is frozen — do not resume it

The TSS→RSS / CTL→TFI / ATL→AFI / TSB→FormScore / NP→EP / IF→RI rename
shipped through B10 (canonical columns added by migrations 069–073, the
`training_load_daily` cut-over completed in B3/B4 with migration 071's drop).
Everything beyond that is **abandoned**, not deferred. See
`docs/METRICS_ROLLOUT_FREEZE.md` for the full rationale and rules.

Practical implications:

- **Migrations `074`–`080` will not run.** Their DROP blocks stay commented
  out indefinitely. Legacy columns (`tss`, `ctl`, `atl`, `tsb`,
  `normalized_power`, `intensity_factor`, `weekly_tss_estimate`, etc.)
  coexist with their canonical twins as the long-term schema. Do NOT
  uncomment a DROP block.
- **No more reader cut-over PRs.** The `canonical ?? legacy` fallback
  pattern is the steady state. The reader audits in
  `docs/METRICS_ROLLOUT_REMAINING.md` §1a–§1f are not a roadmap.
- **Internal JS identifiers stay legacy.** Variable names like `ctl`,
  `atl`, `tsb`, `tss` inside `src/utils/trainingPlans.ts`,
  `src/lib/training/tsb-projection.ts`, etc. are off-limits for renames.
  The spec §7 grep checklist (`grep -ri "\.tss\b\|\.ctl\b..." src/`
  must be zero) **no longer applies**.

Code added or modified under `api/` and `src/` should:
- **Read canonical-first with legacy fallback** (`activity.rss ?? activity.tss`).
- **Dual-write both columns when mutating a row.** This is stricter than
  the previous "write canonical only" guidance — it eliminates the
  sequencing bugs that caused the `target_rss` and `plan_deviations`
  outages. New writers populate canonical AND legacy on insert/update.
- Never add a canonical-only reader without the legacy in the SELECT
  list or a JS fallback — that's the failure mode that landed
  `target_rss` in production with no column.
- Treat the rename as complete-but-abandoned. Do not "finish" stranded
  pieces opportunistically; if a real bug needs a real fix, scope it
  and ask for approval.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 19, React Router 7, Mantine UI 8, Zustand 5 |
| **Build** | Vite 6, TypeScript (gradual migration from JS) |
| **Backend** | Vercel serverless functions (`/api` directory) |
| **Database** | Supabase (PostgreSQL + Auth + RLS) |
| **Maps** | Mapbox GL, Stadia Maps (Valhalla routing), Turf.js |
| **AI** | Anthropic Claude API (`@anthropic-ai/sdk`) |
| **Testing** | Vitest 4, Testing Library, jsdom |
| **Monitoring** | Sentry (errors), PostHog (analytics), Vercel Analytics |
| **Email** | Resend |
| **PWA** | vite-plugin-pwa with workbox |

**Node requirement**: `>=20.0.0`

## Commands

```bash
npm run dev          # Start Vite dev server on port 3000
npm run build        # Production build to dist/
npm run preview      # Preview production build
npm run lint         # ESLint on src/ (.js, .jsx)
npm run test         # Vitest in watch mode
npm run test:run     # Vitest single run
npm run test:coverage # Vitest with v8 coverage
npm run type-check   # TypeScript type checking (tsc --noEmit)
npm run dev:vercel   # Local dev with Vercel CLI (for API routes)
npm run check:map-gestures # RB2 map taps, drags and holds on a live map (docs/map-gesture-checks.md)
```

**To test API serverless functions locally**, use `npm run dev:vercel` (requires Vercel CLI).

## Project Structure

```
tribos-studio/
├── api/                    # Vercel serverless functions (36 endpoints)
│   ├── utils/              # Shared API utilities (CORS, rate limiting, parsers)
│   │   └── garmin/         # Garmin-specific utilities (6+ modules with tests)
│   ├── coach.js            # AI coaching endpoint
│   ├── claude-routes.js    # Claude AI route generation
│   ├── admin.js            # Admin operations
│   ├── email.js            # Email via Resend
│   ├── strava-*.js         # Strava auth, webhook, activities
│   ├── garmin-*.js         # Garmin auth, webhook, activities, tokens
│   ├── wahoo-*.js          # Wahoo auth, webhook
│   └── ...                 # Routes, weather, elevation, fuel, etc.
├── cloudflare-workers/     # Garmin webhook proxy (store-and-respond)
│   └── garmin-webhook/     # Thin HMAC-verified event store
├── database/               # 50 SQL migration files (numbered chronologically)
├── scripts/                # Utility scripts (seed, backfill, validate)
├── src/
│   ├── App.jsx             # Router config, providers, route definitions
│   ├── main.jsx            # Entry point
│   ├── theme.js            # Mantine theme + design tokens (18KB)
│   ├── components/         # 100+ components organized by feature
│   │   ├── RouteBuilder/   # Route building UI components
│   │   ├── activation/     # Onboarding guides
│   │   ├── admin/          # Admin dashboard widgets
│   │   ├── coach/          # AI coach command bar + response area
│   │   ├── community/      # Cafe, discussions, check-ins
│   │   ├── conversations/  # Conversation thread UI
│   │   ├── fueling/        # Nutrition planning cards
│   │   ├── gear/           # Gear/component tracking
│   │   ├── landing/        # Marketing landing page sections
│   │   ├── planner/        # Training planner (TypeScript)
│   │   ├── settings/       # Settings sub-components
│   │   ├── training/       # Training plan cards, filters
│   │   └── ui/             # Shared UI primitives (badges, buttons)
│   ├── contexts/           # React Context providers
│   │   ├── AuthContext.jsx  # Auth state + methods (CRITICAL)
│   │   └── UserPreferencesContext.jsx
│   ├── hooks/              # Custom React hooks (14 major hooks)
│   │   ├── useTrainingPlan.ts  # Training plan management (35KB)
│   │   ├── useActivation.ts    # Onboarding step tracking
│   │   ├── useGear.ts          # Gear CRUD
│   │   ├── useCommunity.ts     # Community pod management
│   │   ├── useRouteManipulation.js  # Route editing, snap-to-road
│   │   └── ...
│   ├── stores/             # Zustand state management
│   │   ├── routeBuilderStore.js     # Route builder (persisted to localStorage)
│   │   └── trainingPlannerStore.ts  # Training planner (drag-and-drop state)
│   ├── services/           # Business logic services
│   ├── lib/                # Library initialization
│   │   ├── supabase.js     # Supabase client (validates anon key role)
│   │   └── sentry.js       # Sentry error tracking
│   ├── utils/              # 59 utility modules (831KB)
│   │   ├── aiRouteGenerator.js      # Claude AI + routing engine (112KB)
│   │   ├── claudeRouteService.js    # Claude API wrapper (18KB)
│   │   ├── directions.js            # Multi-provider routing abstraction
│   │   ├── rideAnalysis.js          # Activity analysis (power, intensity)
│   │   ├── stravaService.js         # Strava API wrapper
│   │   ├── garminService.js         # Garmin API wrapper
│   │   └── ...
│   ├── data/               # Static data (templates, workout libraries)
│   │   ├── trainingPlanTemplates.ts  # 93KB of plan definitions
│   │   ├── workoutLibrary.ts         # 84KB of workout definitions
│   │   ├── runningPlanTemplates.ts
│   │   └── runningWorkoutLibrary.ts
│   ├── types/              # TypeScript type definitions
│   │   ├── database.ts     # Database table types
│   │   ├── training.ts     # Training domain types
│   │   ├── planner.ts      # Planner domain types
│   │   └── index.ts        # Re-exports
│   ├── styles/global.css   # Global styles
│   └── test/setup.ts       # Vitest setup (Supabase mocks, browser API stubs)
├── docs/                   # Project documentation
├── OLD/                    # Deprecated/archived code
├── vercel.json             # Deployment config + cron jobs
├── vite.config.js          # Build config + PWA + chunk splitting
├── vitest.config.ts        # Test config
└── tsconfig.json           # TypeScript config with path aliases
```

## Architecture

### Frontend Rendering
Single-page app with client-side routing. `ProtectedRoute` redirects unauthenticated users to `/auth`; `PublicRoute` redirects authenticated users to `/dashboard`.

### State Management
- **Zustand stores** — Large shared state (route builder, training planner) with localStorage persistence
- **React Context** — Auth state (global), user preferences
- **Component state** — Temporary UI state via `useState`

### API Layer
Vercel serverless functions in `/api`. Each file exports a default handler. Backend uses `SUPABASE_SERVICE_KEY` (service role, server-only). Frontend uses `VITE_SUPABASE_ANON_KEY` (anon role, exposed to browser).

### Cron Jobs (vercel.json)

`vercel.json` is the source of truth; this table is kept in step with it. It
listed three of them with two wrong cadences until 2026-08-30 — both claimed
"every minute", which also contradicted the connection-hygiene rule below that
no cron may run more often than every 5 minutes. Nothing runs every minute.

| Schedule | Path | What it does |
|---|---|---|
| `*/5 * * * *` | `garmin-webhook-process` | drain queued Garmin events |
| `*/5 * * * *` | `coros-webhook-process` | drain queued COROS events |
| `*/5 * * * *` | `cron/welcome-email` | send queued welcome emails |
| `*/10 * * * *` | `proactive-insights-process` | generate user insights |
| `30 * * * *` | `garmin-health-monitor` | Garmin SLI/SLO checks |
| `45 * * * *` | `strava-health-monitor` | Strava SLI/SLO checks |
| `15 * * * *` | `brouter-health-monitor` | self-hosted BRouter reachability + latency |
| `0 * * * *` | `workout-preview-cron` | tomorrow's session push |
| `0 */6 * * *` | `garmin-token-maintenance` | refresh Garmin tokens |
| `0 */6 * * *` | `coros-token-maintenance` | refresh COROS tokens |
| `0 2 * * *` | `recompute-user-tau?action=recompute-all` | adaptive EWMA taus |
| `30 2 * * *` | `training-load-daily?action=rollforward` | daily load rollforward |
| `0 3 * * *` | `database-cleanup` | prune stale rows |
| `0 10 * * *` | `cron/activation-nudge` | onboarding nudges |
| `0 12 * * *` | `coach-correction-trigger` | coach correction sweep |
| `0 3 * * 1` | `fitness-snapshots?action=compute-weekly` | weekly snapshots |
| `0 4 * * 1` | `evidence-weekly?action=compute-weekly` | weekly evidence rollup |
| `0 5 * * 1` | `event-catalog-refresh` | re-check projected gravel and running event dates on the web (`docs/event-catalog.md`) |

### TypeScript Migration
The codebase is **gradually migrating from JavaScript to TypeScript**. New code should prefer TypeScript (`.ts`/`.tsx`) but JS files are accepted. `allowJs: true` and `checkJs: false` are set in tsconfig. Path aliases available: `@/*`, `@/types/*`, `@/components/*`, `@/utils/*`, `@/data/*`.

## Key Routes

| Path | Page | Access |
|------|------|--------|
| `/` | Landing | Public (redirects to dashboard if authenticated) |
| `/auth` | Login/Signup | Public |
| `/auth/callback` | Email confirmation handler | Public |
| `/dashboard` | Main dashboard | Protected |
| `/routes/new` | Route builder | Protected |
| `/routes/:routeId` | Edit existing route | Protected |
| `/train` | Training: Calendar · Season · Coach · Progress · Rides · Find an event (`?tab=`; old tab names redirect via `src/components/train/trainTabs.ts`) | Protected |
| `/planner`, `/training`, `/progress` | Redirects into `/train` (`/progress` → `?tab=progress`) | Protected |
| `/coach` | Coach: full conversation; the coach can show charts and maps (`src/features/coach-chat/`, `docs/coach-page.md`) | Protected |
| `/community` | Community (pods, cafe) | Protected |
| `/events/:eventId` | Race page: who's going, meetups, race threads (`docs/race-meetups.md`). Logged out → invite gate (name, date, going count only) | Open |
| `/gear` | Gear tracking | Protected |
| `/settings` | User settings | Protected |
| `/admin` | Admin panel | Protected |
| `/oauth/strava/callback` | Strava OAuth | Public |
| `/oauth/garmin/callback` | Garmin OAuth | Public |
| `/oauth/google/callback` | Google Calendar OAuth | Public |
| `/wahoo/callback` | Wahoo OAuth | Public |

## Testing

- **Framework**: Vitest with jsdom environment
- **Test files**: `src/**/*.{test,spec}.{js,jsx,ts,tsx}` and `api/**/*.{test,spec}.{js,ts}`
- **Setup**: `src/test/setup.ts` — mocks Supabase client, `matchMedia`, `ResizeObserver`, `IntersectionObserver`
- **Coverage**: v8 provider, HTML reporter
- **Mock env vars**: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set in vitest config
- Excludes `node_modules` and `OLD` directories

Run all tests: `npm run test:run`

## Design System

Mantine UI 8 with a custom theme in `src/theme.js` and tokens in `src/styles/global.css`. Design language: **Podium palette on the zine layout, black ink**: white paper, near-black ink, three bright hues, one ultramarine accent, condensed capitals and zine moments. The direction, token table and rollout are in `docs/DESIGN-OVERHAUL-PLAN-2026-09.md`; the canvas boards `InkZine-*` ("Black ink, blue accent") are the visual reference. The old TB-001 spec (`docs/TRIBOS-DESIGN-SYSTEM.md`) is superseded.

- **Roles, not hues.** Use these role variables in new code:
  - `--color-ink` (near-black `#0A0A14`) is for text, lines and primary actions.
  - `--color-accent` (ultramarine `#2B2BFF`) is used sparingly: the active nav tab, endurance sessions, the done tick. Mantine `color="blue"` / `"indigo"` map to it. Don't spread it to text or borders — the full-blue version was too loud.
  - `--color-signal` (magenta `#FF3DB8`) is for effort, CTAs, stamps and hand notes. It is a fill; use `--color-signal-text` (`#C4007A`) for text.
  - `--color-done` (`#2B2BFF`) always comes with the hand-drawn tick.
  - `--color-easy` (`#006DA8` text; cyan `#00C2FF` fills and chart bars) is for recovery and "planned".
  - `--color-highlight` (lime `#B6F500`) is for overprints and the coach block, never text.
  - The legacy `--color-teal/orange/gold/coral` and `--tribos-*` names still resolve to the matching role (`--color-orange` is signal *text*). Mantine `color="teal|orange|gold|green|coral|red|blue"` props map to the same ramps, and their text shades are deepened in `global.css` so they stay readable.
  - **No orange or red anywhere.** That keeps tribos clear of Strava, Zwift and TrainerRoad.
- **Type.**
  - **Tribos Display** (self-hosted Archivo at 62% width) is for headings, weight 900, in capitals, and for stamps (`.tribos-stamp`).
  - **Archivo** is the UI and body face.
  - **Courier Prime** is for numbers, logs and the coach's voice.
  - **Covered By Your Grace** is only for hand notes (`.tribos-hand`).
- **Surfaces.** Page `#FFFFFF`, sheets `#F3F3F6`, rules `#D6D6E0`. Flat, `borderRadius: 0`, **no shadows** and no gradients (`variant="gradient"` renders flat). Hierarchy comes from rules and type.
- **Dark mode.** The page is `#0A0A14` and text is white, with magenta, cyan and lime accents. Text on filled buttons and badges comes from `--tribos-on-{ink,signal,done,easy,highlight,stamp}` via the theme's `variantColorResolver`. Don't hard-code `#fff` on a colored fill.
- **Moments.** Stamps, tape and marker notes are for moments only: one per app screen, two on the landing page.
- **Maps.** The basemap follows the colour scheme (`getBaseMapStyle()` → Mapbox `light-v11` / `dark-v11`; the route builders default to Light). The route line is magenta with a white casing, and the selection highlight is lime. Start markers use the blue accent and end markers use ink. The colours live in `src/utils/mapPalette.ts`; route zone colours are in `src/components/ui/zoneColors.js`. Gradient, surface, traffic-stress and wind overlays use the same hues, with no orange or red.

## External Integrations

| Service | Purpose | Key Files |
|---------|---------|-----------|
| **Supabase** | Database, auth, RLS | `src/lib/supabase.js`, all API routes |
| **Strava** | Activity sync (OAuth 2.0) | `api/strava-*.js`, `src/utils/stravaService.js` |
| **Garmin** | Activity sync (OAuth 1.0a) | `api/garmin-*.js`, Cloudflare worker, `src/utils/garminService.js` |
| **Wahoo** | Activity sync (OAuth 2.0) | `api/wahoo-*.js`, `src/utils/wahooService.js` |
| **Google Calendar** | Event scheduling (OAuth 2.0) | `api/google-calendar-auth.js`, `src/utils/googleCalendarService.js` |
| **Claude AI** | Route generation, coaching | `api/coach.js`, `api/claude-routes.js`, `src/utils/claudeRouteService.js` |
| **Stadia Maps** | Bike-optimized routing (Valhalla) | `src/utils/stadiaMapsRouter.js` |
| **Mapbox** | Maps, geocoding | `src/utils/directions.js`, `mapbox-gl` |
| **Sentry** | Error tracking | `src/lib/sentry.js` |
| **PostHog** | Product analytics | `src/main.jsx` |
| **Resend** | Transactional email | `api/email.js` |
| **OpenWeatherMap** | Weather data | `api/weather.js` |

## Environment Variables

Frontend vars use `VITE_` prefix (exposed to browser). Backend vars have no prefix (server-only, used in `/api`).

**Critical security rule**: `VITE_SUPABASE_ANON_KEY` must be the "anon" role key. Never expose `SUPABASE_SERVICE_KEY` to the frontend. The Supabase client in `src/lib/supabase.js` validates this at initialization.

See `.env.example` for the full list of required variables.

## Database Migrations

SQL migrations live in `/database/`, numbered chronologically (001–044+). Key tables cover:

- Activities (Strava, Garmin, Wahoo)
- Training plans, templates, and planned workouts
- User profiles, preferences, and availability
- Routes and route analysis
- Conversation threads (AI coach)
- Community pods and cafe discussions
- Gear and component tracking
- Fitness snapshots and activation tracking
- Fueling and cross-training

### Migrations are applied by hand — check before assuming a table exists

Migrations in `/database/migrations` are numbered but there is no runner and no
tracking table, so "committed" and "applied" are different states. Two
migrations sat committed-but-unapplied for months and both failed silently:

| Migration | Table | How it presented |
|---|---|---|
| 106 (2026-08-03) | `fitness_evidence_weekly` | the weekly `evidence-weekly` cron caught every per-athlete error and still returned 200, so it went green for a month writing nothing |
| 054 | `fitness_summaries` | `api/fitness-summary.js` discarded the cache read error, so a broken cache looked exactly like an empty one and every request paid for a fresh Claude Haiku call |
| 099 (2026-06-12) | Storage bucket `garmin-fit` | the migration said to create the bucket by hand in the dashboard; nobody did, and the FIT upload in `fitParser.js` only warns on failure, so FIT retention was off for ~3 months with every row's `fit_storage_path` NULL. Created 2026-09-04 by migration 121 |

| 105 (2026-07) | the seven `forum_*` tables | found by a table-by-table check on 2026-12-05; `useForum.ts` and `useForumNotifications.ts` had been reading tables that did not exist. Applied that day; it also created blank `user_profiles` rows for 29 users who had none |
| 124 (2026-09-10) | `provider_gear` + the one-bike-per-Strava-id unique index | same check; `api/gear.js` reads the cache. No duplicate Strava gear ids blocked the index. Applied 2026-12-05 |

The first two were applied 2026-09-02, the bucket 2026-09-04. **`npm run audit:schema`** (needs
`SUPABASE_URL` + `SUPABASE_SERVICE_KEY`) checks every migration-created table
against the real database and is the only thing that catches this class of
bug — tests, types and the Vercel dashboard all miss it by construction. Run it
when a feature mysteriously does nothing. It checks tables only; a Storage
bucket a migration merely *describes* (like 099's) is not covered, so a
migration that needs a bucket should create it in SQL (see 121). Its CI-side companion,
`api/utils/schemaContract.test.js`, checks the cheaper half (code referencing a
table no migration creates) and needs no credentials.

When adding a migration, apply it and confirm with `audit:schema`.

### Evidence-engine history starts 2026-09-07 — the gap is deliberate

`fitness_evidence_weekly` has no rows before the first cron run after its table
was created. The backfill (`npm run backfill:evidence`) was **written and
deliberately not run** — see the decision note in
`scripts/backfill-evidence.mjs`. Do not treat the gap as a bug or backfill it
to "tidy up"; every verdict derives from `activities`, so history stays
reconstructible if it is ever actually wanted.

### Orphaned tables from rolled-back features — ignore, do not query

Migrations `081` and `082` ran in production before PRs #675–#681 were reverted
(2026-04-22). The tables they created have **no corresponding code** and receive
no reads or writes. Do not add new code that references them.

| Table | Created by | What it was |
|-------|-----------|-------------|
| `today_hero_paragraphs` | migration 081 | Cache for the AI-generated dashboard hero paragraph |
| `far_daily` | migration 082 | Daily FAR (Fitness Acquisition Rate) metric rows |

If these features are eventually re-implemented, the migrations do not need to
be re-run — the tables are already there. If they are permanently abandoned,
drop both tables (they have no foreign-key dependents; order doesn't matter):

```sql
DROP TABLE IF EXISTS today_hero_paragraphs;
DROP TABLE IF EXISTS far_daily;
```

Do not drop them without explicit approval — the same "wait and watch" policy
that governs legacy column drops applies here.

### Route Builder 2.0 is canonical — the gate is fully removed

The Route Builder 2.0 / routing-first Today rollout originally used a two-layer
gate (env kill-switch `VITE_ROUTE_BUILDER_V2_ENABLED` + per-user cohort column
`user_profiles.route_builder_v2_enabled`, added by migration 090, defaulted TRUE
by migration 100). **The gate is now gone entirely.** RB2 is the one and only
route builder:

- **`/ride/new` and `/ride/:routeId` render `RouteBuilder2`** (RB2). The legacy
  v1 `RouteBuilder.jsx` has been retired and **`/ride/new/classic`** redirects
  to `/ride/new` (preserving query parameters). `/route-builder-2[/:routeId]`
  still render RB2 as working aliases.
- `useRouteBuilderV2Access` and `RouteBuilderV2Guard` were **deleted**; the
  `VITE_ROUTE_BUILDER_V2_ENABLED` env flag was **removed** (no longer read). There
  is no per-user or env gate anymore.
- **`/today` renders the Training-Arc `TodaySpine`** (`src/views/today-spine/`,
  flipped 2026-07). The routing-first glance (`TodayEntry` → `TodayGlance`) is
  kept as a fallback at `/today/glance`; `/today/spine` remains a working alias
  for the Spine. The old `src/views/today/TodayView.tsx` was deleted in the
  2026-08 purge; only `src/views/today/athleteMetrics.ts` and `shared/` remain.
- The admin per-user toggle is gone (UI + service + `api/admin.js` action).

**RB2 builds runs too (multisport phase 2).** The store carries `sport`
(`cycling | running`); `run` / `trail_run` are the run route profiles, and
`src/utils/runProfiles.js` is the only place that says which profiles are runs.
An unknown profile used to become a road-bike route (or Mapbox *driving*) at
every routing layer, so each layer has an explicit run branch: Stadia
`pedestrian` costing → Mapbox `walking` (`smartRunningRouter.js`, reached through
`getSmartCyclingRoute`). No BRouter, bike alternates, traffic stress or
ride-history patterns for a run, and run speed comes from threshold pace
(`useRunPace`), never the ride-built speed profile. Saved routes store
`routes.sport` (migration 135, written through `api/utils/optionalColumn.js`)
and the run profile in `surface_type`.

**Routes are rides unless the rider picks Run (2026-12).** Run mode lasts for
the browser tab it was chosen in (`RUN_SESSION_KEY` in sessionStorage, set by
`setSport` / `setRouteProfile`). A new visit rehydrates as a ride and drops an
unsaved run route left in localStorage; the server draft restores only into
the builder's current sport (`useDraftAutosave`), since a run draft used to
flip every fresh visit to Run. Saved runs still reopen as runs, and
`?sport=running` or an attached run workout still pick Run. In the chat, a
ride ask ("4 hour ride", "bike") while on Run switches to cycling and builds
it (`RIDE_ASK_PATTERN` in `submitChatMessage.ts`) rather than the coach asking
which sport.

The `route_builder_v2_enabled` column is kept in the DB (and in
`src/types/database.ts`, since it still exists) under the "wait and watch" policy
— **do not add new readers/writers and do not drop it without explicit approval.**

**Sharing and embeds (2026-11).** `routes.visibility` is
`private | friends | public | unlisted` (migration 140). `unlisted` keeps
`is_private = true`, so legacy readers that only check that flag treat it as
private. `isSharedRoute` / `SHAREABLE_VISIBILITY` in `api/routes.js` decide
what `get_public_route` serves (public or unlisted); use them rather than
comparing strings. `/r/:id` is the share page and `/r/:id/embed` its
chrome-less iframe variant (noindex). `api/oembed.js` answers oEmbed for those
URLs (tribos hosts only). Embedding works because production sends no
`X-Frame-Options` or `frame-ancestors`. If a security header is added, exempt
`/r/*/embed` or embeds break.

**POIs (`src/utils/routePOIService.js`).** Categories flagged `areas: true`
(lodging, camping, groceries) query Overpass `nwr` with `out center`, so a
hotel mapped as a building counts. Their ids are `way/123`-style, so they stay
unique. Lodging and camping search 2 km off the route; others search
`DEFAULT_CORRIDOR_KM` (0.5). Adding a category means updating the mirrored
lists too: the `POILayer` union and `EMPTY_POIS` (`useRouteAnalysis.ts`),
`POI_LAYERS` (`LayerToggles.tsx`) and the icon maps.

**"Why this road" and rider corrections (Phase 3, 2026-11).** A click on the
route line inspects (a press that moves under 8 px; a drag still reshapes),
as do a plain click on the elevation chart and a comfort-strip stretch.
On touch (`Map.tsx`, 2026-12) a tap inspects, a swipe pans, and holding the
line still for `LINE_HOLD_MS` picks it up to reshape. A press that starts on
a waypoint marker is the marker's. A click after a drag is suppressed for
`TRAILING_CLICK_MS` only; Mapbox fires no click after a press that moved, so
a "swallow the next click" flag ate the rider's next real click.
`npm run check:map-gestures` drives these gestures on a live map in
Chromium (`docs/map-gesture-checks.md`); run it after changing them, since
the unit tests mock the map.
`src/utils/roadInspection.ts` builds the stretches from the same classifier
as the comfort check; keep it that way so the card and the strip agree.
It merges consecutive BRouter pieces whose card facts match
(`stretchFactsKey`), but never two real OSM ways (corrections match those by
id). Read a speed limit through `maxspeedForTags`, which handles
`maxspeed:forward/backward`, never `tags.maxspeed` directly.
With turn cues the card is about the whole road, turn to turn
(`src/utils/roadSpans.ts`): legs between cues that share a street name are
one road, its parts are the check's stretches clipped to it (each keeps its
own verdict), and the list groups neighbouring parts with the same class and
limit. One Overpass query by the road's name (`lookupRoadWays`) gives each
part its OSM way; a part it misses falls back to `lookupOsmWay`. Corrections
apply to the part in focus. No cues or an unnamed leg: the plain stretch card.
A click never does nothing: `useRoadInspector` reports `status` (loading, or
road data that couldn't load, with a retry, shown by `RoadInspectorStatus`),
never remembers a failed load, and `lookupOsmWay` tells "OpenStreetMap didn't
answer" (retry) from "no road there". Failures log `rb2_road_inspect_failed`
(`no_data` / `no_stretch` / `off_route`) and `rb2_road_osm_lookup` its status.
Rider reports live in `road_comfort_reports` (migration 141, applied
2026-11-28; `api/road-comfort-reports.js`, `user_id` from the token only).
The rider's own report applies to their routes at once; `road_comfort_consensus`
applies a value for everyone once 3 riders agree and it beats every other
value. Corrections enter through `ComfortExtras.surface` / `.felt` and the
`surfaceForWay` hook (`roadCorrections.ts`, `useRoadCorrections`). BRouter
can't see them, so they change what we show and validate, not the router's
choice of road. Nothing writes to OSM: the admin "Road Reports" tab links
agreed surfaces to the OSM editor for a person to check. The schema contract
(`scripts/lib/schemaExpectations.js`) counts views a migration creates.

**Shoulders: not mapped is not "none" (2026-12).** A way with no
`cycleway*` or `shoulder*` key hasn't been mapped for bikes. The class is
still the cautious one (no space; an `unknown` would stop counting against
the rider's limits, and most rural highways carry no shoulder tags), but the
words say "not mapped" (`ComfortClassResult.bikeSpace`, `REASONS
.noBikeSpaceMapped`). A blank piece between two pieces of the same road
that map a lane or shoulder is read as having it (`bikeSpaceGaps.ts`: same
class and name, no turn, ≤ 1.5 km), in both the check and the card, and
says "likely". Riders can report a rideable shoulder (kind `shoulder`,
`ComfortExtras.shoulder`, migration 147, applied 2026-12-10). A "yes"
gives a road one, and a "no" takes away a mapped shoulder but never a
marked lane. The API still answers a shoulder report with 503 if the
column is missing (`isMissingShoulderSchema`), so a database without 147
keeps the other kinds working. On a class 4 or 5 road with no
bike space mapped, the road card asks for a shoulder report first
(`asksForShoulder`), and the admin "Road Reports" queue lists agreed
shoulders beside surfaces, with the tag to check (`REVIEW_KINDS`).

**Best wind (Phase 3, 2026-11).** `src/utils/windPlanner.ts` is the model:
each stretch takes the forecast wind at the time the rider reaches it
(rider's ETA, else router duration, else distance at 20 km/h), the score is
the mean head component with the last third weighted ×1.5, starts are
daylight hours local to the route, rain ≥ 60% ranks last, and only loops
(start within 200 m of finish) are offered the other direction. It reads
`/api/weather-forecast?mode=list` through `src/utils/forecastList.ts` (30 min
cache per ~1 km cell, shared with the planned-start weather); mock forecasts
count as unavailable, so it never advises from fake wind. Nothing fetches a
forecast until the rider asks. Reversing a route is one store write that also
swaps climbing and clears the turn cues. `analyzeWindForBearing` used to read
a wind from due north (0°) as calm.

**AI routes obey hard limits (Phase 3, 2026-11).** `src/utils/routeLimits.ts`
decides and `src/utils/routeLimitGate.ts` measures: distance (or ride time)
within ±10%, climbing ("about N" ±25% or ±100 m, "under", "at least",
"flat" = 5 m/km), gravel at least 70% of an asked share ≥ 20%, and
`ComfortValidation.passes` at the rider's level. No road data, a timed-out
check (20 s), or more than 20% of the route matched to no mapped road fails
comfort; an unmeasured surface fails a gravel limit. Tier-3 and mock
stand-in routes never pass. Both AI paths (`useAIGeneration` for the form,
`handleGenerateFromPrompt` for chat) offer the passing routes. **When none
pass, the closest is built and shown anyway, then asked about (2026-12)**:
riders kept overriding a comfort miss by hand just to see a route. It's
labelled as not meeting the limits, and `limitMiss` (`shown: true`) drives
the ask card (`LimitsMissCard` `shown`) and, in the chat, a reply naming the
misses with "Fit to Comfort N" / "Keep this route" chips (`ChatAction`; a
typed "yes" counts, `isAffirmativeReply`). "Fit" swaps in the non-AI comfort
loop (`tryComfortLoop` → `planLandingRoute`), validated at the rider's level.
Only a stand-in route is still held back behind "Show closest anyway". Don't
add a path that shows an AI route without going through the gate: a shown
miss is always labelled. The rider's own climbing words win over Claude's
(`parseClimbAsk`).

**Coach distance edits (2026-12).** `shift_direction` takes
`target_distance_km`, so "more rural, and 70 miles" rebuilds the loop at that
length; a following longer/shorter already within 10% is skipped, and the
client folds a distance named in the same batch into the shift. The tool is
km-only, so `correctUnconvertedMiles` (`api/utils/routeEditTools.js`) catches
a figure the rider gave in miles and Claude passed unconverted ("70 miles" had
built a 40 mi loop).

**Multi-day split (Phase 3, 2026-11).** `src/utils/stagePlanner.ts` is the
model: "N days" means equal effort (km + climbing ÷ 100 m); km, climbing and
hours per day are the other modes (hours use each day's own ETA,
`planBreaksByTime`, so fatigue resets overnight). `snapBreaks` moves a break
to the nearest lodging or camping in a window (15% of the day, 5–25 km),
counting the detour off the route there and back; days stay ≥ 10 km.
`stagePlaces.ts` queries Overpass once per break, only when the rider asks
— never one box over the whole route. The split lives in the store's
`stagePlan` and in `routes.stages` (migration 142, applied 2026-11-29,
written through `optionalColumn` and validated by `normalizeStages` in
`api/routes.js`); it stores settings, places and manual moves, and the days
are recomputed from them. A hand edit to the route changes its `geomKey`
and asks for a re-split.

**Public route discovery (Phase 3, 2026-11).** `visibility = 'public'` means
listed in Discover; `unlisted` never is. `api/route-discovery.js` searches by
start bbox and ranks with `api/utils/discovery/rank.js` (0.5 comfort at the
rider's level, 0.4 fit, 0.1 nearness); list rows carry the thumbnail only,
never geometry or the owner. **Every non-owner read of a route's geometry
goes through `publicView` in `api/utils/routePrivacy.js`**, which cuts the
first and last 300 m when `routes.hide_ends` (default true); the thumbnail is
encoded trimmed. Migration 143 (applied 2026-11-29) dropped the RLS policy
`"Public routes are viewable"` because it let the anon client read whole
public rows past the trim; do not re-add it. `routes.comfort_summary` is
computed by the owner's browser (`src/utils/comfortSummary.ts`) and sent with
saves and public shares; the viewer's builder re-checks on open. Collections
(`route_collections`, any rider) and reports (`content_reports`, 3 riders hide
until an admin decides) are API-only. `save_route` writes visibility only
when sent: writing the default made every re-save private.

**Personal heatmap — PAUSED (2026-11-30).** `docs/PERSONAL-HEATMAP-PLAN.md`
is the approved plan. Only `api/utils/rideHeat/grid.js` exists, and migration
144's `ride_heat_cells` / `ride_heat_state` / `ride_heat_add` are applied but
unused (empty). Don't query them or drop them; resume from the plan. The
cells come from the rider's own `activities` only and are never pooled across
riders (Strava and Garmin terms). Garmin needs 30 days' notice before
it ships.

**Street imagery** (`src/utils/mapillary.ts`,
`layers/MapillaryLayer.tsx`) is hidden unless `VITE_MAPILLARY_TOKEN` (a
public Mapillary client token) is set.

**The map's box and its overlays (2026-12).** `docs/rb2-desktop-ux-audit-2026-12.md`.

- **The canvas follows its box.** mapbox-gl resizes only on a window
  resize, so `followMapContainer` (`mapResize.ts`, attached in `Map.tsx`
  `onLoad`) watches the box.
- **Fits go through `mapFitPadding`** (`src/utils/mapFitPadding.ts`). A
  bare number puts the route under the top bar, the sheets or the dock.
- **Mark new overlays.** Anything that sits on the map and covers the route
  needs `data-map-inset="top|right|bottom|left"`, so fits land in the free
  area. Mapbox silently ignores a fit whose padding exceeds the map;
  `mapFitPadding` scales it down so that can't happen.
- **Desktop and phones share the edit bar.** Both use `MobileEditBar`
  (`variant="desktop"` on desktop); `EditToolbar` is gone.
- **The desktop rail is six labelled groups** (`ControlRail`): Layers,
  Plan, Route, Ride day, Road prefs and Routes. Add a new panel to a
  group's `children`, where it shows as a tab, not as a seventh button.
  `openId` names the panel, not the group.
- **The road card has the right column to itself** (`rb2-desktop-cards-right`).
  The route cards step aside while it's open, and their top-bar toggles
  close it. Stacked, they pushed the corrections and the comfort check
  below the map. Keep the card sized to the column, not the window.
- **Key route-measuring effects on the coordinates, never the geometry
  object.** `useRouteStress` depended on both and skipped a key it had
  started, so a re-render cancelled the measure for good and QUIET ROADS
  sat on "—". Read the geometry through a ref (see `useRouteStress`).

**Colour, the edit bar and the empty map (2026-12-19).**
`docs/rb2-colour-and-tools-2026-12.md`.

- **Colour roles.** Use `RB2_ROLE` (`components/brand.ts`) for the chrome:
  - ink rules between sections and ink edges on what sits over the map;
  - ultramarine for where you are, magenta for the next action, lime for
    the coach.
  - Text on the builder's ink is a fixed white: its chrome stays light in
    dark mode.
- **The desktop bar has no ⋯ menu.** Its tools are a Shape ▾ menu and a
  Start over button. Units are in Layers, and traffic colouring is only in
  Layers. Phones keep ⋯. A new shape tool goes in the Shape menu, and the
  phone ⋯.
- **Start over offers Undo** for 8 s. Undo is `history.undo()` plus a
  snapshot of what the history stack doesn't track (`CLEAR_RESTORE_KEYS`).
  A field added to the store's `CLEARED_ROUTE` belongs in that list too.
- **The empty map's hand note** leaves at the first waypoint, and
  `FirstPointHint` covers one point. Both sit in the top bar's flow, not
  absolutely over the map.
- **Light is tuned in code** (`tuneLightBasemap`, at each `style.load`,
  only on Mapbox Light). Markers carry a white ring, and ink chrome gets a
  white edge on dark or satellite maps (`onDarkMap`).
- **The gesture checks find the route by its magenta.** Keep magenta UI
  outside the map canvas, or `findLine` will think it's the route.

### Race meetups (2026-12)

`docs/race-meetups.md`. Migrations 145 (tables, RLS, functions) and 146
(event coordinates) are applied by hand; until 145 is, the list hides Going
and the race page says meetups are coming (`isMissingSchema`).

- **Meetup times are local wall-clock** (`meet_date` DATE + `meet_time` TIME).
  Format only through `src/lib/events/meetupFormat.ts`; never `new Date()` a
  meetup value.
- **Other riders' names come from `event_people()`**, not a `user_profiles`
  embed: production lets a rider read only their own profile row.
- **Capacity is enforced by the RSVP trigger** (`meetup_full`); don't add a
  client-side count check as the authority.
- **Never attach a route riders can't open.** `routeOpenToRiders` mirrors
  `isSharedRoute`; a private route needs the host's yes to go unlisted.
- **The logged-out gate reads only `event_invite_preview`.** Don't widen it to
  names, meetups or threads: race pages are logged-in only.

### The calendar is `calendar_entries` — one table, one surface (2026-08-29)

`planned_workouts` is retired as the training calendar. **`grep -rn
"from('planned_workouts')" src/ api/` returns nothing outside
`api/arc-refill.js`.** Do not add a reader or a writer for it.

**The ownership inversion is the whole point.** A `planned_workouts` row's
identity was `(plan_id, scheduled_date)`, so a session belonged to a PLAN.
Anything outside that plan's `duration_weeks` could not exist, which is why an
athlete's December cyclocross races were unschedulable and `TrainingCalendar`
had to hard-return on `!activePlan` before adding, moving or editing anything.
A `calendar_entries` row is keyed `(user_id, date, slot)` and belongs to the
ATHLETE. **A plan is provenance (`plan_id`), never ownership.** Never gate a
calendar read or write on a plan existing.

| Where | Read | Write |
|---|---|---|
| Browser | `src/lib/calendar/readPlannedSessions.ts` · `getCalendarRange.ts` | `src/lib/calendar/calendarMutations.ts` |
| Server (`api/`) | `api/utils/calendarRead.js` | `api/utils/calendarWrite.js` |
| Coach tool | `api/utils/calendarCoachContext.js` | `api/utils/calendarChangeApply.js` |

The browser and server modules are deliberate duplicates, not an oversight: the
`src/` pair binds the browser client under RLS, the `api/` pair the
service-role client where **`user_id` scoping IS the security boundary**. Every
statement in the `api/` modules filters on it; keep it that way.

Both readers hand back rows in the LEGACY field names (`scheduled_date`,
`name`, `target_rss`, `completed`) via `plannedWorkoutAdapter` / `toLegacyShape`,
so a caller swaps its query for one call rather than sweeping field names. Two
things follow: `week_number` and `day_of_week` are DERIVED from the date, never
stored — storing them is how three plans' "Week 4" collided — and the
canonical/legacy load pairs collapse, since the calendar has ONE `target_load`
column (the adapter still emits both names for readers that fall back).

**Races are excluded from `fetchPlannedSessions` by default.** Migration 115
copied every `race_goals` row into `calendar_entries`, so a caller that also
reads `race_goals` would show each race twice and add its load to a training
total. Pass `includeRaces` only if you are NOT reading `race_goals` too.

#### Rules

- **`pinned` means the ATHLETE decided**, not "something touched it". Athlete
  gestures pin; an accepted proposal pins; the coach applying a change on its
  own authority does NOT — it leaves the flag exactly as it found it, since an
  unpin is a decision too. `adjudicateOps` proposes rather than applies
  whenever a coach change touches a pinned entry, so a coach that pinned its
  own work would need approval to revise it.
- **A plan FILLS the calendar, it does not own it — per sport.** Generators
  (`insertSessions`, the coach's `generate_block`) place through
  `api/utils/calendarOccupancy.js`: a session is skipped on a race day, a rest
  day, or a day that already holds a session of the SAME sport, and otherwise
  takes the day's next free slot — so a run may join a day with a ride
  (two-a-days, multisport phase 3), but activating a plan can never bury a race
  or stack two rides. `upsertSessionOnDate` replaces only a same-sport session.
  Cancelling a plan DETACHES its entries (`plan_id = null`); it must not delete
  them.
- **Every entry has a sport.** `calendar_entries.sport` (migration 134:
  `cycling | running | multi | other`, NULL for rest/note) is stored by every
  writer; readers emit `sport` from `entrySport()` (`api/utils/entrySport.js`),
  which infers it for older rows. All reads and writes of the column go through
  `api/utils/calendarSportColumn.js`, which retries without it if 134 has not
  been applied — keep it that way rather than adding `sport` to a raw select.
  Activities are linked only to an entry of their own sport (a triathlon
  accepts either); the coach's `calendar_change` takes `sport` per op and per
  pattern day (default: the athlete's `primary_sport`), and a run's intervals
  use `target_pct_threshold_pace_*`, never %FTP. Strength, core, mobility and
  yoga are `other` (`isStrengthSession`, migration 138 re-tagged the coach's
  rows), so they share a ride or run day instead of being skipped as a second
  ride. A two-session day's order and gap is the coach's `timing` op field,
  stored in `details.timing` and shown on the calendar.
- **The calendar draws every entry on a day**, in slot order
  (`getWorkoutsForDate` in `TrainingCalendar.jsx`). It used to `.find` one, so
  every two-a-day hid its second session.
- **`calendar_change` is the coach's only calendar tool.** `recommend_workout`,
  `create_training_plan` and `adjust_schedule` are gone, along with their
  handlers. Multi-week blocks are its `generate_block` operation — one
  operation per session overruns the reply budget and truncates mid-write.
- **Every write reports.** `runCalendarChange` on `/train` toasts and offers an
  undo; a failed coach write says what failed. A silent write is the bug this
  rebuild exists to remove.
- **The coach remembers its own changes** (`api/utils/coachChangeLog.js`,
  migration 145, 2026-12). Chat history reaches the coach as text only, so it
  never saw its own tool calls: it retyped a session, deleted it, then could not
  say what had been there. Every applied `calendar_change` is journalled with its
  before-state in `coach_calendar_changes`; the last 7 days of changes and
  proposals go into the prompt as `chg_` / `prop_` handles, and the `revert` op
  restores from the journal (also undoing later changes to the same entries,
  never touching one the athlete has since completed or pinned) or withdraws a
  pending proposal. A new calendar writer for the coach must journal too.
- **The `/calendar` gate is fully removed** — no `useCalendarV2Access`, no
  `CalendarV2Guard`, no `VITE_CALENDAR_V2_ENABLED`. `user_profiles
  .calendar_v2_enabled` is kept unread under the same "wait and watch" policy
  as `route_builder_v2_enabled`; do not drop it without approval.

#### Why the gate had to go rather than be extended

The rebuild was gated exactly like RB2 — env kill switch AND a per-user column.
That worked for RB2 because v1 and RB2 shared the `routes` table, so the gate
only chose UI. Here it chose DATA, and the moment `/train`'s reads were
repointed for everyone the gate inverted: it was the LEGACY writers that then
wrote where nobody looks. A gated athlete's coach would report scheduling a
workout and show them an unchanged calendar — the exact failure the flag was
added to prevent.

#### Still on `planned_workouts`

`api/arc-refill.js` keeps its own arc bookkeeping there and MIRRORS the
readiness numbers (`target_load`, `target_duration_min`, `workout_type`) onto
`calendar_entries` by id, skipping pinned entries. Migration 070's backfill
preserved ids, so the id is the join. The table itself is kept for now — do not
drop it without approval and a soak period.

### BRouter — self-hosted first, brouter.de as fallback (2026-09)

`src/utils/brouter.js` is the only BRouter client. It walks an ordered server
list `[VITE_BROUTER_URL, https://brouter.de]` (deduped) with a per-session
circuit breaker (two failures → skipped five minutes) and returns the first
route. The self-hosted server lives in `deploy/brouter/` (Fly.io app
`tribos-brouter`, contiguous-US tiles) — `docs/brouter-self-host-runbook.md`
is the deploy and operations guide.

- **Tribos profiles** (`routing-profiles/tribos-road.brf`, `tribos-gravel.brf`)
  are BRouter cost functions that score each way's comfort class 1–5
  (mirroring `src/utils/comfortClass.ts`) from `maxspeed`, `lanes`,
  `shoulder`, `cycleway*` and `estimated_traffic_class`, and take the rider's
  Comfort level 1–5 as `comfort_level` (it replaced the 0/1/2
  `traffic_tolerance` in 2026-11; legacy low/medium/high map to 2/3/4).
  `bicycle=no|private|use_sidepath` is prohibitive (10000), not the stock
  trekking "walk your bike" ×4. `src/utils/brouterProfiles.ts` renders and uploads them at
  runtime (`POST /brouter/profile` → `custom_…` id, cached per server). They
  are **gated by `VITE_BROUTER_TRIBOS_PROFILES`** (default off); when on,
  named-profile calls are upgraded transparently (trekking → road at the
  rider's tolerance, safety → quiet, fastbike → direct, gravel → gravel).
  Pass `tribos: false` where the rider's preferences must NOT steer the
  request (`brouterTrace.ts` re-rides a drawn line to read its tags).
- **Validate a profile change against a live server**, never by eye:
  `node scripts/validate-brouter-profiles.mjs` (BRouter's parser is Java;
  there is no offline lint). CI does not run it (network).
- **Do not make BRouter the primary road router yet.** That is the Phase 3c
  cutover (`VITE_BROUTER_PRIMARY_ROAD`), a separate PR after a week of green
  `brouter-health-monitor` checks.
- **Routing proxy (`VITE_ROUTING_PROXY`, default off).** With it on, the
  browser sends BRouter and Stadia requests only through `api/brouter.js`,
  `api/brouter/profile.js` and `api/stadia-route.js` (`src/utils/routingProxy.ts`).
  They pass the upstream response through unchanged (`properties.messages`
  and the plain-text "no route" 500s matter) and apply
  `api/utils/routingQuota.js`: `RATE_LIMITS.ROUTING_USER` per verified rider,
  `ROUTING_GUEST` per guest IP. Upstreams come from server env `BROUTER_URL`
  (else brouter.de) and `STADIA_API_KEY`. Never add a direct fallback while
  the proxy is on — it would bypass the limit. A 429 is not a server failure.
  As of 2026-11-27 the Fly server was never deployed and production still
  routes browser → brouter.de; the ops order is in the runbook.
- **Never call `createClient`/Realtime for this** — the health monitor uses
  the `supabaseAdmin` singleton and one row in `system_health_checks`
  (migration 126, apply by hand; the monitor is fail-soft without it).

### Comfort routing — Phase 0 (2026-11)

Tribos is pivoting back to routing; the specs are `docs/COMFORT-ROUTING-SPEC.md`
(rules, ladder, validator) and `docs/ROUTING-LANDING-SPEC.md` (landing and
result view). Phase 0 is measurement only and is wired into nothing:

- `src/utils/comfortLevels.ts` holds the Comfort 1–5 rules AND the landing
  card copy, derived from them. Never hand-write a level's lists elsewhere.
- `src/utils/comfortClass.ts` (road class 1–5/X) and
  `src/utils/comfortValidator.ts` (the authority on pass/fail) are pure and
  run in the browser and Node.
- `src/utils/comfortLadder.ts` (`planComfortRoute`) is the §4 ladder: ok /
  alternatives / refused, engine injected, 12-call budget. It must never
  return a route that fails the validator at the level it is shown for;
  `harness:comfort -- --ladder` counts violations (target 0).
- `npm run harness:comfort` (`docs/comfort-harness.md`) measures routing
  against 20 Front Range start points; diff every profile or data change
  against a committed baseline.
- **Every BRouter request sends `profile:processUnusedTags=1`**
  (`UNUSED_TAGS_PARAM` in `brouter.js`; `api/brouter.js` allowlists it).
  Without it BRouter reports only the tags its profile reads, and the stock
  profiles (trekking/safety/gravel, and `brouterTrace.ts` re-rides) don't
  read `maxspeed`, `lanes` or `shoulder`: until 2026-12 every such route was
  classified at class-default speeds, with ~55% of it "unknown". It changes
  the response only, never the route. Don't drop it from a new BRouter call.
  Speeds are still buckets (60 = 35 or 40 mph); the road card lays the
  looked-up OSM way's exact `maxspeed`/`lanes` over them (`refineWithOsm`
  in `roadInspection.ts`) without changing the check's verdict.
- No absolutes ("never", "always", "guaranteed") in rider-facing comfort
  copy; `comfortLevels.test.ts` enforces it.
- **The routing landing** (`src/features/routing-landing/`, spec
  `docs/ROUTING-LANDING-SPEC.md`) previews at `/ride/start` and replaces
  the marketing landing at `/` only with `VITE_ROUTING_LANDING=true`
  (default off). It is non-AI: `planComfortRoute` on BRouter with
  `forceTribos`. Don't turn the flag on before the guest rate limit and a
  self-hosted BRouter are in place (status list in the spec).
- **Route Builder 2 uses Comfort 1–5 (Phase 1, 2026-11).** The Build form,
  the Road preferences card and the comfort check card's
  `ComfortLevelPicker` (2026-12: re-checks the route at once; the top-bar
  chip names the level) set the level (`useRoadComfort`
  `setComfortLevel`, `COMFORT_LEVEL_OPTIONS`); `brouter.js`
  `tribosForProfileName` prefers it over the tolerance; every other router
  still reads `trafficTolerance`. Every ride route gets a comfort check
  (`useRouteComfort` → `validateComfortRoute` on the cached corridor ways) shown
  as the shared `src/components/comfort/ComfortStrip.tsx`. A null validation
  is "not enough road data", never a pass.
- **`user_road_preferences.comfort_level` (1–5, migration 139, applied to
  production 2026-11-27) is dual-written with `traffic_tolerance`** by `api/road-segments.js`
  (1–2 low, 3 medium, 4–5 high; tolerance → 2/3/4). Do not change or drop
  `traffic_tolerance`. Every router still reads it. Readers use
  `comfort_level ?? fromTolerance(traffic_tolerance)`. The API's mapping in
  `api/utils/comfortLevel.js` mirrors `comfortLevels.ts`, and a test keeps
  the two equal.

### Shop inventory — a self-contained feature (2026-10)

`/garage/shop` is a parts-and-tools inventory, owner-only for now. It is
deliberately built so it can be spun off as its own app — see
`docs/shop-inventory.md`.

- **All code lives in `src/features/shop/`.** Only `host.tsx` may import tribos
  code (Supabase client, auth, `AppShell`, the owner check). `boundary.test.ts`
  fails on any other import that leaves the folder, or on an unlisted npm
  package. Route new tribos dependencies through `host.tsx`; do not widen the
  test.
- **Tables are `shop_*` (migration 127), with no foreign key to any tribos
  table.** The future Garage link-up (install a spare on a bike) goes in tribos
  code outside the folder and stores a loose reference, never an FK.
- `display_id` labels are printed on stickers: never relabel an item, and never
  reuse a number. QR labels encode `…/garage/shop/items/<label>` and
  `…/garage/shop/?loc=<id>` — keep those routes working, or old stickers break.
- The only server code is `api/shop-identify.js` + `api/utils/shop/`
  (owner-gated Claude identify; writes nothing).

### Garmin sync — dual stack, FROZEN (2026-07-14)

Garmin sync works in production and the decision is to **not touch it**. The
ping/pull rebuild (`garmin2-*`) was built but the cutover was never executed;
it is now **frozen, not in progress**. `docs/garmin-rebuild-cutover.md` is a
preserved runbook for a future *deliberate* cutover — do not resume it
opportunistically, in whole or in part.

Current state (verified 2026-07-14):

- **The legacy stack is the one and only production path**: the frontend
  (`src/utils/garminService.js`) calls only legacy endpoints
  (`api/garmin-auth.js`, `garmin-activities.js`, `garmin-webhook-status.js`,
  `garmin-resync-activity.js`, …), and `vercel.json` registers only the legacy
  crons (`garmin-token-maintenance`, `garmin-webhook-process`,
  `garmin-health-monitor`).
- **The `garmin2-*` endpoints and `api/utils/garmin2/` are dormant**: built and
  tested, but nothing calls them. The `garmin2-pull` cron is **not registered**
  in `vercel.json` (the cutover runbook's claim that it was is stale).
- **The stacks are interleaved, not independent**: the production Cloudflare
  worker tags ping-type events for the new pipeline, and the legacy processor
  (`api/garmin-webhook-process.js`) deliberately **skips** ping-typed rows to
  avoid racing `garmin2-pull`. Nothing drains those rows today. Sync works only
  because the Garmin portal is still on PUSH.

Rules:

- Do NOT delete the legacy `garmin-*.js` files or their cron entries (the
  runbook's "Phase 7 cleanup" is frozen).
- Do NOT register `garmin2` crons or repoint the frontend at `garmin2-*`.
- Do NOT flip the Garmin developer portal from PUSH to PING — with
  `garmin2-pull` unregistered, that silently stops all Garmin sync (ping rows
  queue in `garmin_webhook_events` and nothing claims them). If sync ever
  stops and events show ping types, check the portal delivery mode first.
- Keep the dormant `garmin2` files and tests on disk — they cost nothing and
  preserve the option of a future cutover, which would be a scoped project
  with a soak plan, not a cleanup task.

### Garmin Developer Program 2.0 — Starter access (2026-10)

The freeze above was lifted once, for compliance-only changes, when Garmin moved
to program 2.0. `docs/garmin-program-v2-compliance.md` maps each obligation to
the code that meets it. The rules that now bind every change:

- **Starter access is PUSH-only: no backfill and no pulls.** Every Garmin
  backfill or pull checks `isGarminHistoricalAccessEnabled()`
  (`api/utils/garmin/accessTier.js`, off unless
  `GARMIN_HISTORICAL_ACCESS_ENABLED=true`). Any new call to `/backfill/*`,
  `activityDetails`, `activities?summaryId` or a health pull goes through that
  gate. Never trigger a Garmin request on page load.
- **At most 1,000 connected users** (`GARMIN_MAX_CONNECTIONS`), enforced in
  `garmin-auth` `get_authorization_url`.
- **Disconnect and account deletion call `deregisterGarminUser`**
  (`DELETE /user/registration`). Deregistration and permission-change
  notifications are applied inline by `api/utils/garmin/registrationEvents.js`
  and by its mirror in the Cloudflare worker. Keep the two in sync, and
  redeploy the worker by hand.
- **No Claude call may carry training data without AI consent.** Check with
  `hasAiConsent` / `rejectWithoutAiConsent` (`api/utils/aiConsent.js`) in every
  new endpoint or job that sends activities, health metrics or derived load to
  Claude (Agreement §15.10).
- **Never commit Garmin program documents** (spec PDFs, the start guide, brand
  kits). They are confidential under Agreement §8.
- **Show `PoweredByGarmin` wherever Garmin-sourced data is displayed.** Give
  Garmin 30 days' notice before launching a new surface that shows it.
- **Data moving to or from Garmin needs `garmin_data_consent_at`.** It is
  collected by `GarminConsentModal` at every connect entry point, or by
  `ConsentGate`. Bump `src/utils/legalVersions.js` when the Terms or Privacy
  Policy change materially, so everyone is asked again.

## Auth Flow — Critical Path (DO NOT BREAK)

The signup and login flow is the most critical path in the app. Any breakage blocks all new users. Follow these rules strictly:

### Before modifying auth-related files, always read them first:
- `src/pages/Auth.jsx` — signup/login form UI
- `src/contexts/AuthContext.jsx` — signUp, signIn, signInWithGoogle, resetPassword
- `src/pages/oauth/AuthCallback.jsx` — post-confirmation redirect handler
- `src/lib/supabase.js` — Supabase client initialization

### Database rules for auth triggers:
- **All `SECURITY DEFINER` functions must include `SET search_path = public`** and use fully-qualified table names (e.g., `public.user_activation`, not just `user_activation`)
- **Triggers on `auth.users` are critical** — any failure in a trigger function rolls back the entire signup transaction, producing a generic "Database error saving new user" error
- Test trigger functions in isolation before deploying

### General auth rules:
- Never remove or alter the signup/login flow (email+password or Google OAuth) without explicit user approval
- After any auth-adjacent change, verify that both signup and login still work end-to-end
- Email confirmation flow must remain intact: signup → confirmation email → `/auth/callback` → dashboard

## Deployment & Caching — Critical Rules (DO NOT BREAK)

The production domain `www.tribos.studio` routes through **Cloudflare CDN** before hitting Vercel. This has caused a major outage before (see `docs/postmortem-2026-03-13-cloudflare-pwa-outage.md`).

### Never re-introduce a service worker that precaches JS chunks
- The PWA service worker was **removed** after it caused an 18-hour outage
- Workbox precaching of content-hashed JS files breaks on every deployment (old SW serves stale chunks)
- If offline support is ever needed, use `NetworkFirst` for everything — **never precache JS**
- The `index.html` contains an inline SW killer script — keep it until all user caches have rotated

### Cloudflare cache awareness
- Deploying to Vercel does NOT immediately update what users see — Cloudflare may serve stale content
- After any deployment that changes caching behavior or fixes a production issue, **purge Cloudflare cache** (Caching → Configuration → Purge Everything)
- `sw.js` must always have `Cache-Control: no-cache, no-store, must-revalidate` in `vercel.json`
- `index.html` should have `max-age=0, must-revalidate` (Vercel default, don't override)
- Only `/assets/*` (content-hashed files) should have long `max-age`

### Always verify on the production domain
- After deploying fixes, test on `www.tribos.studio` — not just Vercel preview URLs
- Vercel preview URLs bypass Cloudflare and can give false confidence that a fix worked

### The SPA rewrite is a silent footgun
- `vercel.json` rewrites `/((?!api/).*) → /index.html` — missing JS files return HTML with 200, not 404
- This means stale SW or CDN cache issues surface as MIME type errors, not clear 404s

## Claude Model IDs — Critical Rules (DO NOT BREAK)

Anthropic retired `claude-sonnet-4-20250514` on 2026-06-15. Nine call sites
in seven endpoints still used it, and most caught the 404 and fell back to a
default, so features quietly degraded for five months. The fix (2026-11) made
model IDs one registry with a CI guard and loud failures:

- **`api/utils/claudeModels.js` is the only place a model ID is written.**
  Endpoints import `MODELS.<ROLE>`; never write `'claude-…'` in code.
  `MODEL_LIFECYCLE` lists every allowed ID with its retirement date.
- **`api/utils/claudeModels.test.js` runs in CI** and fails on: an ID written
  outside the registry (tests may use them as fixtures), an ID not in
  `MODEL_LIFECYCLE`, a retired ID anywhere, and any role whose model retires
  within 30 days. It is time-dependent on purpose: CI turns red on its own
  before a retirement, with no code change.
- **When Anthropic announces a deprecation**, set `retires` on that ID in
  `MODEL_LIFECYCLE`. CI then names every role still on it. When moving a role
  to a new model, read that model's migration notes: request parameters can
  stop being accepted (Sonnet 5.5 returns 400 for `temperature`, and its
  replies can start with a thinking block, so read text by block `type`,
  never `content[0]`).
- **Construct clients only with `createClaudeClient({ apiKey, endpoint })`**
  from `api/utils/claudeClient.js`, never `new Anthropic(` under `api/` (the
  test enforces it). The client reports 404 (`claude.model_not_found`), 400
  (`claude.bad_request`), 401/403 (`claude.auth`), refusals
  (`claude.refusal`) and replies cut off at `max_tokens` (`claude.max_tokens`)
  to Sentry via `serverSentry.js`, even when the endpoint swallows the error.
  Alert on those tags. Every call also logs a `[claude-usage]` JSON line
  (endpoint, model, effort, input/output/thinking tokens, duration).
- **Effort lives in the same file (`EFFORT`).** Size `max_tokens` with
  `maxTokensFor(role, replyTokens)`, never a bare number: thinking counts
  toward `max_tokens`, so raising effort without more room truncates replies.
  Route generation runs at `high`, so its browser timeout
  (`CLAUDE_TIMEOUT_MS`, 90 s) and its `vercel.json` `maxDuration` (120 s) are
  sized for that; keep the browser limit below the server's.

## Supabase Connection Hygiene — Critical Rules (DO NOT BREAK)

On March 17, 2026, the database froze after running all day due to **connection pool exhaustion**. Root cause: 46 separate `createClient()` calls scattered across API routes and utilities, compounded by a Supabase Realtime subscription consuming 13 idle connections. See `docs/weekly-updates/` for the full postmortem.

### NEVER create a new Supabase client in API code
- **All API routes and utilities MUST use the shared singleton** from `api/utils/supabaseAdmin.js`
- `import { supabase } from './utils/supabaseAdmin.js'` (or appropriate relative path)
- **NEVER call `createClient()` directly** in any file under `api/` — the singleton handles initialization, connection reuse, and cleanup
- If you see `createClient` imported from `@supabase/supabase-js` in any API file, that is a bug — fix it immediately

### NEVER use Supabase Realtime subscriptions in production
- Supabase Realtime consumes ~13 PostgreSQL connections just for being active, regardless of subscription count
- On a free/Pro plan with 60 connections, that's 22% of budget burned on infrastructure overhead
- **Use polling instead** — for any data that updates on user action (not streaming), 5-second polling via the existing PostgREST pool is functionally equivalent and costs zero extra connections
- If Realtime is ever truly needed (e.g., live chat), it must be discussed and approved first

### Periodic connection audit (run when adding new API routes or utilities)
When creating or substantially modifying files in `api/`, verify connection hygiene:
1. **Search for raw `createClient`**: `grep -r "createClient" api/ --include="*.js" --include="*.ts"` — the ONLY hit should be inside `api/utils/supabaseAdmin.js`
2. **Search for direct imports**: `grep -r "from '@supabase/supabase-js'" api/ --include="*.js" --include="*.ts"` — the ONLY hit should be `supabaseAdmin.js`
3. **Search for Realtime subscriptions**: `grep -r "\.channel\b\|\.on('postgres_changes'\|supabase\.realtime" src/ --include="*.js" --include="*.jsx" --include="*.ts" --include="*.tsx"` — there should be zero matches
4. **Check cron frequency**: Review `vercel.json` cron schedules — no cron should run more frequently than every 5 minutes unless there's a documented reason

### Frontend Supabase client
The frontend client in `src/lib/supabase.js` is a separate singleton and is fine — it runs in the browser (one instance per tab). The rules above apply to **server-side code** in `api/`.

## Distance Unit Convention — Critical Rules (DO NOT BREAK)

T1.1 (May 2026) eliminated a class of silent km/m unit-mismatch bugs in the Route Builder. The contract below is the steady state. The audit that motivated this lives in `audit-report.md`.

### The rule

All distance variables in `src/` end in either `_km` (kilometers) or `_m` / `_meters` (meters). Never name a variable just `distance`, `length`, `radius`, `dist`, or `len`. Conversions happen at module boundaries via `M_TO_KM` / `KM_TO_M` from `src/utils/distanceUnits.ts`. Routing-provider responses are meters; the converter is the seam.

### Practical implications

- **The Zustand store `routeStats`** uses `{ distance_km, elevation_gain_m, elevation_loss_m, duration_s }`. There is a one-shot localStorage migration in `src/stores/routeBuilderStore.js` that converts legacy `{ distance, elevation, duration }` shapes; keep it indefinitely until you're certain every user's cached state has been rotated.
- **Routing utilities** (`smartCyclingRouter`, `stadiaMapsRouter`, `brouter`, `graphHopper`, `directions`) return both `distance_m` / `duration_s` (canonical) and `distance` / `duration` (legacy aliases). New code uses the canonical fields; the aliases exist only for callers that haven't migrated. A future PR can remove the aliases.
- **Elevation profile points** from `src/utils/elevation.js getElevationData()` carry both `distance_km` (canonical) and `distance` (legacy alias). Consumers (`personalizedETA`, `routeGradient`, `routePOIService`, `ElevationProfile`, etc.) currently read the alias; the rename is a follow-up.
- **GPX track points** from `src/utils/gpxParser.js` use `distance_m` (meters). `gpxData.summary.totalDistance_km` is KM.
- **The canonical haversine** lives in `src/utils/distanceUnits.ts` (`haversineMeters`, `haversineKm`). Every duplicate copy in `src/utils/` now wraps the canonical helper; do not introduce a new one. The copy in `api/garmin-auth.js` is duplicated for the serverless-runtime split and is comment-flagged to stay in sync.
- **Supabase distance columns** are documented in `audit-report.md`. The canonical fields are suffixed (`distance_km`, `distance_meters`, `_m`); the four legacy unsuffixed columns (`activities.distance`, `gear_items.total_distance_logged`, `gear_components.distance_at_install`, `gear_alert_dismissals.dismissed_at_distance`) are METERS per `COMMENT ON COLUMN`. Renaming production columns is out of scope per the migration freeze policy.

### Runtime assertions

`assertKm(value, fieldName)` and `assertMeters(value, fieldName)` (from `distanceUnits.ts`) fire `console.warn` in dev when a value's magnitude doesn't match its labelled unit. They're called at high-risk sites today (`snapToRoads`, GPX import, `saveRoute`, `calculateRoute`). Add them at any new boundary where a distance enters the system.

### When you see `distance` without a suffix

Treat it as a bug, especially in any new code. The grep audit in `audit-report.md` enumerates the ~80 Category C sites; they were unit-correct at boundaries but name-incorrect. The follow-up name sweep has since landed for three of the four files:

- **`segmentDetector.ts` — done.** The internal `StreamPoint`/`DetectedStop`/`BoundaryPoint`/`CandidateSegment` `distance` fields are now `distanceMeters` (matching the file's existing `distanceMeters`/`totalDistanceMeters` style). No external consumer read those fields.
- **`directions.js` — done.** Route-result return objects now emit `distance_m`/`duration_s` (canonical) alongside the legacy `distance`/`duration` aliases, matching `smartCyclingRouter`/`stadiaMapsRouter`; the header comment is now accurate. Internal `totalDistance` → `totalDistanceMeters`. `radius` is left (Category D / snap-tolerance, not a route distance).
- **`iterativeRouteBuilder.js` — done.** Internal km locals are suffixed (`totalDistanceKm`, `actualDistanceKm`, `straightLineDistKm`, `halfDistanceKm`, `remainingDistanceKm`, etc.) and the internal `segment.distance` field is now `segment.distanceKm`. Route-level returns keep `distance` (legacy m) + `distanceKm` (canonical), so callers are unaffected.
- **`aiRouteGenerator.js` — done.** Self-contained km geometry locals are suffixed (`halfDistanceKm`, `outboundDistanceKm`, `outboundGeometricDistanceKm`, the bare `const distance` waypoint locals → `distanceKm`). The cross-module `targetDistance` object-key contract was also renamed to `targetDistanceKm` in lockstep across `aiRouteGenerator.js`, `rideAnalysis.js`, `claudeRouteService.js`, `enhancedContext.js` (+ `claudeRouteService.test.ts`). `radius` is left (Category D — sometimes km, sometimes degrees).

Note: the `targetDistance` field on the **Workout** type (`src/types/training.ts`, "primarily for running workouts") and its uses in `runningWorkoutLibrary.ts`/`intervalCues.js`, plus the `targetDistance` query param of the `api/road-segments.js` endpoint, are a **different concept** and were intentionally left alone.

What remains: the elevation-profile-point `distance` alias and the Supabase column renames already documented as out of scope by the migration freeze.

## Coordinate Format Convention — Critical Rules (DO NOT BREAK)

T1.2 (May 2026) defined the internal coordinate contract for the Route Builder pipeline. The audit that motivated this lives in `coord-audit-report.md`.

### The rule

All internal coordinates are the canonical `Coordinate` type = `readonly [longitude: number, latitude: number]` (GeoJSON convention, same as Mapbox GL native). The type is defined in `src/types/geo.ts` along with `isValidCoordinate` and `assertCoordinate`. Conversion to/from any other shape happens through named converters in `src/utils/coordConverters.ts` — never inline.

### Practical implications

- **Mapbox GL** is canonical natively. The one wrinkle is DOM events (`event.lngLat`) which arrive as `{lng, lat}` objects — use `mapboxEventToCanonical()` at the handler. Today, `useRouteManipulation.addWaypoint()` and `updateWaypointPosition()` accept Mapbox-style `{lng, lat}` and convert internally; that boundary is documented but call-site conversion via `mapboxEventToCanonical` is preferred in new code.
- **Stadia Maps / Valhalla** uses `{lat, lon}` in request bodies — `canonicalToValhalla()` / `valhallaToCanonical()` are the boundary. Polyline response geometry is decoded into canonical arrays.
- **BRouter** uses `lon,lat|lon,lat|…` query strings — `canonicalToBRouter()`. Response geometry is GeoJSON (canonical).
- **Open-Elevation** uses `{latitude, longitude}` — `canonicalToOpenElevation()` / `openElevationToCanonical()`.
- **OpenTopoData** (via our `/api/elevation` proxy) takes canonical arrays in the request but returns per-result `{lat, lon, elevation}` — `openTopoToCanonical()`.
- **Activity imports** (Strava polyline decode, FIT records, GPX track points) use per-point `{latitude, longitude}` objects. **These parsers are intentionally left emitting their existing shapes** to avoid breaking the import pipeline (Strava webhook, Garmin webhook, FIT upload, GPX upload). Consumers convert via `activityPointToCanonical()` / `activityPointsToCanonical()` at the seam where imported data hands off to internal analysis.
- **`routes.start_*` / `routes.end_*` scalar columns** are read via `routeRowStartToCanonical()` / `routeRowEndToCanonical()` for new readers. Existing readers continue to do their own field extraction; the helper is preferred in new code.
- **The waypoint shape** is `{ id, position: Coordinate, type, name }` — `position` was already canonical pre-T1.2, just untyped. No data migration is needed for waypoint state in localStorage.
- **`routes.waypoints` JSONB shape** is not modified by T1.2 — see `scripts/audit-route-waypoints-shape.js`, a dry-run report script. The manual save path doesn't write that column; AI/legacy rows may carry various shapes. Run the audit script before deciding whether a transform script is worth writing.

### Runtime assertions

`assertCoordinate(value, fieldName)` from `src/types/geo.ts` fires `console.warn` in dev when a value isn't a plausible `[lng, lat]` or looks reversed for the US region. Call it at any new boundary where a coordinate enters internal code (router waypoint lists, persisted state hydration, geometry assembled from DB rows).

### When you see `{lat, lng}` / `{lat, lon}` / `{latitude, longitude}` in `src/`

It is either (a) a boundary that needs a converter from `coordConverters.ts`, or (b) an internal shape that should be `Coordinate`. The five private `normalizeStartLocation`-style helpers in `aiRouteGenerator.js`, `claudeRouteService.js`, `enhancedContext.js`, `iterativeRouteBuilder.js`, and `rideAnalysis.js` are unchanged in T1.2 to keep the diff small; new code should call `looseToCanonical()` from `coordConverters.ts` instead.

### Out of scope (do not "fix" opportunistically)

- `react-map-gl` viewport state (`{latitude, longitude, zoom}`) is the library's native shape.
- `activities.stream_data` JSONB column shape (Strava/Garmin imports) is preserved per the activity-import safety rule.
- `routes.start_latitude/start_longitude/end_latitude/end_longitude` columns stay scalar (rename is out of scope per the migration freeze policy).

## Code Conventions

### File Organization
- **Feature-based component directories**: Components grouped by feature domain (`coach/`, `gear/`, `planner/`, etc.)
- **Large page files**: Some pages are monolithic (RouteBuilder.jsx ~213KB, TrainingDashboard.jsx ~100KB, Settings.jsx ~80KB) — be aware of context limits when reading these
- **Utility modules**: Heavy business logic lives in `src/utils/` — read before modifying
- **Documentation goes in `docs/`**: Audit reports, findings, postmortems, specs, and runbooks all belong in the `docs/` directory — do not add new markdown docs at the repo root. (The root-level `audit-report.md` / `coord-audit-report.md` predate this rule; don't follow their example.)

### Patterns
- **Hooks for data**: Custom hooks (`useTrainingPlan`, `useGear`, `useCommunity`, etc.) encapsulate Supabase queries and state management
- **Zustand for shared UI state**: Route builder and training planner use Zustand stores with persistence
- **API utils**: `api/utils/` contains shared middleware (CORS, rate limiting) and domain helpers
- **Icons**: `@tabler/icons-react` for all iconography

### Style Guidelines
- Use Mantine components and theme tokens — avoid raw CSS where possible
- Use `var(--tribos-*)` CSS variables for colors and shadows
- Cards use `borderRadius: 0` (flat, sharp edges) per the design system
- Prefer Mantine's `useComputedColorScheme` for dark/light mode awareness

### TypeScript
- New files should be `.ts`/`.tsx` when practical
- Type definitions go in `src/types/`
- Existing `.jsx` files don't need to be migrated unless being substantially modified
