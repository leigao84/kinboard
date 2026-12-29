-- migrations/137_notification_tables_server_only.sql — the notification
-- queue and its log, messages and timers are the server's.
--
-- Every read and write of these four tables goes through an API route or a
-- scheduled job on the service role; the browser asks /api/messages and
-- /api/timers. It held read and write on them all the same.
--
-- One thing did depend on it: a shopping item or task added by the browser
-- queues its "added" notification in a trigger that ran as the browser. The
-- two trigger functions run as their owner now, and come first here, so an
-- item can be added at every moment of the update.
--
-- As the owner, notify_todo_inserted is no longer held to the family by
-- row-level security, so it looks the person up within the task's family.
-- Otherwise both are 037's, unchanged.
--
-- Additive and idempotent.

CREATE OR REPLACE FUNCTION public.notify_shopping_item_inserted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.scheduled_notifications (
    family_id,
    notification_type,
    scheduled_for,
    title,
    body,
    data,
    related_entity_type,
    related_entity_id,
    processed
  ) VALUES (
    NEW.family_id,
    'shopping_collaborative',
    NOW(),
    'Neuer Artikel',
    NEW.name,
    jsonb_build_object(
      'item_name', NEW.name,
      'source_device_id', COALESCE(NEW.source_device_id::text, '')
    ),
    'shopping_item',
    NEW.id,
    false
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_todo_inserted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person_name TEXT;
BEGIN
  IF NEW.person_id IS NOT NULL THEN
    SELECT name INTO person_name
      FROM public.people
     WHERE id = NEW.person_id AND family_id = NEW.family_id;
  END IF;

  INSERT INTO public.scheduled_notifications (
    family_id,
    notification_type,
    scheduled_for,
    title,
    body,
    data,
    related_entity_type,
    related_entity_id,
    processed
  ) VALUES (
    NEW.family_id,
    CASE WHEN NEW.person_id IS NOT NULL THEN 'todo_assigned' ELSE 'todo_created' END,
    NOW(),
    CASE WHEN NEW.person_id IS NOT NULL THEN 'Aufgabe zugewiesen' ELSE 'Neue Aufgabe' END,
    CASE
      WHEN NEW.person_id IS NOT NULL AND person_name IS NOT NULL
        THEN NEW.title || ' → ' || person_name
      ELSE NEW.title
    END,
    jsonb_build_object(
      'todo_title', NEW.title,
      'person_name', COALESCE(person_name, ''),
      'source_device_id', COALESCE(NEW.source_device_id::text, '')
    ),
    'todo',
    NEW.id,
    false
  );
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  r text;
  t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['scheduled_notifications', 'notification_logs', 'messages', 'timers'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
