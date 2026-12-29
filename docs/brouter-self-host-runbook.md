# Self-hosted BRouter — runbook

The Route Builder's gravel routing, quiet-line alternates and road-tag
analysis all call BRouter (`src/utils/brouter.js`). The public `brouter.de`
instance has no SLA and runs stock profiles only. This runbook stands up the
Tribos instance on Fly.io: the upstream server image, the contiguous-US
tiles on a volume, and the Tribos profiles from `routing-profiles/`.

Design summary (see `docs/route-quality-brainstorm.md`, Track B item 7):

| Piece | Where | Notes |
|---|---|---|
| Container | `deploy/brouter/Dockerfile` | BRouter built from the pinned tag `BROUTER_REF` (v1.7.9) on `eclipse-temurin:17-jre-jammy` + `curl`, profiles, sync + entrypoint scripts |
| Tiles | `deploy/brouter/sync-segments.sh` | 12 × 5 five-degree `.rd5` squares (W125–W70 × N25–N45); ocean squares 404 and are skipped; ≈ 3 GB |
| Refresh | `deploy/brouter/entrypoint.sh` | syncs on an empty volume, then weekly (`RESYNC_INTERVAL_S`); `curl -z` only fetches newer tiles |
| App | `deploy/brouter/fly.toml` | `tribos-brouter`, region `dfw` (Fly retired `den`), 2 GB shared-cpu-2x, volume `brouter_segments` at `/segments4`, health check routes a 2 km Boulder pair |
| Profiles | `routing-profiles/tribos-road.brf`, `tribos-gravel.brf` | copied into `/profiles2`; also uploaded at runtime as custom profiles by the client, so a profile change needs no redeploy |
| Client | `src/utils/brouter.js`, `src/utils/brouterProfiles.ts` | server list `[VITE_BROUTER_URL, brouter.de]`, circuit breaker, Tribos rendering + upload cache |
| Monitor | `api/brouter-health-monitor.js` | hourly at :15; pages Sentry `brouter.self_hosted_down` after two failed checks, `brouter.slow` over 8 s |
| State | `database/migrations/126_system_health_checks.sql` | consecutive-failure count; apply by hand |

## First deploy

Run from the **repo root** (the Docker build context must include
`routing-profiles/`; the root `.dockerignore` keeps everything else out).

Prerequisites: flyctl (`brew install flyctl`, or
`curl -L https://fly.io/install.sh | sh`) and a Fly account with a payment
method (≈ $12–18 / month, see Operate).

```bash
fly auth login
fly apps create tribos-brouter
fly volumes create brouter_segments --size 5 --region dfw -a tribos-brouter
fly deploy . --config deploy/brouter/fly.toml --dockerfile deploy/brouter/Dockerfile -a tribos-brouter --detach
```

- `fly apps create` (not `fly launch`) never rewrites `fly.toml`, which is
  the source of truth.
- App names are global on Fly. If `tribos-brouter` is taken, pick another,
  set `app =` in `deploy/brouter/fly.toml`, and use that host
  (`https://<name>.fly.dev`) everywhere below.
- The `.` makes the repo root the build context, so the Dockerfile can copy
  `routing-profiles/` (the root `.dockerignore` keeps everything else out).
- `--detach` returns at once. The first boot syncs the tiles before the server
  starts, which takes 10–30 minutes depending on brouter.de's upload speed,
  and a monitored deploy can give up waiting and report a failure that isn't
  one.

The server isn't listening during the sync, so Fly's health check (grace
period 60 s, Fly's maximum) reports it unhealthy until the sync finishes;
that is expected. If the machine restarts mid-sync it resumes (tiles
already on the volume are skipped). Watch it:

```bash
fly logs -a tribos-brouter
# … "segments: 47 downloaded, 0 up to date, 13 not on upstream (ocean), 0 failed"
# … "segments: 3.1G in /segments4"
```

## Verify

```bash
BASE=https://tribos-brouter.fly.dev
# 1. a route, with tag rows (the second element of "messages" is the header)
curl -s "$BASE/brouter?lonlats=-105.2705,40.0150|-105.2500,40.0300&profile=trekking&alternativeidx=0&format=geojson" \
  | python3 -c 'import json,sys; f=json.load(sys.stdin)["features"][0]; print(f["properties"]["track-length"], "m,", len(f["properties"]["messages"]), "rows")'
# 2. the Tribos profiles route (named copies and runtime uploads)
BROUTER_URL=$BASE node scripts/validate-brouter-profiles.mjs
# 3. CORS for the browser
curl -sI "$BASE/brouter?lonlats=-105.27,40.015|-105.25,40.03&profile=trekking&alternativeidx=0&format=geojson" | grep -i access-control
```

The validator uploads each template at its default parameters, routes the
Erie → Boulder pair and prints the distance and the WayTags keys seen. It
must list `maxspeed`, `lanes`, `lit` and `sidewalk` — the Tribos profiles
reference them so that BRouter emits them, which is what gives every
BRouter-built route a better traffic-stress score.

## Point the app at it

In Vercel → Project → Settings → Environment Variables (Production and
Preview):

| Variable | Value | Effect |
|---|---|---|
| `VITE_BROUTER_URL` | `https://tribos-brouter.fly.dev` | the browser tries our server first, brouter.de second |
| `BROUTER_URL` | same | the hourly health monitor probes it (skips when unset) |
| `VITE_BROUTER_TRIBOS_PROFILES` | `true` once live | uploads Tribos Comfort 1–5 profiles (`routing-profiles/*.brf`) for BRouter requests |
| `VITE_BROUTER_PRIMARY_ROAD` | `true` for Phase 3c cutover | makes BRouter + `tribos-road.brf` (Comfort 1–5, avoid main/unpaved, hills) primary for road & commuting, with Stadia Maps → Mapbox fallback |
| `STADIA_API_KEY` | the Stadia key (server-side) | `/api/stadia-route` adds it; the browser stops needing one |
| `VITE_ROUTING_PROXY` | `true` once `BROUTER_URL` and `STADIA_API_KEY` are set | the browser routes only through `/api/brouter`, `/api/brouter/profile` and `/api/stadia-route` |

### The routing proxy (2026-11)

`api/brouter.js` and `api/brouter/profile.js` pass requests through to
`BROUTER_URL` (else brouter.de) unchanged; `api/stadia-route.js` adds the
server-side Stadia key to an allow-listed body. All three apply
`api/utils/routingQuota.js`: a verified rider gets `RATE_LIMITS.ROUTING_USER`
(1500/h), a guest `RATE_LIMITS.ROUTING_GUEST` (150/h per IP, about a dozen
routing-landing plans). A refusal is a 429 with `error: 'routing_rate_limited'`;
the client fires `tribos:routing-rate-limited` and does not fall back to a
direct server (that would bypass the limit). With the proxy on,
`VITE_BROUTER_URL` is no longer read by the browser. After the proxy is live,
delete `VITE_STADIA_API_KEY` from Vercel and redeploy.

Redeploy the app (Vite bakes `VITE_*` at build time) and purge the
Cloudflare cache as usual. Migration 126 was applied to production on
2026-11-27 (confirm with `npm run audit:schema`); without it the monitor pages on every failed hour
instead of after two.

## Operate

- **Rollback**: unset `VITE_BROUTER_URL` and redeploy. Nothing else changes;
  the client already falls back to brouter.de on its own, and a server that
  fails twice is skipped for five minutes even before the rollback.
- **Refresh tiles by hand**: `fly ssh console -a tribos-brouter -C "/app/sync-segments.sh"`.
  The weekly loop does this on its own; upstream tiles refresh about weekly.
- **Upgrade BRouter**: bump `BROUTER_REF` in `deploy/brouter/Dockerfile`
  to a newer release tag and `fly deploy`. **The tiles and the jar must agree
  on the lookup version**: compare the first line of
  `https://brouter.de/brouter/profiles2/lookups.dat` with
  `misc/profiles2/lookups.dat` at the tag. A mismatch answers every route
  with "lookup version mismatch (old rd5?)". That is why the image isn't
  `ghcr.io/abrensch/brouter:latest`: on 2026-12-05 it was BRouter 1.7.8
  (lookup version 10) against version-11 tiles, on a Debian 11 base whose
  security archive 404s on apt-get. Custom profile ids are cached client-side per server and
  re-uploaded when the server no longer knows them, so an upgrade needs no
  client change.
- **Change a profile**: edit `routing-profiles/*.brf`, run the validator
  against brouter.de, commit. Clients render and upload the new text on their
  next request (the cache key is the text's hash). `fly deploy` refreshes the
  named copies in `/profiles2` too, which only the validator's named-profile
  check and manual curls use.
- **Memory**: `JAVA_OPTS` caps the heap at 1400 MB on a 2 GB machine.
  `-DmaxRunningTime=60` aborts any single route after 60 s. Bump the VM to
  `shared-cpu-4x` / 4 GB if `fly logs` shows OOM kills under load.
- **Cost**: ≈ $12–18 / month (shared-cpu-2x 2 GB always on, 5 GB volume,
  outbound bandwidth).

## Monitoring

`api/brouter-health-monitor.js` runs at :15 every hour, routes the Boulder
pair on `BROUTER_URL`, and requires a feature with geometry and tag rows.
Sentry alert rules to add:

| Tag | Meaning | Action |
|---|---|---|
| `brouter.self_hosted_down` | two consecutive hourly checks failed | `fly status -a tribos-brouter`, `fly logs`; riders are already on brouter.de via the client fallback |
| `brouter.slow` | check succeeded but took over 8 s | tiles syncing, or the VM is undersized |
| `brouter.health_monitor_failed` | the cron itself threw | look at the Vercel function log |

Fly's own check (`[[http_service.checks]]`) takes the machine out of
routing when the route request fails; the cron is the second opinion that
reaches Sentry.

## What is deliberately not done

- No Cloudflare in front of the Fly app; Fly's edge terminates TLS and the
  hostname is not on the `tribos.studio` zone.
- The server itself has no auth or rate limit. Rate limiting lives in the app's
  routing proxy (below); with `VITE_ROUTING_PROXY=true` the browser no longer
  calls this server directly.
- `VITE_BROUTER_PRIMARY_ROAD` defaults to `false` until explicitly set to `true`
  in Vercel Production/Preview (instant rollback by unsetting it and redeploying).
