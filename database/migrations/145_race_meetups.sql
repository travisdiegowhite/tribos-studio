-- Migration 145: Race meetups — The Cafe at races.
--
-- Riders say they're going to an event in event_catalog (130/131/137), post
-- meetups there (shakeout ride, course recon, carpool, lodging, post-race), and
-- talk in a race thread that reuses the community forum (105).
--
-- Logged-in only: every table policy is TO authenticated. The one exception is
-- event_invite_preview (section 6): a logged-out visitor opening an invite link
-- sees the race name, date and going count, and nothing else.
--
-- Meetup times are a local wall-clock date + time AT THE RACE, never a
-- timestamptz. A 7:00 shakeout in Emporia is 7:00 to everyone reading it, and
-- there is no UTC conversion to slip a day (see the off-by-one date history).
--
-- Re-runnable: policies are dropped before they are created and the profile
-- FKs are added only when missing.
--
-- APPLY BY HAND, then confirm with `npm run audit:schema`. See docs/race-meetups.md.

-- ============================================================================
-- 1. Link saved races to the catalog
-- ============================================================================
-- Until now, adding an event from Train → Find an event only pre-filled the
-- race_goals form, so nothing knew which catalog event a goal was for.
ALTER TABLE public.race_goals
  ADD COLUMN IF NOT EXISTS catalog_event_id TEXT
  REFERENCES public.event_catalog(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_race_goals_catalog_event
  ON public.race_goals(catalog_event_id) WHERE catalog_event_id IS NOT NULL;

-- Backfill exact name + date matches only. Fuzzy matches stay NULL.
UPDATE public.race_goals g
SET catalog_event_id = e.id
FROM public.event_catalog e
WHERE g.catalog_event_id IS NULL
  AND lower(trim(g.name)) = lower(trim(e.name))
  AND g.race_date = e.event_date;

-- ============================================================================
-- 2. Who's going
-- ============================================================================
-- Separate from race_goals on purpose: crew, spectators and people still
-- deciding are "going" without it being a training goal, and saving a race to
-- your season is private until you choose to show up on the race page.
CREATE TABLE IF NOT EXISTS public.event_attendees (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      TEXT NOT NULL REFERENCES public.event_catalog(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'going' CHECK (status IN ('going', 'interested')),
  distance_mi   NUMERIC,
  -- false = tracking it for yourself; hidden from everyone else
  show_on_page  BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_attendees_user_id_profile_fkey') THEN
    ALTER TABLE public.event_attendees
      ADD CONSTRAINT event_attendees_user_id_profile_fkey
      FOREIGN KEY (user_id) REFERENCES public.user_profiles(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_event_attendees_event ON public.event_attendees(event_id);
CREATE INDEX IF NOT EXISTS idx_event_attendees_user ON public.event_attendees(user_id);

ALTER TABLE public.event_attendees ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_attendees read" ON public.event_attendees;
CREATE POLICY "event_attendees read" ON public.event_attendees
  FOR SELECT TO authenticated
  USING (show_on_page OR user_id = auth.uid());

DROP POLICY IF EXISTS "event_attendees insert own" ON public.event_attendees;
CREATE POLICY "event_attendees insert own" ON public.event_attendees
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "event_attendees update own" ON public.event_attendees;
CREATE POLICY "event_attendees update own" ON public.event_attendees
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "event_attendees delete own" ON public.event_attendees;
CREATE POLICY "event_attendees delete own" ON public.event_attendees
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ============================================================================
-- 3. Meetups
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.event_meetups (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      TEXT NOT NULL REFERENCES public.event_catalog(id) ON DELETE CASCADE,
  host_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN
                  ('shakeout', 'course_recon', 'carpool', 'lodging', 'post_race', 'other')),
  title         TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  details       TEXT CHECK (char_length(details) <= 1000),
  -- Local wall-clock at the race. No time zone, ever.
  meet_date     DATE NOT NULL,
  meet_time     TIME,
  place_name    TEXT CHECK (char_length(place_name) <= 120),
  place_lat     NUMERIC,
  place_lng     NUMERIC,
  -- Optional Tribos route (shakeout loop, recon of the course). The app must
  -- make a private route 'unlisted' (with the host's OK) before attaching it,
  -- or attendees can't open it.
  route_id      UUID REFERENCES public.routes(id) ON DELETE SET NULL,
  capacity      INTEGER CHECK (capacity IS NULL OR capacity BETWEEN 2 AND 100),
  cancelled_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_meetups_host_id_profile_fkey') THEN
    ALTER TABLE public.event_meetups
      ADD CONSTRAINT event_meetups_host_id_profile_fkey
      FOREIGN KEY (host_id) REFERENCES public.user_profiles(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_event_meetups_event ON public.event_meetups(event_id, meet_date);
CREATE INDEX IF NOT EXISTS idx_event_meetups_host ON public.event_meetups(host_id);
CREATE INDEX IF NOT EXISTS idx_event_meetups_route ON public.event_meetups(route_id) WHERE route_id IS NOT NULL;

ALTER TABLE public.event_meetups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_meetups read" ON public.event_meetups;
CREATE POLICY "event_meetups read" ON public.event_meetups
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "event_meetups insert own" ON public.event_meetups;
CREATE POLICY "event_meetups insert own" ON public.event_meetups
  FOR INSERT TO authenticated WITH CHECK (host_id = auth.uid());

DROP POLICY IF EXISTS "event_meetups update host" ON public.event_meetups;
CREATE POLICY "event_meetups update host" ON public.event_meetups
  FOR UPDATE TO authenticated
  USING (host_id = auth.uid()) WITH CHECK (host_id = auth.uid());

DROP POLICY IF EXISTS "event_meetups delete host" ON public.event_meetups;
CREATE POLICY "event_meetups delete host" ON public.event_meetups
  FOR DELETE TO authenticated USING (host_id = auth.uid());

-- ============================================================================
-- 4. Meetup RSVPs
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.event_meetup_rsvps (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meetup_id   UUID NOT NULL REFERENCES public.event_meetups(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (meetup_id, user_id)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_meetup_rsvps_user_id_profile_fkey') THEN
    ALTER TABLE public.event_meetup_rsvps
      ADD CONSTRAINT event_meetup_rsvps_user_id_profile_fkey
      FOREIGN KEY (user_id) REFERENCES public.user_profiles(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_event_meetup_rsvps_meetup ON public.event_meetup_rsvps(meetup_id);
CREATE INDEX IF NOT EXISTS idx_event_meetup_rsvps_user ON public.event_meetup_rsvps(user_id);

ALTER TABLE public.event_meetup_rsvps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_meetup_rsvps read" ON public.event_meetup_rsvps;
CREATE POLICY "event_meetup_rsvps read" ON public.event_meetup_rsvps
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "event_meetup_rsvps insert own" ON public.event_meetup_rsvps;
CREATE POLICY "event_meetup_rsvps insert own" ON public.event_meetup_rsvps
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "event_meetup_rsvps delete own" ON public.event_meetup_rsvps;
CREATE POLICY "event_meetup_rsvps delete own" ON public.event_meetup_rsvps
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Capacity is enforced in the database so two last-second RSVPs can't both
-- win: the meetup row is locked, so the second insert waits for the first and
-- then sees its row in the count. A cancelled meetup takes no RSVPs.
CREATE OR REPLACE FUNCTION public.enforce_meetup_capacity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cap INTEGER;
  cancelled TIMESTAMPTZ;
  taken INTEGER;
BEGIN
  SELECT capacity, cancelled_at INTO cap, cancelled
  FROM public.event_meetups WHERE id = NEW.meetup_id FOR UPDATE;
  IF cancelled IS NOT NULL THEN
    RAISE EXCEPTION 'meetup_cancelled' USING ERRCODE = 'check_violation';
  END IF;
  IF cap IS NOT NULL THEN
    SELECT count(*) INTO taken FROM public.event_meetup_rsvps WHERE meetup_id = NEW.meetup_id;
    IF taken >= cap THEN
      RAISE EXCEPTION 'meetup_full' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_meetup_capacity ON public.event_meetup_rsvps;
CREATE TRIGGER trg_enforce_meetup_capacity
  BEFORE INSERT ON public.event_meetup_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.enforce_meetup_capacity();

-- ============================================================================
-- 5. Race discussion = forum threads tagged with an event
-- ============================================================================
-- Reuses forum posts, reactions, reads and notifications as they are. A race's
-- threads are forum_threads WHERE event_id = <slug>, filed under 'race-prep'.
ALTER TABLE public.forum_threads
  ADD COLUMN IF NOT EXISTS event_id TEXT
  REFERENCES public.event_catalog(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_forum_threads_event
  ON public.forum_threads(event_id, last_activity_at DESC) WHERE event_id IS NOT NULL;

-- ============================================================================
-- 6. Functions the race page and the list need
-- ============================================================================

-- Names for the people on one race page. user_profiles is readable only by
-- its owner (production policy "Users can view own profile"), so a PostgREST
-- embed of another rider's profile comes back null. This returns a display
-- name and avatar for exactly the people the page shows, and nobody else:
-- visible attendees (and the caller), meetup hosts, RSVPs to the race's
-- meetups, and authors of the race's threads.
CREATE OR REPLACE FUNCTION public.event_people(p_event_id TEXT)
RETURNS TABLE (user_id UUID, name TEXT, avatar_url TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ids AS (
    SELECT a.user_id FROM public.event_attendees a
      WHERE a.event_id = p_event_id AND (a.show_on_page OR a.user_id = auth.uid())
    UNION
    SELECT m.host_id FROM public.event_meetups m WHERE m.event_id = p_event_id
    UNION
    SELECT r.user_id FROM public.event_meetup_rsvps r
      JOIN public.event_meetups m ON m.id = r.meetup_id
      WHERE m.event_id = p_event_id
    UNION
    SELECT t.author_id FROM public.forum_threads t WHERE t.event_id = p_event_id
  )
  SELECT up.id,
         coalesce(nullif(trim(up.community_display_name), ''), nullif(trim(up.display_name), ''), 'Rider'),
         up.avatar_url
  FROM ids JOIN public.user_profiles up ON up.id = ids.user_id
  WHERE auth.uid() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.event_people(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_people(TEXT) TO authenticated;

-- Going / interested counts for the list, grouped in the database so the list
-- doesn't download every attendee row. SECURITY INVOKER: RLS applies, and
-- only visible attendees are counted.
CREATE OR REPLACE FUNCTION public.event_attendee_counts(p_event_ids TEXT[])
RETURNS TABLE (event_id TEXT, going INTEGER, interested INTEGER)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT a.event_id,
         count(*) FILTER (WHERE a.status = 'going')::int,
         count(*) FILTER (WHERE a.status = 'interested')::int
  FROM public.event_attendees a
  WHERE a.event_id = ANY (p_event_ids) AND a.show_on_page
  GROUP BY a.event_id;
$$;

REVOKE ALL ON FUNCTION public.event_attendee_counts(TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_attendee_counts(TEXT[]) TO authenticated;

-- The signup gate for a logged-out visitor on an invite link: the race name,
-- its date with the date status (so an estimate never looks official), and
-- how many riders show themselves as going. No names, meetups or threads.
CREATE OR REPLACE FUNCTION public.event_invite_preview(p_event_id TEXT)
RETURNS TABLE (
  id TEXT,
  name TEXT,
  event_date DATE,
  date_status TEXT,
  date_label TEXT,
  previous_date DATE,
  going INTEGER
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.id, e.name, e.event_date, e.date_status, e.date_label, e.previous_date,
         (SELECT count(*)::int FROM public.event_attendees a
            WHERE a.event_id = e.id AND a.status = 'going' AND a.show_on_page)
  FROM public.event_catalog e
  WHERE e.id = p_event_id;
$$;

REVOKE ALL ON FUNCTION public.event_invite_preview(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.event_invite_preview(TEXT) TO anon, authenticated;

-- ============================================================================
-- Check after applying:
-- SELECT count(*) FROM public.race_goals WHERE catalog_event_id IS NOT NULL;
-- SELECT tablename FROM pg_tables WHERE tablename LIKE 'event_%';
-- SELECT * FROM public.event_invite_preview('unbound-gravel-ks');
-- ============================================================================
