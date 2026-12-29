-- migrations/159_task_points_limit.sql — above a limit, giving a task points
-- needs the settings PIN.
--
-- The limit is the family's (`task_points_limit`, 100 when not set) and counts
-- for a single task. It applies to a family that has a settings PIN; without
-- one nothing changes. What "giving" means: a new task with more points, more
-- points on a task there is, and a repetition on a task that has more, because
-- it then pays them again and again. A task keeps the points it has: renaming
-- it, ticking it, giving it fewer or taking it out of the recycle bin is free.
--
-- Checked here, because the screens write `todos` themselves. A screen may
-- when its device entered the PIN for Settings (settings_unlocked_until), or
-- for this one task: POST /api/points/task-approval checks the PIN and notes
-- on the session how many points it was entered for, for two minutes and one
-- write. That unlocks nothing else.
--
-- The Integration API and assistants have no PIN to enter. Their writes are
-- refused above the limit, unless the route says the token may
-- (x-tiedenwerk-points, src/lib/task-points-limit.ts). A browser cannot say
-- so: its writes are the `authenticated` role's, and headers are not read for
-- them. The server's own writes (a restore, the recycle bin) are not held.
--
-- Additive and idempotent.

ALTER TABLE public.device_sessions ADD COLUMN IF NOT EXISTS task_points_approved INTEGER;
ALTER TABLE public.device_sessions ADD COLUMN IF NOT EXISTS task_points_approved_until TIMESTAMPTZ;

COMMENT ON COLUMN public.device_sessions.task_points_approved IS
  'The points the settings PIN was entered for on this device, for one task until task_points_approved_until.';

CREATE OR REPLACE FUNCTION public.todo_points_limit()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  -- PostgREST sets both for each request.
  claims JSONB;
  headers JSONB;
  by_screen BOOLEAN;
  allowed INTEGER;
  claimed TEXT;
BEGIN
  IF coalesce(NEW.points, 0) <= 0 THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.points <= coalesce(OLD.points, 0)
     AND (coalesce(NEW.recurrence, 'once') = 'once' OR NEW.recurrence IS NOT DISTINCT FROM OLD.recurrence) THEN
    RETURN NEW;
  END IF;

  BEGIN
    claims := nullif(current_setting('request.jwt.claims', true), '')::JSONB;
    headers := nullif(current_setting('request.headers', true), '')::JSONB;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  -- The role the statement was sent as: current_user is this function's owner here.
  by_screen := coalesce(current_setting('role', true), '') IN ('anon', 'authenticated');
  IF NOT by_screen
     AND (coalesce(headers ->> 'x-tiedenwerk-actor', headers ->> 'x-kinboard-actor', '') <> 'integration'
          OR headers ->> 'x-tiedenwerk-points' = 'any') THEN
    RETURN NEW;
  END IF;

  -- A restored backup may hold anything here.
  SELECT CASE WHEN jsonb_typeof(s.value) = 'number' THEN least(greatest((s.value #>> '{}')::NUMERIC, 0), 10000)::INTEGER END
    INTO allowed FROM public.settings s WHERE s.family_id = NEW.family_id AND s.key = 'task_points_limit';
  IF NEW.points <= coalesce(allowed, 100) THEN RETURN NEW; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.integration_secrets
                  WHERE family_id = NEW.family_id AND key = 'settings_pin' AND coalesce(value ->> 'pin', '') <> '') THEN
    RETURN NEW;
  END IF;

  claimed := claims ->> 'device_id';
  IF by_screen AND claimed ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    IF EXISTS (SELECT 1 FROM public.device_sessions
                WHERE device_id = claimed::UUID AND family_id = NEW.family_id AND revoked_at IS NULL
                  AND expires_at > now() AND settings_unlocked_until > now()) THEN
      RETURN NEW;
    END IF;
    -- Used up by this write; if the write fails, so does this.
    UPDATE public.device_sessions SET task_points_approved = NULL, task_points_approved_until = NULL
     WHERE device_id = claimed::UUID AND family_id = NEW.family_id AND revoked_at IS NULL
       AND expires_at > now() AND task_points_approved_until > now() AND task_points_approved >= NEW.points;
    IF FOUND THEN RETURN NEW; END IF;
  END IF;

  RAISE EXCEPTION 'more than % points for one task need the settings PIN', coalesce(allowed, 100)
    USING ERRCODE = '42501', HINT = 'task_points_pin', DETAIL = coalesce(allowed, 100)::TEXT;
END $$;

REVOKE ALL ON FUNCTION public.todo_points_limit() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.todo_points_limit() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.todo_points_limit() FROM authenticated;
  END IF;
END $$;

DROP TRIGGER IF EXISTS todos_zz_points_limit ON public.todos;
CREATE TRIGGER todos_zz_points_limit
  BEFORE INSERT OR UPDATE ON public.todos
  FOR EACH ROW EXECUTE FUNCTION public.todo_points_limit();

NOTIFY pgrst, 'reload schema';
