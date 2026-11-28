-- Migration 141: rider corrections for roads (Phase 3, "Why this road")
--
-- docs/COMFORT-ROUTING-SPEC.md §6 ("ground truth: 'felt sketchy' reports")
-- and docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md Phase 3 item 2.
--
-- A rider looking at a road in the inspector can say what it's actually
-- made of (surface) or how it felt compared with what we showed (comfort).
-- One row per rider, way and kind: re-reporting replaces the rider's answer.
--
-- Who a correction affects (decision 2026-11-28):
--   * the rider's own report applies to their routes immediately;
--   * everyone sees it once 3 different riders agree — road_comfort_consensus
--     below. A value wins only with at least 3 reports AND more than any
--     other value for the same way, so a split vote changes nothing.
--
-- way_geometry (and its bbox) is the OSM way's line at report time. Most
-- route tags come from BRouter, whose ways have no OSM id, so corrections
-- are matched to a route by proximity to this line, not by id.
--
-- Only api/road-comfort-reports.js reads and writes this, with the service
-- role and user_id from the verified token. RLS still limits direct access
-- to a rider's own rows; the consensus view is not granted to anon or
-- authenticated.
--
-- APPLY BY HAND and confirm. Applied to production 2026-11-28; table, view,
-- constraints, RLS and the view's missing anon/authenticated grants were
-- confirmed with read-only queries.

CREATE TABLE IF NOT EXISTS public.road_comfort_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  osm_way_id    bigint NOT NULL CHECK (osm_way_id > 0),
  kind          text NOT NULL CHECK (kind IN ('surface', 'comfort')),
  surface       text CHECK (surface IN ('paved', 'gravel', 'unpaved')),
  felt          text CHECK (felt IN ('easier', 'as_shown', 'harder')),
  way_geometry  jsonb NOT NULL,
  min_lng       double precision NOT NULL,
  min_lat       double precision NOT NULL,
  max_lng       double precision NOT NULL,
  max_lat       double precision NOT NULL,
  route_id      uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT road_comfort_reports_value_check CHECK (
    (kind = 'surface' AND surface IS NOT NULL AND felt IS NULL)
    OR (kind = 'comfort' AND felt IS NOT NULL AND surface IS NULL)
  ),
  CONSTRAINT road_comfort_reports_one_per_rider UNIQUE (user_id, osm_way_id, kind)
);

CREATE INDEX IF NOT EXISTS road_comfort_reports_way_idx
  ON public.road_comfort_reports (osm_way_id, kind);
CREATE INDEX IF NOT EXISTS road_comfort_reports_bbox_idx
  ON public.road_comfort_reports (min_lng, max_lng, min_lat, max_lat);

ALTER TABLE public.road_comfort_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS road_comfort_reports_select_own ON public.road_comfort_reports;
CREATE POLICY road_comfort_reports_select_own ON public.road_comfort_reports
  FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS road_comfort_reports_insert_own ON public.road_comfort_reports;
CREATE POLICY road_comfort_reports_insert_own ON public.road_comfort_reports
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS road_comfort_reports_update_own ON public.road_comfort_reports;
CREATE POLICY road_comfort_reports_update_own ON public.road_comfort_reports
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS road_comfort_reports_delete_own ON public.road_comfort_reports;
CREATE POLICY road_comfort_reports_delete_own ON public.road_comfort_reports
  FOR DELETE USING (auth.uid() = user_id);

-- The agreed value per way and kind, once 3 riders agree.
CREATE OR REPLACE VIEW public.road_comfort_consensus
WITH (security_invoker = true) AS
WITH votes AS (
  SELECT osm_way_id,
         kind,
         COALESCE(surface, felt) AS value,
         COUNT(DISTINCT user_id)::int AS report_count,
         MAX(updated_at) AS last_reported_at
  FROM public.road_comfort_reports
  GROUP BY osm_way_id, kind, COALESCE(surface, felt)
),
ranked AS (
  SELECT v.*,
         ROW_NUMBER() OVER w AS rn,
         LEAD(report_count) OVER w AS runner_up
  FROM votes v
  WINDOW w AS (PARTITION BY osm_way_id, kind ORDER BY report_count DESC, value)
)
SELECT r.osm_way_id,
       r.kind,
       r.value,
       r.report_count,
       r.last_reported_at,
       g.way_geometry,
       g.min_lng,
       g.min_lat,
       g.max_lng,
       g.max_lat
FROM ranked r
JOIN LATERAL (
  SELECT x.way_geometry, x.min_lng, x.min_lat, x.max_lng, x.max_lat
  FROM public.road_comfort_reports x
  WHERE x.osm_way_id = r.osm_way_id AND x.kind = r.kind
  ORDER BY x.updated_at DESC
  LIMIT 1
) g ON true
WHERE r.rn = 1
  AND r.report_count >= 3
  AND (r.runner_up IS NULL OR r.report_count > r.runner_up);

REVOKE ALL ON public.road_comfort_consensus FROM anon, authenticated;
