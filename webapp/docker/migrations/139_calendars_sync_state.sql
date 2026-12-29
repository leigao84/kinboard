-- migrations/139_calendars_sync_state.sql — what the last ICS or CalDAV sync
-- of a calendar came to.
--
-- ics_last_error: why the last sync of an ICS feed failed, as a short code
-- the settings pages show a translated sentence for (src/lib/ics-failure.ts).
-- NULL while the feed works. caldav_last_error is the CalDAV counterpart.
--
-- last_full_sync_range_days: how many days ahead the last full read covered.
-- An "unchanged" answer is only good for the range that was read, so a family
-- that picks another range gets a full read at the next sync.
--
-- sync_write_failures: full reads in a row after which some events could not
-- be saved. The next runs read in full again, but only a few times: one event
-- the database always rejects must not make every run a full read
-- (src/lib/calendar-full-read.ts).
--
-- NULL for every existing calendar: no known error, no failures, and one full
-- read at the next sync. Additive and idempotent.

ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS ics_last_error TEXT;
ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS last_full_sync_range_days INTEGER;
ALTER TABLE public.calendars ADD COLUMN IF NOT EXISTS sync_write_failures INTEGER;

COMMENT ON COLUMN public.calendars.ics_last_error IS
  'Why the last sync of this ICS feed failed (a code, see src/lib/ics-failure.ts); NULL when it worked.';
COMMENT ON COLUMN public.calendars.last_full_sync_range_days IS
  'Days ahead the last full ICS/CalDAV read covered. Another configured range forces a full read.';
COMMENT ON COLUMN public.calendars.sync_write_failures IS
  'Full ICS/CalDAV reads in a row with events that could not be saved. Limits how often a full read is repeated for them.';
