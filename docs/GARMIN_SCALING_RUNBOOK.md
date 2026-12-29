# Garmin Integration — Future Scaling Runbook

> **Policy:** The live Garmin OAuth / Cloudflare Worker / webhook ingestion stack is intentionally frozen in Phase 3 to avoid disrupting active connections. Follow this runbook only when approaching **300+ active Garmin users** or **700/1,000 Starter tier connections**.

## 1. Current Safe Capacity
- **Garmin Developer Program Starter Tier cap:** 1,000 connected users, PUSH-only (no historical backfill).
- **Queue processor throughput (`api/garmin-webhook-process.js`):** Runs every 5 minutes (`BATCH_SIZE = 20`) → **240 events/hour** ceiling. Activity events are prioritized over health events with a 14-day window; health events use a 24-hour window.
- **Token rotation safety:** Phase 0 fixed the token-refresh lock race in `api/utils/garmin/tokenManager.js` (re-reads `refresh_token` after acquiring the DB lock, enforces a 15s fetch timeout, and always releases the lock in `finally`).

## 2. Scaling Triggers & Staged Actions

### Trigger A: Queue lag > 15 minutes during weekend peaks (~250+ active Garmin riders)
1. Add a Postgres RPC (`claim_garmin_webhook_events(batch_size INT, lease_seconds INT)`) using `FOR UPDATE SKIP LOCKED` with a `claimed_until TIMESTAMPTZ` column on `garmin_webhook_events`.
2. Switch `api/garmin-webhook-process.js` to call the RPC (with fallback to the existing `SELECT` if the RPC isn't present), raise `BATCH_SIZE` to `50`, and set cron cadence to every 1–2 minutes (`1,500–3,000 events/hour`).
3. Verify on a staging Supabase branch with synthetic bursts before deploying to production.

### Trigger B: Approaching 700 / 1,000 connected Garmin users
1. Submit Garmin Developer Program **Production / Enterprise** upgrade application (allow 3–6 weeks for review).
2. Send Garmin's required 30-day advance notice prior to Google Play TWA launch (see `docs/play-store-twa-release.md`).

### Trigger C: Resolving `garmin2` Split-Brain
- `api/garmin2-*` endpoints and `*_PING` event tagging in `cloudflare-workers/garmin-webhook` are currently dormant (`api/garmin2-pull.js` is not scheduled in `vercel.json`).
- Before deleting or activating `garmin2`, verify zero rows in `garmin_webhook_events` with `event_type LIKE '%_PING'` are waiting on pull processing.
