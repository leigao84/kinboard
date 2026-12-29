-- The nightly clean-ups go on when one family's retention cannot be used.
--
-- purge_todo_events() (066) empties the task log and purge_expired() (056) the
-- recycle bin, each over all families in one statement. Both turned the
-- family's `retentionDays` into an INTEGER as it stands in `settings`. A value
-- out of range, or for the bin one that is no whole number, as a file restored
-- by hand can hold, was an error, and with it nothing was cleaned up for any
-- family, night after night.
--
-- Now days outside 0 to 36500 count as the nearer end (0, as ever: keep for
-- good), what is no number counts as the default, and an error in one family
-- is a warning in the database's log while the others go on.
--
-- Only these two functions are replaced; their grants stay as they are.
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.purge_todo_events()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  fam RECORD;
  days INTEGER;
  n INTEGER;
  total INTEGER := 0;
BEGIN
  FOR fam IN SELECT id FROM public.families LOOP
    BEGIN
      days := NULL;
      SELECT CASE WHEN jsonb_typeof(s.value -> 'retentionDays') = 'number'
                  THEN least(greatest((s.value ->> 'retentionDays')::NUMERIC, 0), 36500)::INTEGER END
        INTO days FROM public.settings s WHERE s.family_id = fam.id AND s.key = 'task_log';
      days := coalesce(days, 90);
      CONTINUE WHEN days <= 0;
      DELETE FROM public.todo_events WHERE family_id = fam.id AND at < now() - make_interval(days => days);
      GET DIAGNOSTICS n = ROW_COUNT;
      total := total + n;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'purge_todo_events: family % skipped: %', fam.id, SQLERRM;
    END;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION public.purge_expired()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fam record;
  t text;
  days integer;
  cutoff timestamptz;
  n integer;
  purged integer;
  total integer := 0;
BEGIN
  PERFORM set_config('kinboard.hard_delete', 'on', true);

  FOR fam IN SELECT id FROM public.families LOOP
    BEGIN
      purged := 0;
      days := NULL;
      -- Days in quotes were always taken too.
      SELECT CASE WHEN jsonb_typeof(s.value -> 'retentionDays') = 'number'
                    OR (s.value ->> 'retentionDays') ~ '^-?[0-9]{1,9}$'
                  THEN least(greatest((s.value ->> 'retentionDays')::numeric, 0), 36500)::integer END
        INTO days
        FROM public.settings s
        WHERE s.family_id = fam.id AND s.key = 'recycle_bin';

      days := coalesce(days, 30);
      CONTINUE WHEN days <= 0;
      cutoff := now() - make_interval(days => days);

      FOREACH t IN ARRAY ARRAY[
        'birthdays', 'birthday_gift_ideas', 'notes', 'todos', 'subjects',
        'recipes', 'people'
      ] LOOP
        IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
        EXECUTE format(
          'DELETE FROM public.%I WHERE family_id = $1 AND deleted_at IS NOT NULL AND deleted_at < $2', t)
          USING fam.id, cutoff;
        GET DIAGNOSTICS n = ROW_COUNT;
        purged := purged + n;
      END LOOP;

      -- The two that reach their family through a parent.
      DELETE FROM public.meal_plan_entries e
        USING public.meal_plans m
        WHERE e.meal_plan_id = m.id AND m.family_id = fam.id
          AND e.deleted_at IS NOT NULL AND e.deleted_at < cutoff;
      GET DIAGNOSTICS n = ROW_COUNT;
      purged := purged + n;

      DELETE FROM public.pocket_money_goals g
        USING public.pocket_money_accounts a
        WHERE g.account_id = a.id AND a.family_id = fam.id
          AND g.deleted_at IS NOT NULL AND g.deleted_at < cutoff;
      GET DIAGNOSTICS n = ROW_COUNT;
      purged := purged + n;
      total := total + purged;
    EXCEPTION WHEN OTHERS THEN
      -- What this family had purged so far is rolled back with it.
      RAISE WARNING 'purge_expired: family % skipped: %', fam.id, SQLERRM;
    END;
  END LOOP;

  RETURN total;
END $$;
