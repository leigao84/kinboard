-- migrations/161_home_assistant_contact.sql — when Home Assistant last answered (#904).
--
-- Settings, the diagnostics and the pages that show Home Assistant's values
-- could say that it does not answer, but not since when. The server now notes
-- the time of the last good answer: exactly in memory, and here every few
-- minutes and when the contact is lost, so a restart of Tiedenwerk during an
-- outage does not forget it (lib/ha/contact.ts).
--
-- A table of its own rather than a field of the `home_assistant` setting: a
-- change of a setting is announced to every screen, which would then read
-- its settings again every few minutes for nothing.
--
-- Server only, like integration_secrets: the browser asks the server's own
-- route. Additive and idempotent: one new table.

CREATE TABLE IF NOT EXISTS public.home_assistant_contact (
  family_id   UUID PRIMARY KEY REFERENCES public.families(id) ON DELETE CASCADE,
  reached_at  TIMESTAMPTZ NOT NULL
);

ALTER TABLE public.home_assistant_contact ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.home_assistant_contact FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.home_assistant_contact FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.home_assistant_contact FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE public.home_assistant_contact FROM service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.home_assistant_contact TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
