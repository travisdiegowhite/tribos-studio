-- Migration 144: personal heatmap cells (Phase 3 item 7)
--
-- docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md Phase 3 item 7. The route builder can
-- show where a rider has ridden (or run), built ONLY from that rider's own
-- activities. Nothing here is pooled across riders: the Strava API agreement
-- and the Garmin program terms forbid aggregating their data across users.
--
-- ride_heat_cells holds one row per rider, sport, level and tile cell
-- (api/utils/rideHeat/grid.js: levels 19/17/15/13, ~58 m to ~3.7 km). It is
-- derived entirely from activities.map_summary_polyline, so it can be dropped
-- and rebuilt at any time; api/ride-heat.js rebuilds when activities are
-- deleted or hidden, and provider disconnects clear it (clearRideHeat).
--
-- ride_heat_add() adds counts in SQL (rides = rides + excluded.rides), so two
-- increments never lose a count. Only the service role calls it.
--
-- Read and written only by api/ride-heat.js with the service role and user_id
-- from the verified token. RLS is on with no policies: the browser can't read
-- these tables directly.
--
-- APPLY BY HAND and confirm. Applied to production 2026-11-30; both tables (RLS
-- on, no anon/authenticated grants), their primary keys and ride_heat_add
-- (SECURITY INVOKER, service_role only) were confirmed with read-only queries.
-- The feature is PAUSED (docs/PERSONAL-HEATMAP-PLAN.md): no code reads or
-- writes these tables yet, so they are empty.

CREATE TABLE IF NOT EXISTS public.ride_heat_cells (
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sport        text NOT NULL CHECK (sport IN ('cycling', 'running')),
  z            smallint NOT NULL,
  x            integer NOT NULL,
  y            integer NOT NULL,
  rides        integer NOT NULL DEFAULT 0,
  last_ridden  date,
  PRIMARY KEY (user_id, sport, z, x, y)
);

CREATE TABLE IF NOT EXISTS public.ride_heat_state (
  user_id            uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'ready')),
  built_count        integer NOT NULL DEFAULT 0,
  built_through      timestamptz,
  cursor_created_at  timestamptz,
  cursor_id          uuid,
  target_count       integer NOT NULL DEFAULT 0,
  providers          text[] NOT NULL DEFAULT '{}',
  lease_until        timestamptz,
  version            integer NOT NULL DEFAULT 1,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ride_heat_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_heat_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_heat_cells FROM anon, authenticated;
REVOKE ALL ON public.ride_heat_state FROM anon, authenticated;

-- p_rows: [{ "sport": "cycling", "z": 19, "x": 1, "y": 2, "rides": 3, "last_ridden": "2026-11-01" }, …]
CREATE OR REPLACE FUNCTION public.ride_heat_add(p_user uuid, p_rows jsonb)
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  WITH ins AS (
    INSERT INTO public.ride_heat_cells AS c (user_id, sport, z, x, y, rides, last_ridden)
    SELECT p_user, r.sport, r.z, r.x, r.y, r.rides, r.last_ridden
    FROM jsonb_to_recordset(p_rows) AS r(sport text, z smallint, x integer, y integer, rides integer, last_ridden date)
    ON CONFLICT (user_id, sport, z, x, y) DO UPDATE
      SET rides = c.rides + excluded.rides,
          last_ridden = GREATEST(c.last_ridden, excluded.last_ridden)
    RETURNING 1
  )
  SELECT count(*)::integer FROM ins;
$$;

REVOKE ALL ON FUNCTION public.ride_heat_add(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ride_heat_add(uuid, jsonb) TO service_role;
