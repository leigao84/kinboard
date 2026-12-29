-- migrations/162_integration_tokens_steady_since.sql — a token that has gone quiet (#904).
--
-- last_used_at alone cannot tell a token that is used once a month from one
-- that was used every hour until something cut it off. steady_since says since
-- when a token has been used without a longer break: it is set at the first
-- use after a break of more than a day and then left alone
-- (lib/integration-auth.ts). Settings → Integration tokens points out a token
-- that was steady for days and has been silent for one.
--
-- Null for every token until its next use: whether a token was in regular use
-- before this column existed is not known, so nothing is claimed.
--
-- Additive and idempotent: one new nullable column.

ALTER TABLE public.integration_tokens ADD COLUMN IF NOT EXISTS steady_since TIMESTAMPTZ;

NOTIFY pgrst, 'reload schema';
