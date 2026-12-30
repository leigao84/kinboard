#!/usr/bin/env bash
# 3b-invented.sh — fill the demo database with an invented family.
#
# The way to take the wiki's pictures: no real household is involved, so
# there is nothing to clone and nothing to anonymize (steps 1, 3 and 4).
#
# - Applies the migrations.
# - Loads webapp/docker/seed-demo.sql, the public demo's family, with the
#   capture day (scripts/capture-date.mjs) as its "today".
# - Adds what a picture needs beyond that: a few more devices, recipe photos,
#   the mocks' address, no creatures on Home.
# - Marks the database, so 5-bringup-app.sh serves it.
#
# Refuses a database that holds any other family. Re-runnable.
# Next: CAPTURE_LANG=en node scripts/4b-seed-extras.mjs

set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_demo_env

FAMILY=00000000-0000-0000-0000-000000000001
psql_demo() { docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

echo "Applying migrations (migrate.sh)…"
PSQL="docker exec -i $DB_CONTAINER psql -U postgres -d postgres" "$DOCKER_DIR/migrate.sh" | tail -3

others=$(psql_demo -tA <<<"SELECT count(*) FROM public.families WHERE id <> '$FAMILY'")
if [[ "$others" != "0" ]]; then
  echo "error: the demo database holds another family. Start over: scripts/9-teardown.sh --purge, scripts/2-bringup.sh." >&2
  exit 1
fi

DAY=$(node --input-type=module -e "import { captureDay } from '$SCREENSHOT_ROOT/scripts/capture-date.mjs'; console.log(captureDay())")
echo "Seeding the invented family (today = $DAY)…"
{
  echo "SET timezone = 'Europe/Berlin';"
  sed "s/CURRENT_DATE/DATE '$DAY'/g" "$DOCKER_DIR/seed-demo.sql"
} | psql_demo >/dev/null

# Photos from Unsplash (Unsplash License: free to use, no attribution required).
psql_demo <<SQL
SET timezone = 'Europe/Berlin';
UPDATE public.families SET name = 'Family Sommer' WHERE id = '$FAMILY';
UPDATE public.recipes r SET image_url = 'https://images.unsplash.com/' || p.photo || '?w=800&h=600&fit=crop&q=75'
  FROM (VALUES
    ('Spaghetti Bolognese', 'photo-1622973536968-3ead9e780960'),
    ('Chicken curry (mild)', 'photo-1565557623262-b51c2513a641'),
    ('Sheet-pan salmon + veg', 'photo-1467003909585-2f8a72700288'),
    ('Pizza dough (overnight)', 'photo-1513104890138-7c749659a591'),
    ('Apple cinnamon overnight oats', 'photo-1571748982800-fa51082c2224')
  ) AS p(title, photo)
  WHERE r.family_id = '$FAMILY' AND r.title = p.title;
-- 4b-seed-extras.mjs brings the rewards, from its catalogue.
DELETE FROM public.point_rewards WHERE family_id = '$FAMILY';
INSERT INTO public.devices (family_id, name, hardware_id, is_kiosk, last_seen) VALUES
  ('$FAMILY', 'Hallway tablet', 'wiki-shots-hallway', false, '$DAY 08:10'),
  ('$FAMILY', 'Alex''s phone',  'wiki-shots-phone-a', false, '$DAY 07:45'),
  ('$FAMILY', 'Sam''s laptop',  'wiki-shots-laptop',  false, '$DAY 08:30');
UPDATE public.devices SET name = 'Kitchen' WHERE family_id = '$FAMILY' AND is_kiosk;
UPDATE public.settings SET value = jsonb_set(value, '{url}', to_jsonb('http://$MOCK_HOST:8123'::text))
  WHERE family_id = '$FAMILY' AND key = 'home_assistant';
-- RTSP cameras, as most households have; the go2rtc mock knows them by name.
UPDATE public.settings SET value = jsonb_build_object('cameras', (
    SELECT jsonb_agg(c || jsonb_build_object('stream_type', 'rtsp',
             'stream_url', 'rtsp://' || replace(lower(c->>'name'), ' ', '-') || '.local/stream1') ORDER BY c->'position')
    FROM jsonb_array_elements(value->'cameras') c))
  WHERE family_id = '$FAMILY' AND key = 'cameras';
INSERT INTO public.settings (family_id, key, value) VALUES
  ('$FAMILY', 'weather_location', '{"type":"city","city":"Berlin"}'),
  ('$FAMILY', 'creatures_on_home', 'false')
  ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value;
CREATE TABLE IF NOT EXISTS tiedenwerk.screenshot_demo (anonymized_at timestamptz NOT NULL);
TRUNCATE tiedenwerk.screenshot_demo;
INSERT INTO tiedenwerk.screenshot_demo VALUES (now());
SQL

echo "Done. Next: CAPTURE_LANG=en node scripts/4b-seed-extras.mjs"
