-- migrations/148_calendars_school_and_feed_address.sql — two switches where
-- one was, and a feed's address written by the server only (#901).
--
-- closes_school: whether there is no school on the days of a calendar's
-- events. Until now `is_holidays` said both "looks like a holiday" and "no
-- school". NULL means "as is_holidays says", so every calendar there is, one
-- from an older backup and one marked by an older image keep today's
-- behaviour; saving the calendar's settings writes true or false. Nothing is
-- filled in here.
--
-- ics_url: 131 keeps a CalDAV calendar's address to the server. A calendar
-- feed's address is written the same way now, through /api/calendar/feeds,
-- which asks for the settings PIN. anon and authenticated are refused with
-- 42501, as a missing grant is. The service role (the app's routes and syncs,
-- an older image's too), migrations and a restore pass, and so does any
-- browser write that leaves the address alone. A trigger of its own: 131's
-- stays as it is, and is applied again whenever an earlier file changes.
--
-- SECURITY INVOKER on purpose: current_user is then the role the statement
-- runs as. Additive and idempotent.

ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS closes_school BOOLEAN;

COMMENT ON COLUMN public.calendars.closes_school IS
  'No school on the days of this calendar''s events; NULL: as is_holidays says.';

CREATE OR REPLACE FUNCTION public.calendars_feed_address_server_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     AND NEW.ics_url IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.ics_url END) THEN
    RAISE EXCEPTION 'a calendar feed''s address is set by the server only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS calendars_feed_address_server_only ON public.calendars;
CREATE TRIGGER calendars_feed_address_server_only
  BEFORE INSERT OR UPDATE ON public.calendars
  FOR EACH ROW EXECUTE FUNCTION public.calendars_feed_address_server_only();
