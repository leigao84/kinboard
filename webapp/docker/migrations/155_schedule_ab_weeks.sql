-- migrations/155_schedule_ab_weeks.sql — two timetables that take turns (#911).
--
-- Many schools alternate two timetables by week, an A week and a B week. A
-- child had one row per weekday and one list of lessons in it, so the family
-- typed the week in again whenever it switched.
--
--   people.schedule_week_a     a day in one of this child's A weeks. The
--                              weeks before and after it take turns from
--                              there: the next one is a B week. NULL, which
--                              every existing row is: one timetable for every
--                              week, as before. Setting it to a day one week
--                              later swaps the two, for when a holiday
--                              shifted the rhythm.
--   schedules.time_slots_b     the weekday's lessons in B weeks, in the shape
--                              of time_slots. NULL: the same as in A weeks.
--                              Only read while the child has A and B weeks.
--
-- A second list on the same row, not a second row: there is one row per child
-- and weekday (132), and the release before this one reads it that way. It
-- goes on showing time_slots, the A week, and never touches the other list.
--
-- Which week a day is in is worked out in one place, src/lib/timetable-day.ts.
--
-- Additive and idempotent: two nullable columns and their checks. No row
-- changes.

ALTER TABLE public.people ADD COLUMN IF NOT EXISTS schedule_week_a DATE;
ALTER TABLE public.schedules ADD COLUMN IF NOT EXISTS time_slots_b JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'schedules_time_slots_b_array' AND conrelid = 'public.schedules'::regclass
  ) THEN
    ALTER TABLE public.schedules
      ADD CONSTRAINT schedules_time_slots_b_array
      CHECK (time_slots_b IS NULL OR jsonb_typeof(time_slots_b) = 'array');
  END IF;
END $$;

COMMENT ON COLUMN public.people.schedule_week_a IS
  'A day in one of this child''s A weeks; A and B weeks take turns from there. NULL: one timetable for every week.';
COMMENT ON COLUMN public.schedules.time_slots_b IS
  'The weekday''s lessons in B weeks, like time_slots; NULL: the same as in A weeks.';

NOTIFY pgrst, 'reload schema';
