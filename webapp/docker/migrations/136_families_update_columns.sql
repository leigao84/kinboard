-- migrations/136_families_update_columns.sql — the browser renames its
-- family, and changes nothing else about it.
--
-- What the browser writes on `families` (src/hooks/use-queries.ts):
--   useRenameFamily    name, updated_at
-- Everything else on the row (the join code and its expiry, setup, rooms) is
-- written by API routes on the service role, which this does not touch. The
-- browser roles held UPDATE on the whole row; now they hold it on those two
-- columns.
--
-- SELECT stays on the whole row: a rename reads it back.
--
-- Running this twice changes nothing. A role that does not exist is skipped.

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE UPDATE ON TABLE public.families FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT UPDATE (name, updated_at) ON TABLE public.families TO authenticated;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
