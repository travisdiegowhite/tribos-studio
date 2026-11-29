-- Migration 143: public route discovery (Phase 3 item 6)
--
-- docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md Phase 3 item 6. Riders browse routes
-- other riders made PUBLIC near a place, ranked by comfort and fit; any rider
-- can curate public collections; riders can report a route or collection.
-- Decisions 2026-11-29:
--   * public means listed in Discover; unlisted (migration 140) never is;
--   * the first and last 300 m of a public route are hidden from everyone
--     but the owner, on by default, per route (routes.hide_ends). The trim
--     is done server-side in api/utils/routePrivacy.js;
--   * 3 reports from different riders hide a route or collection from
--     Discover until an admin reviews it.
--
-- The "Public routes are viewable" RLS policy is DROPPED below. It let the
-- browser's anon client read every column of a public route (user_id,
-- ai_prompt, waypoints and the untrimmed geometry), which would undo the
-- end trimming. Nothing in src/ read other riders' routes through it: every
-- public read goes through api/routes.js or api/route-discovery.js with the
-- service role. Do not re-add it.
--
-- All three new tables are read and written only by api/route-discovery.js
-- with the service role and user_id from the verified token. RLS limits any
-- direct access to a rider's own rows, and nothing is granted to anon.
--
-- APPLY BY HAND and confirm. Applied to production 2026-11-29; the five routes
-- columns, three tables (RLS on, own-row policies), five indexes and the
-- dropped policy were confirmed with read-only queries.

-- ── routes ───────────────────────────────────────────────────────────────
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS hide_ends boolean NOT NULL DEFAULT true;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS comfort_summary jsonb;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS discover_hidden_at timestamptz;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS discover_hidden_reason text;

COMMENT ON COLUMN public.routes.hide_ends IS
  'Hide the first and last 300 m of a shared route from everyone but the owner (api/utils/routePrivacy.js).';
COMMENT ON COLUMN public.routes.comfort_summary IS
  'Owner-computed comfort check per level 1-5: {v, levels:{"1":{within_pct,passes}..}, unknown_pct, geom_key, computed_at}.';
COMMENT ON COLUMN public.routes.published_at IS 'First time the route was made public.';
COMMENT ON COLUMN public.routes.discover_hidden_at IS 'Hidden from Discover (rider reports or an admin); the link still works.';

CREATE INDEX IF NOT EXISTS idx_routes_discover_start
  ON public.routes (start_latitude, start_longitude)
  WHERE visibility = 'public' AND is_draft = false AND discover_hidden_at IS NULL;

DROP POLICY IF EXISTS "Public routes are viewable" ON public.routes;

-- ── collections ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.route_collections (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description         text CHECK (description IS NULL OR char_length(description) <= 500),
  visibility          text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  center_lat          double precision,
  center_lng          double precision,
  discover_hidden_at  timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS route_collections_user_idx ON public.route_collections (user_id);
CREATE INDEX IF NOT EXISTS route_collections_public_center_idx
  ON public.route_collections (center_lat, center_lng)
  WHERE visibility = 'public' AND discover_hidden_at IS NULL;

CREATE TABLE IF NOT EXISTS public.route_collection_items (
  collection_id  uuid NOT NULL REFERENCES public.route_collections(id) ON DELETE CASCADE,
  route_id       uuid NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  position       integer NOT NULL DEFAULT 0,
  note           text CHECK (note IS NULL OR char_length(note) <= 200),
  added_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, route_id)
);

CREATE INDEX IF NOT EXISTS route_collection_items_route_idx ON public.route_collection_items (route_id);

ALTER TABLE public.route_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.route_collection_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS route_collections_own ON public.route_collections;
CREATE POLICY route_collections_own ON public.route_collections
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS route_collection_items_own ON public.route_collection_items;
CREATE POLICY route_collection_items_own ON public.route_collection_items
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.route_collections c WHERE c.id = collection_id AND c.user_id = auth.uid())
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.route_collections c WHERE c.id = collection_id AND c.user_id = auth.uid())
  );

-- ── reports ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.content_reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_kind  text NOT NULL CHECK (target_kind IN ('route', 'collection')),
  target_id    uuid NOT NULL,
  reason       text NOT NULL CHECK (reason IN ('unsafe', 'private_place', 'spam', 'inappropriate', 'wrong_info', 'other')),
  note         text CHECK (note IS NULL OR char_length(note) <= 300),
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolution   text CHECK (resolution IS NULL OR resolution IN ('dismissed', 'hidden')),
  CONSTRAINT content_reports_one_per_reporter UNIQUE (reporter_id, target_kind, target_id)
);

CREATE INDEX IF NOT EXISTS content_reports_target_idx
  ON public.content_reports (target_kind, target_id) WHERE resolved_at IS NULL;

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS content_reports_select_own ON public.content_reports;
CREATE POLICY content_reports_select_own ON public.content_reports
  FOR SELECT USING (auth.uid() = reporter_id);
DROP POLICY IF EXISTS content_reports_insert_own ON public.content_reports;
CREATE POLICY content_reports_insert_own ON public.content_reports
  FOR INSERT WITH CHECK (auth.uid() = reporter_id);
