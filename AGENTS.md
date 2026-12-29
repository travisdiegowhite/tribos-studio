# AGENTS.md — Tribos Studio

> Guardrails and architecture reference for AI coding agents working on Tribos Studio.
> See [`CLAUDE.md`](./CLAUDE.md) for deep domain specs, frozen subsystems, and recent migration history. Where anything conflicts, `CLAUDE.md` + live code are authoritative.

---

## 1. Project Overview

**Tribos Studio** (`https://tribos.studio`) is a cycling and running route builder, AI coaching platform, training planner, and gear tracker built by Travis White.

- **Positioning:** Comfort-first quiet-road route builder (free forever, including GPX/TCX/FIT export and Garmin/Wahoo send) + **Tribos Coached** ($5/month, $49/year, $4/month grandfathered beta) for AI Coach chat, adaptive training plans, and post-ride check-ins.
- **Billing Feature Flag:** All paid gates sit behind `ENFORCE_BILLING_GATES=true` (defaults to `false` until launch).
- **Visual Identity:** **Podium palette on zine layout** — pure white `#FFFFFF` / dark `#0A0A14`, black ink (`--color-ink`), ultramarine accent (`--color-accent: #2B2BFF`), magenta signal (`--color-signal: #FF3DB8`), flat surfaces (`borderRadius: 0`), zero orange or red anywhere.

---

## 2. Tech Stack

| Layer | Technology |
|---|---|
| Framework | React 19 (SPA) + Vite 6 + React Router 7 |
| Language | TypeScript (~65% of `src/`) + JavaScript (~35% `src/`, `api/`) |
| UI Library | Mantine UI 8 (`@mantine/core`, `hooks`, `form`, `notifications`, `dates`) |
| Icons | **`@phosphor-icons/react` exclusively** (do not use `@tabler/icons-react`) |
| Styling | Mantine + CSS variables in `src/styles/global.css` (`--color-ink`, `--color-accent`, `--color-signal`, `--color-bg`, `--color-bg-secondary`, `--color-border`) |
| State | Zustand 5 (persisted stores) + React Context (`AuthContext`, `UserPreferencesContext`) |
| Database | Supabase (PostgreSQL, Auth, RLS, Storage) |
| Mapping | Mapbox GL JS / `react-map-gl`, BRouter (custom comfort profiles), Stadia Maps (Valhalla) |
| Charts | Recharts |
| AI | Anthropic Claude (`@anthropic-ai/sdk`) via centralized `api/utils/claudeClient.js` + `api/utils/claudeModels.js` |
| Billing | Stripe (`stripe` SDK, `/api/billing-*`, `/api/stripe-webhook`, `public.user_entitlements`) |
| Hosting | Vercel (SPA + serverless `/api` functions + cron jobs) |
| Device Sync | Garmin Health API (via Cloudflare Worker proxy), Strava, Wahoo, COROS, Google Calendar |
| Observability | Sentry (`@sentry/react`, `@sentry/node` via `api/utils/serverSentry.js`), PostHog, Vercel Analytics & Speed Insights |
| Email | Resend |

**Node requirement:** `>=20.0.0`

---

## 3. Critical Rules — Read Before Every Change

### 3.1 NEVER break authentication or signup
Files in the auth critical path (treat with extreme caution):
- `src/pages/Auth.jsx`, `src/contexts/AuthContext.tsx`
- `src/pages/oauth/{Auth,Strava,Garmin,Wahoo,Coros,GoogleCalendar}Callback.jsx`
- `src/lib/supabase.js` (validates anon key role at startup)
- All `SECURITY DEFINER` SQL functions MUST include `SET search_path = public` and fully-qualified table names (`public.*`).

### 3.2 NEVER break the landing/marketing page
Verify `src/pages/Landing.jsx` and `/pricing` render cleanly after any global style, router, or bundle change.

### 3.3 Proceed with extreme caution on Garmin API code
Live Garmin connections are delicate (each OAuth refresh invalidates the previous refresh token; webhooks have a 30s timeout; Starter tier is PUSH-only with a 1,000-user cap). Do not modify `api/garmin*`, `api/utils/garmin/*`, or `cloudflare-workers/garmin-webhook/` unless explicitly requested and tested. See `docs/GARMIN_SCALING_RUNBOOK.md`.

### 3.4 Server-side singletons & guardrails (enforced by CI tests)
- **Supabase admin client:** Always import `getSupabaseAdmin()` from `api/utils/supabaseAdmin.js` — never call `createClient()` directly in `api/`.
- **Claude models & client:** Never hardcode `'claude-*'` strings outside `api/utils/claudeModels.js` (enforced by `api/utils/claudeModels.test.js`) and always instantiate Claude via `createClaudeClient()` (`api/utils/claudeClient.js`).
- **API authentication:** Every user-facing `/api` route MUST call `requireAuth(req, res)` from `api/utils/auth.js` and never trust a `userId` from `req.body` or `req.query`.
- **Cron authentication:** Every cron endpoint MUST verify `verifyCronAuth(req)` (fail-closed on `CRON_SECRET`).
- **Billing gates:** Gate paid Coach / Training Plan endpoints via `requireEntitlement()` (`api/utils/entitlements.js`) so behavior respects `ENFORCE_BILLING_GATES`.
- **Never expose secrets:** Never commit env vars or use `SUPABASE_SERVICE_KEY`, `ANTHROPIC_API_KEY`, or `STRIPE_SECRET_KEY` under `src/`.

### 3.5 Canonical Tribos Metrics Vocabulary
Retired TrainingPeaks terms (`TSS`, `CTL`, `ATL`, `TSB`, `NP`, `IF`) must NEVER appear in new code, UI labels, or AI coach prompts. Use the Tribos canonical terms:
- **RSS** (Ride Stress Score), **TFI** (Training Fitness Index), **AFI** (Acute Fatigue Index), **FS** (Form Score), **EP** (Effective Power), **RI** (Ride Intensity). FTP is retained.

---

## 4. Database Migrations

All schema changes live in `database/migrations/` using unique sequential 3-digit prefixes (`NNN_description.sql`).
- CI enforces `api/utils/schemaContract.test.js` (every table queried by `api/` has a migration) and `api/utils/migrationHygiene.test.js` (no new duplicate prefixes, no unnumbered SQL, `SET search_path = public` on `SECURITY DEFINER`).
- Always enable RLS on user-facing tables and wrap `auth.uid()` in `(SELECT auth.uid())` inside RLS policies.
- See `docs/DATABASE_MIGRATIONS.md` for applying, recording (`scripts/record-migration.mjs`), and auditing (`npm run audit:schema`).

---

## 5. Verification Commands

```bash
npm run lint -- --quiet   # ESLint across src/ and api/
npm run type-check        # TypeScript (tsc --noEmit)
npm run test:run          # Full Vitest suite
npm run build             # Production Vite build (hidden sourcemaps)
npm run audit:schema      # Compare migrations against live Supabase (requires env vars)
```

---

## 6. Git Practices

- Use conventional commit messages (`feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`).
- Keep commits small and logically grouped; never force-push to `main`.
- Set git author to Travis's linked GitHub identity so Vercel auto-deploys trigger properly.
