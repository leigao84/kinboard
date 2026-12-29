-- migrations/156_schedule_changes.sql — a lesson that is different on one day
-- (#911).
--
-- A substitute lesson, a cancellation or another room for one Tuesday could
-- only be entered by changing every Tuesday and changing it back afterwards.
--
-- One row per child, day and period, laid over the regular timetable when a
-- day is read (src/lib/timetable-day.ts); the timetable itself is not
-- touched:
--
--   cancelled        the lesson does not take place.
--   subject          another subject than usual; NULL: the usual one. For a
--                    period without a regular lesson it is an extra lesson.
--   room             another room; NULL: the usual one, '' : none.
--   note             a few words of the family's own.
--   start_time,      when the lesson is. A regular lesson keeps the time in
--   end_time         the timetable; an extra one has only this.
--
-- A row for a period that has no regular lesson and no subject says nothing
-- and is not shown.
--
-- Written by the browser, like schedules, under row-level security: the row
-- is the family's and so is the child, who is not in the recycle bin. Goes
-- with the child and the family. Removed 90 days after its day by the nightly
-- clean-up (157).
--
-- Additive and idempotent: a new table. An older image does not read it.

CREATE TABLE IF NOT EXISTS public.schedule_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES public.people(id) ON DELETE CASCADE,
  day DATE NOT NULL CHECK (day BETWEEN '2000-01-01' AND '2199-12-31'),
  period INTEGER NOT NULL,
  start_time TEXT NOT NULL CHECK (start_time ~ '^\d{2}:\d{2}$'),
  end_time TEXT NOT NULL CHECK (end_time ~ '^\d{2}:\d{2}$'),
  cancelled BOOLEAN NOT NULL DEFAULT false,
  subject TEXT CHECK (length(subject) <= 200),
  room TEXT CHECK (length(room) <= 100),
  note TEXT CHECK (length(note) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT schedule_changes_one_per_lesson UNIQUE (person_id, day, period),
  CONSTRAINT schedule_changes_says_something
    CHECK (cancelled OR subject IS NOT NULL OR room IS NOT NULL OR note IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS schedule_changes_family_day ON public.schedule_changes (family_id, day);

ALTER TABLE public.schedule_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS schedule_changes_family_scope ON public.schedule_changes;
CREATE POLICY schedule_changes_family_scope ON public.schedule_changes
  FOR ALL
  USING (family_id = public.current_family_id() AND EXISTS (
    SELECT 1 FROM public.people p
     WHERE p.id = schedule_changes.person_id AND p.family_id = schedule_changes.family_id AND p.deleted_at IS NULL))
  WITH CHECK (family_id = public.current_family_id() AND EXISTS (
    SELECT 1 FROM public.people p
     WHERE p.id = schedule_changes.person_id AND p.family_id = schedule_changes.family_id AND p.deleted_at IS NULL));

REVOKE ALL ON TABLE public.schedule_changes FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.schedule_changes FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.schedule_changes FROM authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.schedule_changes TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE public.schedule_changes FROM service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.schedule_changes TO service_role;
  END IF;
END $$;

-- A lesson cancelled on the phone shows on the wall screen without a reload.
DROP TRIGGER IF EXISTS tiedenwerk_change_feed ON public.schedule_changes;
CREATE TRIGGER tiedenwerk_change_feed AFTER INSERT OR UPDATE OR DELETE ON public.schedule_changes
  FOR EACH ROW EXECUTE FUNCTION public.tiedenwerk_notify_change();

NOTIFY pgrst, 'reload schema';
