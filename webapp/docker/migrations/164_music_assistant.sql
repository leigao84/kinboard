-- RFC-003. The existing HA rows and their IDs remain unchanged.
DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.media_players'::regclass
                AND conname='media_players_supported_driver') THEN
   ALTER TABLE public.media_players DROP CONSTRAINT IF EXISTS media_players_driver_check,
     ADD CONSTRAINT media_players_supported_driver CHECK (driver IN ('home_assistant','music_assistant'));
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS media_players_ma_identity
 ON public.media_players (family_id, (config->>'player_id')) WHERE driver='music_assistant';

-- A player's config now says whether assistants may use it, and choosing
-- players needs the settings PIN (/api/media-players). The family's policy on
-- the table is FOR ALL and the default grants were never revoked, so any
-- screen could write past both through /rest/v1. Every write in the app goes
-- through that route with the service role; SELECT stays granted, for the
-- change feed and direct reads. Like 125_vehicles_write_lockdown.sql; a REVOKE
-- of what is already revoked is a no-op.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE INSERT, UPDATE, DELETE ON public.media_players FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE INSERT, UPDATE, DELETE ON public.media_players FROM authenticated;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
