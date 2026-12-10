-- 147_road_shoulder_reports.sql
--
-- Riders can say whether a road has a rideable shoulder (2026-12).
--
-- OpenStreetMap often leaves shoulders unmapped: North 95th Street north of
-- Boulder has a wide shoulder, mapped as a bike lane on the ways either side
-- and not at all on the 640 m between them, so the comfort check read that
-- stretch as a main highway with no room to ride. A rider's "yes, there's a
-- shoulder" (or "no, there isn't") now joins the surface and comfort reports
-- of migration 141: it applies to the rider's own routes at once and to
-- everyone once 3 riders agree (road_comfort_consensus).
--
-- Adds kind 'shoulder' with a `shoulder` value column ('yes' | 'no'), widens
-- the one-value-per-kind check, and adds the column to the consensus value.
-- Safe to re-run. Apply by hand, then `npm run audit:schema`.

ALTER TABLE public.road_comfort_reports
  ADD COLUMN IF NOT EXISTS shoulder text;

ALTER TABLE public.road_comfort_reports
  DROP CONSTRAINT IF EXISTS road_comfort_reports_shoulder_check;
ALTER TABLE public.road_comfort_reports
  ADD CONSTRAINT road_comfort_reports_shoulder_check CHECK (shoulder IN ('yes', 'no'));

-- The inline CHECK on `kind` from migration 141 has a generated name.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.road_comfort_reports'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%kind%'
      AND conname <> 'road_comfort_reports_value_check'
  LOOP
    EXECUTE format('ALTER TABLE public.road_comfort_reports DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE public.road_comfort_reports
  ADD CONSTRAINT road_comfort_reports_kind_check CHECK (kind IN ('surface', 'comfort', 'shoulder'));

ALTER TABLE public.road_comfort_reports
  DROP CONSTRAINT IF EXISTS road_comfort_reports_value_check;
ALTER TABLE public.road_comfort_reports
  ADD CONSTRAINT road_comfort_reports_value_check CHECK (
    (kind = 'surface' AND surface IS NOT NULL AND felt IS NULL AND shoulder IS NULL)
    OR (kind = 'comfort' AND felt IS NOT NULL AND surface IS NULL AND shoulder IS NULL)
    OR (kind = 'shoulder' AND shoulder IS NOT NULL AND surface IS NULL AND felt IS NULL)
  );

-- Same view as 141, with the shoulder value counted.
CREATE OR REPLACE VIEW public.road_comfort_consensus
WITH (security_invoker = true) AS
WITH votes AS (
  SELECT osm_way_id,
         kind,
         COALESCE(surface, felt, shoulder) AS value,
         COUNT(DISTINCT user_id)::int AS report_count,
         MAX(updated_at) AS last_reported_at
  FROM public.road_comfort_reports
  GROUP BY osm_way_id, kind, COALESCE(surface, felt, shoulder)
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
