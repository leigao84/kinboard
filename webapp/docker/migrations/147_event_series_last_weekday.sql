-- migrations/147_event_series_last_weekday.sql — a repeat on "the last Friday
-- of the month" (#901).
--
-- The rule of a series is RRULE text (082), and "the last Friday" is written
-- BYDAY=-1FR there. The check on event_series.rule allowed letters, digits and
-- commas in a value; now a minus as well. Every rule stored before still
-- passes. An older image reads such a rule as one it does not know: it shows
-- the events there are and adds none.
--
-- Idempotent: the check is dropped and made again.

ALTER TABLE public.event_series DROP CONSTRAINT IF EXISTS event_series_rule_check;
ALTER TABLE public.event_series ADD CONSTRAINT event_series_rule_check
  CHECK (rule ~ '^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,-]+)*$' AND length(rule) <= 120);
