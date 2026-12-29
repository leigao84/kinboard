-- migrations/138_no_table_grants_without_sign_in.sql — a request without a
-- family token has no rights on any table.
--
-- PostgREST runs such a request as `anon`. Row-level security already gives
-- it no row, and nothing in the app reads or writes a table that way: the
-- browser sends its family token, and signing in goes through /api/session.
-- But the database image grants every new table to `anon`, so the policies
-- were the only thing between the two. Now the table privileges say no as
-- well, for the tables there are and for the ones migrations add later.
--
-- `authenticated`, the family token's role, keeps its grants and its default
-- ones. Functions are not touched: they are revoked one by one where they
-- are made. This changes what belongs to the role running the migrations,
-- which is every table they create; a table somebody else put in `public` is
-- left as it is, rather than stopping the update.
--
-- A later migration must not grant a table to `anon`
-- (e2e/anon-table-grants.spec.ts). Running this twice changes nothing.

DO $$
DECLARE
  rel regclass;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    RETURN;
  END IF;
  -- REVOKE ... ON TABLE covers views and sequences too.
  FOR rel IN
    SELECT c.oid::regclass
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
       AND pg_has_role(c.relowner, 'USAGE')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %s FROM anon', rel);
  END LOOP;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
END $$;

NOTIFY pgrst, 'reload schema';
