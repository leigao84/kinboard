-- migrations/149_events_unsent_changes.sql — a change that did not reach
-- Google or the CalDAV server is known on the event itself (#901).
--
-- An event edited on a screen is written here first and sent to its Google or
-- CalDAV calendar right after. When that failed, nothing remembered it, and
-- the next sync wrote the other calendar's old version back over it.
--
--   events.unsent_at        when the event was last changed here in a way its
--                           own calendar has not got yet; NULL: in step.
--                           Also the ticket for "this version was sent".
--   events.unsent_base      what each changed field held before, by field:
--                           title, description, location, person_id, and
--                           times (start_at, end_at, all_day, starts_on,
--                           ends_on). Compared with the other calendar, it
--                           tells whether the field was changed there too.
--   events.unsent_error     why it can never be sent (a code, see
--                           src/lib/event-unsent.ts); NULL: the next sync
--                           sends it.
--   events.unsent_tried_at  when a sync last tried, so that one event that
--                           keeps failing does not hold up the others.
--   events.sync_notice      {"fields": [...], "at": ...}: fields changed on
--                           both sides, where the other calendar's version was
--                           kept. Shown with the event until its next change.
--
-- The trigger notes the change in the same statement that makes it, so a
-- screen that is closed or offline before it could send anything leaves the
-- note behind. It acts on a screen's writes (the family token's role), and on
-- a server write that sets unsent_at itself (the Integration API). The syncs'
-- own writes pass untouched, an older image's too. A screen cannot write
-- these columns: whatever it sends for them is replaced here.
--
-- Events there are stay as they are: nobody's old event is sent anywhere by
-- this update. Additive and idempotent.

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS unsent_at TIMESTAMPTZ;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS unsent_base JSONB;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS unsent_error TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS unsent_tried_at TIMESTAMPTZ;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS sync_notice JSONB;

CREATE INDEX IF NOT EXISTS idx_events_unsent ON public.events (calendar_id) WHERE unsent_at IS NOT NULL;

COMMENT ON COLUMN public.events.unsent_at IS 'Changed here and not sent to its Google or CalDAV calendar yet; NULL: in step.';
COMMENT ON COLUMN public.events.unsent_base IS 'What the changed fields held before the change that is not sent yet.';
COMMENT ON COLUMN public.events.unsent_error IS 'Why the change can never be sent (a code, see src/lib/event-unsent.ts).';
COMMENT ON COLUMN public.events.unsent_tried_at IS 'When a sync last tried to send the change.';
COMMENT ON COLUMN public.events.sync_notice IS 'Fields changed on both sides, where the other calendar''s version was kept.';

CREATE OR REPLACE FUNCTION public.events_note_unsent() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $fn$
DECLARE
  by_screen BOOLEAN := current_user IN ('anon', 'authenticated');
  asked BOOLEAN := NEW.unsent_at IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.unsent_at IS DISTINCT FROM OLD.unsent_at);
  in_google BOOLEAN;
  before JSONB := '{}';
BEGIN
  IF NOT by_screen AND NOT asked THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.unsent_at := NULL;
    NEW.unsent_base := NULL;
    NEW.unsent_error := NULL;
    NEW.unsent_tried_at := NULL;
    NEW.sync_notice := NULL;
  ELSE
    NEW.unsent_at := OLD.unsent_at;
    NEW.unsent_base := OLD.unsent_base;
    NEW.unsent_error := OLD.unsent_error;
    NEW.unsent_tried_at := OLD.unsent_tried_at;
    NEW.sync_notice := OLD.sync_notice;
  END IF;

  -- Where the event goes, as calendarWriteMode() has it (src/lib/calendar-write-mode.ts).
  SELECT c.caldav_url IS NULL INTO in_google
    FROM public.calendars c
   WHERE c.id = NEW.calendar_id
     AND c.ics_url IS NULL
     AND NOT coalesce(c.caldav_read_only, false)
     AND (c.caldav_url IS NOT NULL OR c.google_calendar_id IS NOT NULL);
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.google_event_id IS NULL THEN
      NEW.unsent_at := clock_timestamp();
      NEW.unsent_base := '{}';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.title IS DISTINCT FROM OLD.title THEN
    before := before || jsonb_build_object('title', OLD.title);
  END IF;
  IF NEW.description IS DISTINCT FROM OLD.description THEN
    before := before || jsonb_build_object('description', OLD.description);
  END IF;
  IF NEW.location IS DISTINCT FROM OLD.location THEN
    before := before || jsonb_build_object('location', OLD.location);
  END IF;
  -- CalDAV has no field for it; its sync assigns the person.
  IF in_google AND NEW.person_id IS DISTINCT FROM OLD.person_id THEN
    before := before || jsonb_build_object('person_id', OLD.person_id);
  END IF;
  IF (NEW.start_at, NEW.end_at, NEW.all_day, NEW.starts_on, NEW.ends_on)
     IS DISTINCT FROM (OLD.start_at, OLD.end_at, OLD.all_day, OLD.starts_on, OLD.ends_on) THEN
    before := before || jsonb_build_object('times', jsonb_build_object(
      'start_at', OLD.start_at, 'end_at', OLD.end_at, 'all_day', OLD.all_day,
      'starts_on', OLD.starts_on, 'ends_on', OLD.ends_on));
  END IF;
  IF before = '{}' THEN
    RETURN NEW;
  END IF;

  -- A field changed twice keeps what it held before the first change.
  NEW.unsent_base := before || coalesce(OLD.unsent_base, '{}');
  NEW.unsent_at := clock_timestamp();
  NEW.unsent_error := NULL;
  NEW.unsent_tried_at := NULL;
  NEW.sync_notice := NULL;
  RETURN NEW;
END $fn$;

-- After events_all_day_days (120, 121) in the order triggers run in, by name:
-- it sees the timestamps the dates were turned into.
DROP TRIGGER IF EXISTS events_note_unsent ON public.events;
CREATE TRIGGER events_note_unsent
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.events_note_unsent();

-- The version of the event that `p_ticket` (its unsent_at) stood for has
-- reached its calendar with the values in `p_sent`. Changed again since: the
-- newer change stays to be sent, against the values the other calendar has now.
CREATE OR REPLACE FUNCTION public.event_change_sent(p_event_id UUID, p_ticket TIMESTAMPTZ, p_sent JSONB)
RETURNS VOID LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, public AS $fn$
  UPDATE public.events SET
    unsent_base = CASE WHEN unsent_at = p_ticket THEN NULL ELSE coalesce(unsent_base, '{}') || coalesce(p_sent, '{}') END,
    unsent_at = CASE WHEN unsent_at = p_ticket THEN NULL ELSE unsent_at END,
    unsent_error = NULL,
    unsent_tried_at = NULL
  WHERE id = p_event_id AND unsent_at IS NOT NULL;
$fn$;

REVOKE ALL ON FUNCTION public.event_change_sent(UUID, TIMESTAMPTZ, JSONB) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.event_change_sent(UUID, TIMESTAMPTZ, JSONB) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.event_change_sent(UUID, TIMESTAMPTZ, JSONB) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.event_change_sent(UUID, TIMESTAMPTZ, JSONB) TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
