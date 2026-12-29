-- migrations/158_calendar_history.sql — the past of a subscribed calendar is
-- kept (#901).
--
-- An ICS or CalDAV sync removed every event older than the 30 days it asks
-- for. Now what was read once stays (src/lib/calendar-history.ts), for two
-- years; purge_calendar_history() removes older ones once a night, together
-- with the recycle bin (api/cron/purge-recycle-bin).
--
-- history_from: the first day this calendar's events are held from. NULL until
-- its past was read, once, up to a year back; so the calendars there are read
-- it at their next sync.
-- history_reads_left: how often that read is still tried when the server does
-- not answer it. NULL: it was not tried yet.
-- history_full_sync_at: last_full_sync_at once more, written by the versions
-- that keep the past. When the two differ, an older version read the calendar
-- in full in between and deleted its past, which is then read again.
--
-- Never removed: an event made here that its calendar's server never got, one
-- with a change that was not sent, and one that began long ago and still runs.
-- Google's calendars have a range of their own, and local ones keep everything.
--
-- Additive and idempotent.

ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS history_from DATE;
ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS history_reads_left SMALLINT;
ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS history_full_sync_at TIMESTAMPTZ;

COMMENT ON COLUMN public.calendars.history_from IS
  'First day this ICS/CalDAV calendar''s events are held from; NULL until its past was read once.';
COMMENT ON COLUMN public.calendars.history_reads_left IS
  'How often reading an ICS/CalDAV calendar''s past is still tried; NULL: not tried yet.';
COMMENT ON COLUMN public.calendars.history_full_sync_at IS
  'last_full_sync_at as a version that keeps the past wrote it; another value there means an older version read since.';

CREATE OR REPLACE FUNCTION public.purge_calendar_history()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  fam RECORD;
  n INTEGER;
  total INTEGER := 0;
BEGIN
  FOR fam IN SELECT id FROM public.families LOOP
    BEGIN
      DELETE FROM public.events e USING public.calendars c
       WHERE c.family_id = fam.id AND e.calendar_id = c.id
         AND ((c.ics_url IS NOT NULL AND e.google_event_id LIKE 'ics:%')
              OR (c.caldav_url IS NOT NULL AND e.google_event_id LIKE 'caldav:%'))
         AND e.unsent_at IS NULL
         -- CALENDAR_HISTORY_DAYS in src/lib/calendar-sync-range.ts
         AND e.start_at < now() - INTERVAL '731 days' AND e.end_at < now() - INTERVAL '731 days';
      GET DIAGNOSTICS n = ROW_COUNT;
      total := total + n;
    EXCEPTION WHEN OTHERS THEN
      -- One family's rows stop nobody else's clean-up (as in 145).
      RAISE WARNING 'purge_calendar_history: family % skipped: %', fam.id, SQLERRM;
    END;
  END LOOP;
  RETURN total;
END $$;

REVOKE ALL ON FUNCTION public.purge_calendar_history() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.purge_calendar_history() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.purge_calendar_history() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.purge_calendar_history() TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
