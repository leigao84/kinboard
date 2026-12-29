-- migrations/141_birthday_on_the_day.sql — a birthday can be reminded about
-- twice: some days ahead, and again on the day itself (#902).
--
--   birthdays.notify_on_day   also remind on the birthday. Beside
--                             notify_days_before, which stays the reminder
--                             ahead (0 there is "only on the day").
--
-- Off for every birthday that exists: nobody gets a push they did not ask
-- for. An older image never reads it.
--
-- Additive and idempotent: one new column with a default. Running the file
-- twice changes nothing.

ALTER TABLE public.birthdays ADD COLUMN IF NOT EXISTS notify_on_day BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.birthdays.notify_on_day IS
  'remind on the birthday itself as well as notify_days_before days ahead';
