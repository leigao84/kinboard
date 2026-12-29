-- migrations/157_schedule_changes_follow.sql — B weeks and one-day changes
-- follow what the timetable follows, and old changes are cleaned up (#911).
--
-- 126 keeps lessons in step with their bell times and their subject's name.
-- Its three trigger functions now do the same for the two places lessons can
-- also be since 155 and 156:
--
--   schedule_retime_child    a child's own bell times, or
--   schedule_retime_family   the family's, changed -> the B week's lessons
--                            and the one-day changes;
--   subject_rename_lessons   a subject renamed -> the B week's lessons and
--                            every change that names it.
--
-- Everything else in them is as in 126, their rights included.
--
-- purge_family_history() (154) also removes a one-day change 90 days after
-- its day. The rest of it is as it was; the new count is an extra key in its
-- answer, which the release before this one does not read.
--
-- Additive and idempotent: CREATE OR REPLACE keeps the triggers and grants.

CREATE OR REPLACE FUNCTION public.schedule_retime_child()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  family JSONB := public.schedule_family_periods(NEW.family_id);
  was JSONB := CASE WHEN public.schedule_periods_usable(OLD.schedule_periods)
                    THEN OLD.schedule_periods ELSE family END;
  now JSONB := CASE WHEN public.schedule_periods_usable(NEW.schedule_periods)
                    THEN NEW.schedule_periods ELSE family END;
BEGIN
  UPDATE public.schedules sc
     SET time_slots = public.schedule_slots_retimed(sc.time_slots, was, now),
         time_slots_b = public.schedule_slots_retimed(sc.time_slots_b, was, now)
   WHERE sc.person_id = NEW.id
     AND (sc.time_slots, sc.time_slots_b) IS DISTINCT FROM
         (public.schedule_slots_retimed(sc.time_slots, was, now), public.schedule_slots_retimed(sc.time_slots_b, was, now));
  UPDATE public.schedule_changes c
     SET start_time = moved.slot ->> 'start', end_time = moved.slot ->> 'end'
    FROM public.schedule_changes o
    CROSS JOIN LATERAL (SELECT public.schedule_slots_retimed(jsonb_build_array(jsonb_build_object(
           'period', o.period, 'start', o.start_time, 'end', o.end_time)), was, now) -> 0 AS slot) moved
   WHERE o.id = c.id
     AND c.person_id = NEW.id
     AND (c.start_time, c.end_time) IS DISTINCT FROM (moved.slot ->> 'start', moved.slot ->> 'end');
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.schedule_retime_family()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  was JSONB;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.value IS NOT DISTINCT FROM NEW.value THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(NEW.value) <> 'array' THEN
    RETURN NULL;
  END IF;
  was := CASE WHEN TG_OP = 'UPDATE' AND jsonb_typeof(OLD.value) = 'array'
              THEN OLD.value ELSE public.schedule_family_periods(NULL) END;
  UPDATE public.schedules sc
     SET time_slots = public.schedule_slots_retimed(sc.time_slots, was, NEW.value),
         time_slots_b = public.schedule_slots_retimed(sc.time_slots_b, was, NEW.value)
    FROM public.people p
   WHERE p.id = sc.person_id
     AND p.family_id = NEW.family_id
     AND NOT public.schedule_periods_usable(p.schedule_periods)
     AND sc.family_id = NEW.family_id
     AND (sc.time_slots, sc.time_slots_b) IS DISTINCT FROM
         (public.schedule_slots_retimed(sc.time_slots, was, NEW.value), public.schedule_slots_retimed(sc.time_slots_b, was, NEW.value));
  UPDATE public.schedule_changes c
     SET start_time = moved.slot ->> 'start', end_time = moved.slot ->> 'end'
    FROM public.schedule_changes o
    JOIN public.people p ON p.id = o.person_id
    CROSS JOIN LATERAL (SELECT public.schedule_slots_retimed(jsonb_build_array(jsonb_build_object(
           'period', o.period, 'start', o.start_time, 'end', o.end_time)), was, NEW.value) -> 0 AS slot) moved
   WHERE o.id = c.id
     AND c.family_id = NEW.family_id
     AND p.family_id = NEW.family_id
     AND NOT public.schedule_periods_usable(p.schedule_periods)
     AND (c.start_time, c.end_time) IS DISTINCT FROM (moved.slot ->> 'start', moved.slot ->> 'end');
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.subject_rename_lessons()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Another subject still called that keeps the lessons: they may be its.
  IF EXISTS (
    SELECT 1 FROM public.subjects o
     WHERE o.family_id = NEW.family_id AND o.id <> NEW.id
       AND o.name = OLD.name AND o.deleted_at IS NULL
  ) THEN
    RETURN NULL;
  END IF;
  -- Renamed onto a name another live subject already has: merging two
  -- subjects' lessons is not a rename. The settings page refuses this name;
  -- the database does not guess.
  IF EXISTS (
    SELECT 1 FROM public.subjects o
     WHERE o.family_id = NEW.family_id AND o.id <> NEW.id
       AND lower(o.name) = lower(NEW.name) AND o.deleted_at IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  UPDATE public.schedules sc
     SET time_slots = (
       SELECT jsonb_agg(
                CASE WHEN jsonb_typeof(lesson) = 'object' AND lesson ->> 'subject' = OLD.name
                     THEN lesson || jsonb_build_object('subject', NEW.name)
                     ELSE lesson
                END
                ORDER BY ord)
         FROM jsonb_array_elements(sc.time_slots) WITH ORDINALITY AS l(lesson, ord))
   WHERE sc.family_id = NEW.family_id
     AND jsonb_typeof(sc.time_slots) = 'array'
     AND sc.time_slots @> jsonb_build_array(jsonb_build_object('subject', OLD.name));

  UPDATE public.schedules sc
     SET time_slots_b = (
       SELECT jsonb_agg(
                CASE WHEN jsonb_typeof(lesson) = 'object' AND lesson ->> 'subject' = OLD.name
                     THEN lesson || jsonb_build_object('subject', NEW.name)
                     ELSE lesson
                END
                ORDER BY ord)
         FROM jsonb_array_elements(sc.time_slots_b) WITH ORDINALITY AS l(lesson, ord))
   WHERE sc.family_id = NEW.family_id
     AND jsonb_typeof(sc.time_slots_b) = 'array'
     AND sc.time_slots_b @> jsonb_build_array(jsonb_build_object('subject', OLD.name));

  UPDATE public.schedule_changes c
     SET subject = left(NEW.name, 200)
   WHERE c.family_id = NEW.family_id AND c.subject = OLD.name;

  UPDATE public.settings st
     SET value = (
       SELECT jsonb_agg(
                CASE WHEN jsonb_typeof(entry) = 'object' AND lower(entry ->> 'subject') = lower(OLD.name)
                     THEN entry || jsonb_build_object('subject', NEW.name)
                     ELSE entry
                END
                ORDER BY ord)
         FROM jsonb_array_elements(st.value) WITH ORDINALITY AS e(entry, ord))
   WHERE st.family_id = NEW.family_id
     AND st.key = 'schedule_pack_items'
     AND jsonb_typeof(st.value) = 'array'
     AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(st.value) AS e(entry)
        WHERE jsonb_typeof(entry) = 'object' AND lower(entry ->> 'subject') = lower(OLD.name));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.purge_family_history()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  fam RECORD;
  keep INTEGER;
  cutoff DATE;
  purged UUID[];
  n INTEGER;
  in_family INTEGER[];
  total INTEGER[] := ARRAY[0, 0, 0, 0, 0];
BEGIN
  FOR fam IN SELECT id FROM public.families LOOP
    BEGIN
      in_family := ARRAY[0, 0, 0, 0, 0];

      DELETE FROM public.messages
       WHERE family_id = fam.id AND acknowledged_at < now() - INTERVAL '90 days';
      GET DIAGNOSTICS n = ROW_COUNT;
      in_family[1] := n;

      DELETE FROM public.timers
       WHERE family_id = fam.id
         AND (dismissed_at < now() - INTERVAL '7 days'
              OR (dismissed_at IS NULL AND paused_at IS NULL
                  AND started_at < now() - INTERVAL '7 days'
                      - make_interval(secs => duration_seconds::DOUBLE PRECISION + paused_seconds)));
      GET DIAGNOSTICS n = ROW_COUNT;
      in_family[2] := n;

      DELETE FROM public.assistant_action_requests
       WHERE family_id = fam.id AND status <> 'pending'
         AND coalesce(decided_at, created_at) < now() - INTERVAL '1 year';
      GET DIAGNOSTICS n = ROW_COUNT;
      in_family[3] := n;

      DELETE FROM public.schedule_changes
       WHERE family_id = fam.id AND day < public.family_today(fam.id) - 90;
      GET DIAGNOSTICS n = ROW_COUNT;
      in_family[5] := n;

      -- The same reading of the setting as purge_todo_events().
      keep := NULL;
      SELECT CASE WHEN jsonb_typeof(s.value -> 'retentionDays') = 'number'
                  THEN least(greatest((s.value ->> 'retentionDays')::NUMERIC, 0), 36500)::INTEGER END
        INTO keep FROM public.settings s WHERE s.family_id = fam.id AND s.key = 'task_log';
      keep := coalesce(keep, 90);
      IF keep > 0 THEN
        cutoff := public.family_today(fam.id) - keep;
        WITH ranked AS (
          SELECT id, day, status,
                 count(*) FILTER (WHERE status = 'done') OVER (PARTITION BY todo_id ORDER BY day DESC) AS done_since
            FROM public.todo_occurrences WHERE family_id = fam.id
        ), gone AS (
          DELETE FROM public.todo_occurrences o USING ranked r
           WHERE o.id = r.id AND r.day < cutoff
             AND (r.status = 'missed' OR (r.status = 'done' AND r.done_since > 2))
          RETURNING o.todo_id
        )
        SELECT array_agg(DISTINCT todo_id), count(*) INTO purged, n FROM gone;
        in_family[4] := n;
        -- Bookkeeping, not an edit: the tasks' own triggers step aside.
        PERFORM set_config('kinboard.todo_system', 'on', true);
        UPDATE public.todos SET tracking_started_day = cutoff
         WHERE id = ANY (purged) AND tracking_started_day < cutoff;
        PERFORM set_config('kinboard.todo_system', 'off', true);
      END IF;

      FOR i IN 1..5 LOOP total[i] := total[i] + in_family[i]; END LOOP;
    EXCEPTION WHEN OTHERS THEN
      -- What this family had purged so far is rolled back with it, the setting above too.
      RAISE WARNING 'purge_family_history: family % skipped: %', fam.id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('messages', total[1], 'timers', total[2], 'requests', total[3], 'task_days', total[4],
                            'lesson_changes', total[5]);
END $$;
