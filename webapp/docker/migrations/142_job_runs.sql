-- migrations/142_job_runs.sql — every scheduled job leaves a mark (#902).
--
-- system_heartbeats already has one row per job name, but only the
-- notification worker wrote to it, before its work: any other job could fail
-- for weeks unseen. Now every job writes its row when it is done
-- (lib/job-runs.ts):
--
--   last_run_at   when it last ran (as before);
--   last_ok_at    when a run last succeeded: the start of that run, so the
--                 next one can tell what has come due since;
--   last_error    why the last run failed, null after a good one.
--
-- An older image keeps writing job and last_run_at and never reads the rest.
--
-- Additive and idempotent: two new nullable columns. Running the file twice
-- changes nothing.

ALTER TABLE public.system_heartbeats ADD COLUMN IF NOT EXISTS last_ok_at TIMESTAMPTZ;
ALTER TABLE public.system_heartbeats ADD COLUMN IF NOT EXISTS last_error TEXT;
