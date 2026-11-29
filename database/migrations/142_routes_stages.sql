-- Migration 142: routes.stages — a route's multi-day split
--
-- Phase 3 item 5 (docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md): the route builder
-- can split a route into days (src/utils/stagePlanner.ts) and look up places
-- to stay near each day's end. The split is saved with the route so it comes
-- back on any device (decision 2026-11-29).
--
-- Shape (validated by api/routes.js normalizeStages; null = no split):
--   {
--     "settings":   { "mode": "days|distance|climbing|time", "value": n,
--                     "overnight": "either|lodging|camping" },
--     "places":     [ { id, name, category, lat, lon, km, offRoute_m,
--                       openingHours?, website? } ] | null,   -- ≤ 400
--     "failedBreaks": [int],
--     "overrides":  { "<break index>": km },                   -- manual day ends
--     "geomKey":    "<geometry hash the split was made for>"
--   }
-- Only settings, places and manual moves are stored; the day boundaries are
-- recomputed from them, so the split follows the planner's rules.
--
-- Written through api/utils/optionalColumn.js, so saving keeps working where
-- this hasn't been applied. APPLY BY HAND and confirm. Applied to production
-- 2026-11-29 and confirmed in information_schema (jsonb, nullable).

ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS stages jsonb;

COMMENT ON COLUMN public.routes.stages IS
  'Multi-day split (settings, places near day ends, manual moves, geomKey); see migration 142.';
