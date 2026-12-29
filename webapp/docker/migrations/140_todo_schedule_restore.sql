-- A restored task keeps its turns.
--
-- 066_todo_turns.sql starts every new task's schedule afresh: the first
-- person's turn, counted from the due date or today, tracked from today. A
-- family backup restored as a new family inserts its tasks too, and lost what
-- they were in the middle of: whose turn it was, which week an every-two-weeks
-- task falls on, a turn still open after an edit, since when it is tracked.
--
-- The restore (src/lib/backup/restore-db.ts) runs in one transaction and sets
-- kinboard.restore = 'on' for it, as delete_family() sets kinboard.hard_delete.
-- With it on, the columns of a backup that has them are kept. Without them (a
-- backup from before turns existed), and for every other insert, nothing
-- changes. No request through PostgREST can set it.
--
-- What is kept has limits, as a file can hold anything. The first day of a
-- schedule, an open turn and the start of tracking are all set to the day they
-- happen on or a later one, so none is older than the feature (October 2026);
-- the day the dates count from is the due date, which may be any a calendar
-- has. A schedule with a day outside that starts afresh, like a new task's.
--
-- And close_todo_days(), the quarter-hourly pass over every family's tasks,
-- carries on after a task it cannot work out: it used to stop for everyone.
--
-- Only these two functions are replaced; the trigger stays as 066 made it.
-- Additive and idempotent. An older image never sets the setting.

CREATE OR REPLACE FUNCTION public.todo_schedule_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  today DATE;
  restoring BOOLEAN := coalesce(current_setting('kinboard.restore', true), 'off') = 'on';
  first_day CONSTANT DATE := '2026-01-01';
  last_day CONSTANT DATE := '9999-12-31';
  tracked_since DATE;
BEGIN
  IF restoring AND NEW.tracking_started_day BETWEEN first_day AND last_day THEN
    tracked_since := NEW.tracking_started_day;
  END IF;
  NEW.rotation_person_ids := CASE WHEN public.todo_keeps_schedule(NEW.recurrence, '{}', true)
    THEN public.todo_clean_rotation(NEW.family_id, NEW.rotation_person_ids) END;
  IF NOT public.todo_keeps_schedule(NEW.recurrence, NEW.rotation_person_ids, NEW.track_completion) THEN
    NEW.carry_day := NULL;
    NEW.rotation_offset := 0;
    NEW.schedule_start_day := NULL;
    NEW.schedule_anchor_day := NULL;
    NEW.tracking_started_day := CASE WHEN NEW.track_completion THEN
      coalesce(tracked_since, public.family_today(NEW.family_id)) END;
    RETURN NEW;
  END IF;
  today := public.family_today(NEW.family_id);
  IF restoring AND NEW.schedule_start_day BETWEEN first_day AND last_day
     AND coalesce(NEW.carry_day, NEW.schedule_start_day) BETWEEN first_day AND last_day
     AND coalesce(NEW.schedule_anchor_day, NEW.schedule_start_day) BETWEEN '0001-01-01' AND last_day THEN
    NEW.schedule_anchor_day := coalesce(NEW.schedule_anchor_day, NEW.schedule_start_day);
    -- A place in the turns; one beyond their end means the same counted round.
    NEW.rotation_offset := coalesce(
      greatest(NEW.rotation_offset, 0) % nullif(cardinality(NEW.rotation_person_ids), 0), 0);
    NEW.tracking_started_day := CASE WHEN NEW.track_completion THEN coalesce(tracked_since, today) END;
    -- Whose turn it is comes with the row; a person not in the turns (a file
    -- edited by hand) gives way to the one the schedule names.
    IF NEW.rotation_person_ids IS NOT NULL
       AND (NEW.person_id IS NULL OR NOT NEW.person_id = ANY (NEW.rotation_person_ids)) THEN
      NEW.person_id := public.todo_turn_person(NEW, coalesce(public.todo_current_day(NEW, today), NEW.schedule_start_day));
    END IF;
    RETURN NEW;
  END IF;
  NEW.carry_day := NULL;
  NEW.rotation_offset := 0;
  -- From the start date picked in the form, or today; never in the past,
  -- which would back-fill missed days nobody could have done.
  NEW.schedule_anchor_day := coalesce(NEW.due_date, today);
  NEW.schedule_start_day := public.todo_first_due_day(
    NEW.recurrence, NEW.schedule_anchor_day, greatest(NEW.schedule_anchor_day, today));
  NEW.tracking_started_day := CASE WHEN NEW.track_completion THEN today END;
  IF NEW.rotation_person_ids IS NOT NULL THEN
    NEW.person_id := NEW.rotation_person_ids[1];
  END IF;
  RETURN NEW;
END $$;

-- 066's, with each task on its own: one that fails is left as it was, named in
-- the database's log, and the others still get their days closed.
CREATE OR REPLACE FUNCTION public.close_todo_days(p_fallback_tz TEXT DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t public.todos;
  today DATE;
  written INTEGER;
  total INTEGER := 0;
  turn UUID;
BEGIN
  -- Writes made here are bookkeeping, not edits: the trigger steps aside.
  PERFORM set_config('kinboard.todo_system', 'on', true);
  FOR t IN
    SELECT * FROM public.todos
     WHERE deleted_at IS NULL AND schedule_start_day IS NOT NULL
       AND public.todo_keeps_schedule(recurrence, rotation_person_ids, track_completion)
  LOOP
    BEGIN
      today := public.family_today(t.family_id, p_fallback_tz);
      written := public.todo_close_days(t, today);
      IF coalesce(cardinality(t.rotation_person_ids), 0) > 0 THEN
        turn := public.todo_turn_person(t, coalesce(public.todo_current_day(t, today), t.schedule_start_day));
        IF turn IS DISTINCT FROM t.person_id THEN
          UPDATE public.todos SET person_id = turn WHERE id = t.id;
        END IF;
      END IF;
      total := total + written;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'close_todo_days: task % skipped: %', t.id, SQLERRM;
    END;
  END LOOP;
  PERFORM set_config('kinboard.todo_system', 'off', true);
  RETURN total;
END $$;
