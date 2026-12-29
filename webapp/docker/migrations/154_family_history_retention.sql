-- What a family is done with is not kept for ever (#917).
--
-- Read messages, finished timers, answered assistant requests and the written
-- down days of repeating tasks stayed in the database, and in every backup,
-- for good, though no screen shows them after a while. purge_family_history()
-- removes them once a night, together with the recycle bin
-- (api/cron/purge-recycle-bin):
--
--   messages                    90 days after somebody marked them read
--   timers                      7 days after they were dismissed or ran out
--   assistant_action_requests   1 year after they were decided
--   todo_occurrences            as long as the task log (`task_log`
--                               .retentionDays, 90 by default, 0 for good)
--
-- Never removed: a message nobody has read, a timer that runs or is paused, a
-- request still waiting for an answer, and a day of a task that is still open.
--
-- Of each task the last two done days stay whatever their age: taking a tick
-- back returns the task to the done day before it.
--
-- todo_close_days() writes a tracked task's closed days down as missed, from
-- tracking_started_day or the last missed day on. A done day that is gone
-- would come back as missed that way. So tracking_started_day moves up with
-- the clean-up: it is the first day the history covers, on the screens too. A
-- longer retention chosen later, or a restored backup, starts from there.
--
-- One family's rows stop nobody else's clean-up (as in 145). Additive and
-- idempotent: one new function.

CREATE OR REPLACE FUNCTION public.purge_family_history()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  fam RECORD;
  keep INTEGER;
  cutoff DATE;
  purged UUID[];
  n INTEGER;
  in_family INTEGER[];
  total INTEGER[] := ARRAY[0, 0, 0, 0];
BEGIN
  FOR fam IN SELECT id FROM public.families LOOP
    BEGIN
      in_family := ARRAY[0, 0, 0, 0];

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

      FOR i IN 1..4 LOOP total[i] := total[i] + in_family[i]; END LOOP;
    EXCEPTION WHEN OTHERS THEN
      -- What this family had purged so far is rolled back with it, the setting above too.
      RAISE WARNING 'purge_family_history: family % skipped: %', fam.id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('messages', total[1], 'timers', total[2], 'requests', total[3], 'task_days', total[4]);
END $$;

REVOKE ALL ON FUNCTION public.purge_family_history() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.purge_family_history() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.purge_family_history() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.purge_family_history() TO service_role;
  END IF;
END $$;
