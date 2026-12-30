-- Tiedenwerk — demo family seed.
--
-- Apply explicitly when you want a populated dataset for the public
-- demo box, dev iteration, or screenshots:
--
--   docker exec -i kinboard-db \
--     psql -U postgres -d postgres < webapp/docker/seed-demo.sql
--
-- Or via the helper script:
--
--   ./webapp/docker/start.sh seed-demo
--
-- Idempotent: the demo family is wiped before re-insert so the script
-- always produces the same known-good state. Active browser sessions
-- attached to the demo family see the orphan-cookie redirect (1.0.4+)
-- and get bounced to /join — by design, fresh state for visitors.
--
-- Dates are relative to CURRENT_DATE so events stay current without
-- re-running the seed every week.

BEGIN;

-- =========================================================================
-- Wipe-and-reset
-- =========================================================================
-- Cascades through FKs: devices, people, calendars, events, todos,
-- shopping_items, subjects, schedules, birthdays, notes, recipes,
-- recipe_ingredients, recipe_tags, meal_plans, meal_plan_entries.
-- The wipe has to be a *hard* delete. `migrations/056_soft_delete.sql` puts a
-- BEFORE DELETE trigger on people, notes, todos, birthdays, recipes and the
-- rest that stamps `deleted_at` and returns NULL, so the cascade leaves every
-- row in place with its id — and the re-insert below then fails on
-- `people_pkey`. That made this file's "idempotent" promise false on any
-- install carrying soft delete: the first seed worked and every later one
-- aborted the transaction, which is exactly what an hourly demo reset would
-- have hit. The trigger's own escape hatch turns it off for this transaction.
SET LOCAL kinboard.hard_delete = 'on';

DELETE FROM public.families WHERE id = '00000000-0000-0000-0000-000000000001';

-- =========================================================================
-- Family + join code
-- =========================================================================
-- setup_completed=true: a demo opens on the finished state. The getting-started
-- checklist is for a first run; here it would never go away, and it would cover
-- a third of a landscape wall above the board visitors came to look at.
INSERT INTO public.families (id, name, join_code, setup_completed) VALUES
    ('00000000-0000-0000-0000-000000000001', 'Demo Family', 'DEMO01', true);

-- =========================================================================
-- People (2 parents, 2 kids — gender-neutral names for a public demo)
-- =========================================================================
-- Colours come from PERSON_COLORS (src/lib/person-color.ts), not from Tailwind's
-- defaults: this seed backs the public demo, which should show the app's own
-- palette.
--
-- is_child matters more than it looks: /schedule and the Stundenplan widget both
-- need a child. Without one the demo says "Kein Kind eingerichtet", and nobody
-- finds the timetable and pack list seeded below.
INSERT INTO public.people (id, family_id, name, color, is_child, birth_date) VALUES
    ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', 'Alex',   '#4A8FD6', false, NULL),
    ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000001', 'Sam',    '#D667A0', false, NULL),
    ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-000000000001', 'Riley',  '#A968C4', true,
     ((CURRENT_DATE + 18) - INTERVAL '13 years')::date),
    ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-000000000001', 'Jordan', '#3FA56B', true,
     ((CURRENT_DATE + 87) - INTERVAL '10 years')::date),
    ('00000000-0000-0000-0000-0000000000a5', '00000000-0000-0000-0000-000000000001', 'Casey',  '#D98A2B', false, NULL);

-- =========================================================================
-- Devices — one fingerprinted "kitchen kiosk" so the family looks active
-- =========================================================================
INSERT INTO public.devices (id, family_id, name, fingerprint, hardware_id, is_kiosk, last_seen) VALUES
    ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-000000000001',
     'Kitchen Kiosk', 'demo-kiosk-fingerprint', 'demo-kiosk-hwid', true, NOW());

-- =========================================================================
-- Calendars (one per person + family + holidays)
-- =========================================================================
INSERT INTO public.calendars (id, family_id, person_id, name, color, sync_enabled, is_holidays) VALUES
    ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000001', NULL,
     'Family',    '#6366f1', true, false),
    ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1',
     'Alex',      '#3b82f6', true, false),
    ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a2',
     'Sam',       '#ec4899', true, false),
    ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3',
     'Riley',     '#a855f7', true, false),
    ('00000000-0000-0000-0000-0000000000b5', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4',
     'Jordan',    '#22c55e', true, false),
    ('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5',
     'Casey',     '#f59e0b', true, false),
    ('00000000-0000-0000-0000-0000000000b6', '00000000-0000-0000-0000-000000000001', NULL,
     'Holidays',  '#dc2626', false, true);

-- =========================================================================
-- Events (next 2 weeks, distributed across people)
-- =========================================================================
INSERT INTO public.events (calendar_id, title, description, location, start_at, end_at, all_day, person_id) VALUES
    -- Today
    ('00000000-0000-0000-0000-0000000000b4', 'Football practice', 'Pack a water bottle', 'Sports field',
     (CURRENT_DATE + TIME '11:30')::timestamptz, (CURRENT_DATE + TIME '12:30')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a3'),
    ('00000000-0000-0000-0000-0000000000b2', 'Pick up groceries', 'Check the shared list', '',
     (CURRENT_DATE + TIME '14:00')::timestamptz, (CURRENT_DATE + TIME '14:30')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a1'),
    ('00000000-0000-0000-0000-0000000000b1', 'Family movie night',         'Bring popcorn',       'Living room',
     (CURRENT_DATE + TIME '19:30')::timestamptz, (CURRENT_DATE + TIME '21:30')::timestamptz, false, NULL),

    -- Tomorrow
    ('00000000-0000-0000-0000-0000000000b2', 'Dentist appointment',        '6-month checkup',     'Dr. Becker',
     ((CURRENT_DATE + 1) + TIME '14:00')::timestamptz, ((CURRENT_DATE + 1) + TIME '14:45')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a1'),
    ('00000000-0000-0000-0000-0000000000b4', 'Soccer practice',            'Cleats + water',      'School field',
     ((CURRENT_DATE + 1) + TIME '17:00')::timestamptz, ((CURRENT_DATE + 1) + TIME '18:30')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a3'),

    -- +2 days
    ('00000000-0000-0000-0000-0000000000b5', 'Piano lesson',               '',                    'Mrs. Lin',
     ((CURRENT_DATE + 2) + TIME '16:00')::timestamptz, ((CURRENT_DATE + 2) + TIME '16:45')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a4'),
    ('00000000-0000-0000-0000-0000000000b3', 'Yoga class',                 '',                    'Studio Nord',
     ((CURRENT_DATE + 2) + TIME '19:00')::timestamptz, ((CURRENT_DATE + 2) + TIME '20:15')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a2'),

    -- +3 days
    ('00000000-0000-0000-0000-0000000000b1', 'Grandma over for dinner',    'She''s bringing dessert', 'Home',
     ((CURRENT_DATE + 3) + TIME '18:00')::timestamptz, ((CURRENT_DATE + 3) + TIME '21:00')::timestamptz, false, NULL),

    -- +4 days
    ('00000000-0000-0000-0000-0000000000b4', 'Math test',                  'Chapter 7 — fractions', 'School',
     ((CURRENT_DATE + 4) + TIME '09:00')::timestamptz, ((CURRENT_DATE + 4) + TIME '10:00')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a3'),

    -- +5 days (weekend prep)
    ('00000000-0000-0000-0000-0000000000b1', 'Grocery run',                'Weekly Aldi + Rewe',  '',
     ((CURRENT_DATE + 5) + TIME '10:00')::timestamptz, ((CURRENT_DATE + 5) + TIME '11:30')::timestamptz, false, NULL),

    -- +6 days
    ('00000000-0000-0000-0000-0000000000b1', 'Hiking trip',                'Weather permitting',  'Ardennes',
     (CURRENT_DATE + 6)::timestamptz, (CURRENT_DATE + 6)::timestamptz, true, NULL),

    -- Next week
    ('00000000-0000-0000-0000-0000000000b2', 'Team offsite',               'Q3 planning',         'Hamburg',
     ((CURRENT_DATE + 8) + TIME '09:00')::timestamptz, ((CURRENT_DATE + 8) + TIME '17:00')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a1'),
    ('00000000-0000-0000-0000-0000000000b5', 'School trip — museum',      'Lunchbox required',   'Naturkundemuseum',
     (CURRENT_DATE + 9)::timestamptz, (CURRENT_DATE + 9)::timestamptz, true,
     '00000000-0000-0000-0000-0000000000a4'),
    ('00000000-0000-0000-0000-0000000000b3', 'Book club',                  'Hanya Yanagihara',    'Café Lieblich',
     ((CURRENT_DATE + 10) + TIME '20:00')::timestamptz, ((CURRENT_DATE + 10) + TIME '22:00')::timestamptz, false,
     '00000000-0000-0000-0000-0000000000a2'),
    ('00000000-0000-0000-0000-0000000000b1', 'Anniversary',                'Reservation at La Trattoria', 'La Trattoria',
     ((CURRENT_DATE + 12) + TIME '19:00')::timestamptz, ((CURRENT_DATE + 12) + TIME '22:30')::timestamptz, false, NULL);

-- =========================================================================
-- Birthdays — relative to today so they always look upcoming
-- =========================================================================
INSERT INTO public.birthdays (family_id, name, date, notify_days_before, person_id) VALUES
    ('00000000-0000-0000-0000-000000000001', 'Riley',
     (SELECT birth_date FROM public.people WHERE id = '00000000-0000-0000-0000-0000000000a3'),
     7, '00000000-0000-0000-0000-0000000000a3'),
    ('00000000-0000-0000-0000-000000000001', 'Grandma Eve',
     (CURRENT_DATE + 5 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 1948) * INTERVAL '1 year')::date,
     7, NULL),
    ('00000000-0000-0000-0000-000000000001', 'Uncle Theo',
     (CURRENT_DATE + 32 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 1976) * INTERVAL '1 year')::date,
     14, NULL),
    ('00000000-0000-0000-0000-000000000001', 'Jordan',
     (SELECT birth_date FROM public.people WHERE id = '00000000-0000-0000-0000-0000000000a4'),
     7, '00000000-0000-0000-0000-0000000000a4'),
    ('00000000-0000-0000-0000-000000000001', 'Casey',
     (CURRENT_DATE + 51 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 2020) * INTERVAL '1 year')::date,
     7, '00000000-0000-0000-0000-0000000000a5'),
    ('00000000-0000-0000-0000-000000000001', 'Alex',
     (CURRENT_DATE + 110 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 1985) * INTERVAL '1 year')::date,
     14, '00000000-0000-0000-0000-0000000000a1'),
    ('00000000-0000-0000-0000-000000000001', 'Sam',
     (CURRENT_DATE + 175 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 1987) * INTERVAL '1 year')::date,
     14, '00000000-0000-0000-0000-0000000000a2'),
    ('00000000-0000-0000-0000-000000000001', 'Grandpa Mike',
     (CURRENT_DATE + 64 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 1946) * INTERVAL '1 year')::date,
     7, NULL),
    ('00000000-0000-0000-0000-000000000001', 'Aunt Lia',
     (CURRENT_DATE + 230 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 1980) * INTERVAL '1 year')::date,
     14, NULL),
    ('00000000-0000-0000-0000-000000000001', 'Cousin Mara',
     (CURRENT_DATE + 9 - (EXTRACT(YEAR FROM CURRENT_DATE)::int - 2012) * INTERVAL '1 year')::date,
     7, NULL);

-- =========================================================================
-- Shopping list
-- Categories MUST use the slugs in src/lib/shopping-categories.ts. The page
-- does `CATEGORIES[item.category]` and renders `null` for anything it does not
-- recognise, so English names here made every row disappear while the header
-- still counted them — the demo's shopping list read "14 of 16 to buy" above
-- an empty page. (mix of categories + checked state)
-- =========================================================================
INSERT INTO public.shopping_items (family_id, name, checked, category) VALUES
    ('00000000-0000-0000-0000-000000000001', 'Milk',          false, 'milchprodukte'),
    ('00000000-0000-0000-0000-000000000001', 'Yoghurt',       false, 'milchprodukte'),
    ('00000000-0000-0000-0000-000000000001', 'Eggs',          false, 'milchprodukte'),
    ('00000000-0000-0000-0000-000000000001', 'Bread',         false, 'backwaren'),
    ('00000000-0000-0000-0000-000000000001', 'Croissants',    false, 'backwaren'),
    ('00000000-0000-0000-0000-000000000001', 'Apples',        false, 'obst_gemuese'),
    ('00000000-0000-0000-0000-000000000001', 'Carrots',       false, 'obst_gemuese'),
    ('00000000-0000-0000-0000-000000000001', 'Spinach',       false, 'obst_gemuese'),
    ('00000000-0000-0000-0000-000000000001', 'Onions',        true,  'obst_gemuese'),
    ('00000000-0000-0000-0000-000000000001', 'Pasta',         false, 'vorrat'),
    ('00000000-0000-0000-0000-000000000001', 'Olive oil',     false, 'vorrat'),
    ('00000000-0000-0000-0000-000000000001', 'Coffee beans',  false, 'vorrat'),
    ('00000000-0000-0000-0000-000000000001', 'Toilet paper',  false, 'haushalt'),
    ('00000000-0000-0000-0000-000000000001', 'Dish soap',     true,  'haushalt'),
    ('00000000-0000-0000-0000-000000000001', 'Chicken breast',false, 'fleisch'),
    ('00000000-0000-0000-0000-000000000001', 'Salmon',        false, 'fleisch');

-- =========================================================================
-- Recipes (5 — covers Chefkoch-style imports + family classics)
-- =========================================================================
INSERT INTO public.recipes (id, family_id, title, description, source_url, source_domain, image_url,
                            servings, prep_time_minutes, cook_time_minutes, total_time_minutes,
                            difficulty, instructions, is_favorite) VALUES
    ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000001',
     'Spaghetti Bolognese',
     'The household standard. Make a double batch and freeze half.',
     NULL, NULL, NULL,
     4, 15, 60, 75, 'einfach',
     '["Heat olive oil in a deep pan; brown the ground beef.","Add onion + garlic + carrot; cook 5 min.","Add tomato passata, stock, bay leaf, pinch of nutmeg.","Simmer uncovered 45 min, stirring occasionally.","Cook spaghetti to al dente; drain, reserve a ladle of pasta water.","Toss pasta with sauce + pasta water; finish with parmesan."]'::jsonb,
     true),
    ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-000000000001',
     'Chicken curry (mild)',
     'Kid-approved. No spice; full coconut richness.',
     NULL, NULL, NULL,
     4, 10, 25, 35, 'einfach',
     '["Cube chicken; sear in a wok until edges brown.","Push to side; soften onion + ginger + garlic.","Stir in curry paste; cook 30 sec.","Add coconut milk + chicken stock; simmer 15 min.","Stir in spinach until wilted; finish with lime juice.","Serve over basmati rice."]'::jsonb,
     true),
    ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-000000000001',
     'Sheet-pan salmon + veg',
     'One pan, 25 minutes, healthy.',
     NULL, NULL, NULL,
     4, 10, 20, 30, 'einfach',
     '["Heat oven to 220C.","Toss broccoli + bell pepper + chickpeas with olive oil, salt, paprika.","Spread on a sheet pan; roast 10 min.","Push veg aside; lay salmon fillets, skin down. Brush with miso + maple glaze.","Roast 12 more min until salmon flakes.","Squeeze lemon, scatter sesame seeds."]'::jsonb,
     false),
    ('00000000-0000-0000-0000-0000000000c4', '00000000-0000-0000-0000-000000000001',
     'Pizza dough (overnight)',
     'Friday-night ritual. Make Thursday, bake Friday.',
     NULL, NULL, NULL,
     4, 20, 240, 1440, 'mittel',
     '["Mix flour, salt, yeast (small pinch) with water until shaggy.","Cover; rest 30 min, then 4 stretch-and-folds at 30-min intervals.","Refrigerate overnight (12-24h).","Divide into 4 balls; rest 1h at room temp before stretching.","Top + bake 7 min in a 280C oven on a hot stone.","Don''t skip the resting hours; structure is built by time."]'::jsonb,
     true),
    ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-000000000001',
     'Apple cinnamon overnight oats',
     'Kids assemble these themselves Sunday night for the week.',
     NULL, NULL, NULL,
     4, 5, 0, 5, 'einfach',
     '["Combine oats + milk + yoghurt + chia + maple syrup in 4 jars.","Top each with diced apple + cinnamon + walnut.","Lid, fridge, ready in the morning. Keeps 4 days."]'::jsonb,
     false);

-- Recipe ingredients (just enough to populate the UI; not exhaustive)
INSERT INTO public.recipe_ingredients (recipe_id, name, quantity, unit, sort_order) VALUES
    -- Bolognese
    ('00000000-0000-0000-0000-0000000000c1', 'Ground beef',     500, 'g',   1),
    ('00000000-0000-0000-0000-0000000000c1', 'Onion',           1,   'pc',  2),
    ('00000000-0000-0000-0000-0000000000c1', 'Carrot',          2,   'pc',  3),
    ('00000000-0000-0000-0000-0000000000c1', 'Garlic',          3,   'cloves', 4),
    ('00000000-0000-0000-0000-0000000000c1', 'Tomato passata',  700, 'g',   5),
    ('00000000-0000-0000-0000-0000000000c1', 'Spaghetti',       500, 'g',   6),
    ('00000000-0000-0000-0000-0000000000c1', 'Parmesan',        50,  'g',   7),
    -- Curry
    ('00000000-0000-0000-0000-0000000000c2', 'Chicken breast',  600, 'g',   1),
    ('00000000-0000-0000-0000-0000000000c2', 'Coconut milk',    400, 'ml',  2),
    ('00000000-0000-0000-0000-0000000000c2', 'Mild curry paste',2,   'tbsp',3),
    ('00000000-0000-0000-0000-0000000000c2', 'Spinach',         150, 'g',   4),
    ('00000000-0000-0000-0000-0000000000c2', 'Basmati rice',    300, 'g',   5),
    -- Salmon
    ('00000000-0000-0000-0000-0000000000c3', 'Salmon fillet',   600, 'g',   1),
    ('00000000-0000-0000-0000-0000000000c3', 'Broccoli',        1,   'head',2),
    ('00000000-0000-0000-0000-0000000000c3', 'Bell pepper',     2,   'pc',  3),
    ('00000000-0000-0000-0000-0000000000c3', 'Chickpeas',       400, 'g',   4),
    ('00000000-0000-0000-0000-0000000000c3', 'White miso',      1,   'tbsp',5),
    -- Pizza
    ('00000000-0000-0000-0000-0000000000c4', '00 flour',        500, 'g',   1),
    ('00000000-0000-0000-0000-0000000000c4', 'Water',           325, 'ml',  2),
    ('00000000-0000-0000-0000-0000000000c4', 'Salt',            10,  'g',   3),
    ('00000000-0000-0000-0000-0000000000c4', 'Fresh yeast',     2,   'g',   4),
    -- Oats
    ('00000000-0000-0000-0000-0000000000c5', 'Rolled oats',     200, 'g',   1),
    ('00000000-0000-0000-0000-0000000000c5', 'Milk',            500, 'ml',  2),
    ('00000000-0000-0000-0000-0000000000c5', 'Greek yoghurt',   200, 'g',   3),
    ('00000000-0000-0000-0000-0000000000c5', 'Chia seeds',      2,   'tbsp',4),
    ('00000000-0000-0000-0000-0000000000c5', 'Apple',           2,   'pc',  5);

-- =========================================================================
-- Meal plan — current week
-- =========================================================================
INSERT INTO public.meal_plans (id, family_id, week_start, notes) VALUES
    ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000001',
     date_trunc('week', CURRENT_DATE)::date, 'Light week — leftovers Friday');

INSERT INTO public.meal_plan_entries (meal_plan_id, date, meal_type, recipe_id, servings) VALUES
    ('00000000-0000-0000-0000-0000000000e1', date_trunc('week', CURRENT_DATE)::date,                       'dinner', '00000000-0000-0000-0000-0000000000c1', 4),
    ('00000000-0000-0000-0000-0000000000e1', (date_trunc('week', CURRENT_DATE) + interval '1 day')::date,  'dinner', '00000000-0000-0000-0000-0000000000c2', 4),
    ('00000000-0000-0000-0000-0000000000e1', (date_trunc('week', CURRENT_DATE) + interval '2 days')::date, 'dinner', '00000000-0000-0000-0000-0000000000c3', 4),
    ('00000000-0000-0000-0000-0000000000e1', (date_trunc('week', CURRENT_DATE) + interval '3 days')::date, 'dinner', '00000000-0000-0000-0000-0000000000c1', 4),
    ('00000000-0000-0000-0000-0000000000e1', (date_trunc('week', CURRENT_DATE) + interval '4 days')::date, 'dinner', '00000000-0000-0000-0000-0000000000c4', 4),
    ('00000000-0000-0000-0000-0000000000e1', (date_trunc('week', CURRENT_DATE) + interval '6 days')::date, 'dinner', '00000000-0000-0000-0000-0000000000c2', 4);

-- =========================================================================
-- Todos (mix of priorities, assignments, completion states)
-- =========================================================================
INSERT INTO public.todos (family_id, person_id, title, completed, due_date, priority, recurrence) VALUES
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Pay water bill',                 false, CURRENT_DATE + 2,  'high',   'once'),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a2', 'Sign permission slip — museum',  false, CURRENT_DATE + 4,  'medium', 'once'),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 'Math homework — Chapter 7',      false, CURRENT_DATE + 3,  'medium', 'once'),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 'Practice piano (30 min)',        false, CURRENT_DATE,      'low',    'daily'),
    ('00000000-0000-0000-0000-000000000001', NULL,                                    'Take out the recycling',         false, CURRENT_DATE + 1,  'medium', 'weekly'),
    ('00000000-0000-0000-0000-000000000001', NULL,                                    'Water the plants',               false, CURRENT_DATE,      'low',    'weekly'),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Book hairdresser',                false, CURRENT_DATE + 7,  'low',    'once'),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a2', 'Renew library books',             true,  CURRENT_DATE - 2,  'low',    'once'),
    ('00000000-0000-0000-0000-000000000001', NULL,                                    'Clean out the fridge',           true,  CURRENT_DATE - 1,  'medium', 'weekly');

-- =========================================================================
-- Notes (one on the wall, one in the notebook)
-- =========================================================================
-- The calendar formats the start in the family's time zone. A fixed time
-- in the note would disagree when the database uses a different zone.
INSERT INTO public.notes (family_id, content, pinned) VALUES
    ('00000000-0000-0000-0000-000000000001',
       E'Family movie night 🍿\nWho’s making popcorn?',
     true),
    ('00000000-0000-0000-0000-000000000001',
       E'For the picnic\nPack the blanket, a ball and water bottles.',
       false),
    ('00000000-0000-0000-0000-000000000001',
       'Window cleaner comes Wednesday at 10. Please clear the windowsills.',
     false),
    ('00000000-0000-0000-0000-000000000001',
     E'Returns to drop off:\n- Amazon parcel (printer cable, wrong type)\n- Library book "The Anthropocene Reviewed"',
     false);

-- =========================================================================
-- Subjects + schedule entries (school week for Riley + Jordan)
-- =========================================================================
INSERT INTO public.subjects (family_id, name, color, icon) VALUES
    ('00000000-0000-0000-0000-000000000001', 'Math',    '#ef4444', 'Calculator'),
    ('00000000-0000-0000-0000-000000000001', 'English', '#3b82f6', 'BookOpen'),
    ('00000000-0000-0000-0000-000000000001', 'German',  '#a855f7', 'Languages'),
    ('00000000-0000-0000-0000-000000000001', 'Physics', '#8b5cf6', 'Atom'),
    ('00000000-0000-0000-0000-000000000001', 'Biology', '#10b981', 'Leaf'),
    ('00000000-0000-0000-0000-000000000001', 'History', '#6b7280', 'Landmark'),
    ('00000000-0000-0000-0000-000000000001', 'PE',      '#ec4899', 'Dumbbell'),
    ('00000000-0000-0000-0000-000000000001', 'Art',     '#f59e0b', 'Palette'),
    ('00000000-0000-0000-0000-000000000001', 'Music',   '#06b6d4', 'Music');

-- day_of_week: 0=Sun, 1=Mon, ..., 6=Sat. time_slot.period numbered 1..n.
INSERT INTO public.schedules (family_id, person_id, day_of_week, time_slots) VALUES
    -- Riley (older kid) — Mon-Fri
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 1,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"Math","room":"R201"},{"period":2,"start":"08:50","end":"09:35","subject":"English","room":"R107"},{"period":3,"start":"09:55","end":"10:40","subject":"Biology","room":"R304"},{"period":4,"start":"10:45","end":"11:30","subject":"PE","room":"Gym"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 2,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"German","room":"R107"},{"period":2,"start":"08:50","end":"09:35","subject":"Math","room":"R201"},{"period":3,"start":"09:55","end":"10:40","subject":"History","room":"R215"},{"period":4,"start":"10:45","end":"11:30","subject":"Art","room":"R401"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 3,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"Physics","room":"R304"},{"period":2,"start":"08:50","end":"09:35","subject":"Math","room":"R201"},{"period":3,"start":"09:55","end":"10:40","subject":"English","room":"R107"},{"period":4,"start":"10:45","end":"11:30","subject":"PE","room":"Gym"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 4,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"Math","room":"R201"},{"period":2,"start":"08:50","end":"09:35","subject":"German","room":"R107"},{"period":3,"start":"09:55","end":"10:40","subject":"Biology","room":"R304"},{"period":4,"start":"10:45","end":"11:30","subject":"Music","room":"R412"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 5,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"English","room":"R107"},{"period":2,"start":"08:50","end":"09:35","subject":"History","room":"R215"},{"period":3,"start":"09:55","end":"10:40","subject":"Math","room":"R201"}]'::jsonb),
    -- Jordan (middle kid) — Mon-Fri, shorter days
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 1,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"Math","room":"R102"},{"period":2,"start":"08:50","end":"09:35","subject":"German","room":"R102"},{"period":3,"start":"09:55","end":"10:40","subject":"Art","room":"R401"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 2,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"PE","room":"Gym"},{"period":2,"start":"08:50","end":"09:35","subject":"Math","room":"R102"},{"period":3,"start":"09:55","end":"10:40","subject":"German","room":"R102"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 3,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"Music","room":"R412"},{"period":2,"start":"08:50","end":"09:35","subject":"German","room":"R102"},{"period":3,"start":"09:55","end":"10:40","subject":"Math","room":"R102"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 4,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"Math","room":"R102"},{"period":2,"start":"08:50","end":"09:35","subject":"English","room":"R107"},{"period":3,"start":"09:55","end":"10:40","subject":"PE","room":"Gym"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 5,
     '[{"period":1,"start":"08:00","end":"08:45","subject":"German","room":"R102"},{"period":2,"start":"08:50","end":"09:35","subject":"Math","room":"R102"},{"period":3,"start":"09:55","end":"10:40","subject":"Art","room":"R401"}]'::jsonb),
    -- Casey (youngest) — Mon-Fri half-days, primary-school style
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5', 1,
     '[{"period":1,"start":"08:15","end":"09:00","subject":"German","room":"K1"},{"period":2,"start":"09:00","end":"09:45","subject":"Math","room":"K1"},{"period":3,"start":"10:00","end":"10:45","subject":"Art","room":"K1"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5', 2,
     '[{"period":1,"start":"08:15","end":"09:00","subject":"Math","room":"K1"},{"period":2,"start":"09:00","end":"09:45","subject":"German","room":"K1"},{"period":3,"start":"10:00","end":"10:45","subject":"PE","room":"Gym"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5', 3,
     '[{"period":1,"start":"08:15","end":"09:00","subject":"German","room":"K1"},{"period":2,"start":"09:00","end":"09:45","subject":"Music","room":"R412"},{"period":3,"start":"10:00","end":"10:45","subject":"Math","room":"K1"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5', 4,
     '[{"period":1,"start":"08:15","end":"09:00","subject":"Math","room":"K1"},{"period":2,"start":"09:00","end":"09:45","subject":"German","room":"K1"},{"period":3,"start":"10:00","end":"10:45","subject":"PE","room":"Gym"}]'::jsonb),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5', 5,
     '[{"period":1,"start":"08:15","end":"09:00","subject":"Art","room":"K1"},{"period":2,"start":"09:00","end":"09:45","subject":"German","room":"K1"},{"period":3,"start":"10:00","end":"10:45","subject":"Math","room":"K1"}]'::jsonb);

-- =========================================================================
-- Integration settings — only takes effect on a demo deployment that
-- runs the docker-compose.demo.yml overlay. The mock-* services
-- accept any token and serve canned data. Self-hosters who don't run
-- the demo overlay won't have these hostnames resolve, which produces
-- a connection error in the HA settings page — but that's the same
-- behavior as connecting to any unreachable HA instance, so no harm.
-- =========================================================================
INSERT INTO public.settings (family_id, key, value) VALUES
    -- Home Assistant connection — points at the mock-ha container.
    -- energy_config + tesla_config wire the dashboards to the mock's
    -- sensor entities so /energy and /tesla render with believable data.
    -- access_token is NOT stored here — it lives in integration_secrets
    -- (see below), matching the server-only-secrets model the real app
    -- uses. Keeping it out of `settings` also keeps the sentinel-masking
    -- path exercised by e2e (a raw token in `settings` would defeat it).
    ('00000000-0000-0000-0000-000000000001', 'home_assistant', $${
        "url": "http://mock-ha:8123",
        "dashboards": [{
            "id": "home", "name": "Home", "type": "custom", "position": 0,
            "created_at": "2026-01-01T00:00:00Z",
            "cards": [
                {"id":"c1","entity_id":"light.ceiling_lamp","display_name":"Living room","card_type":"light","size":"medium"},
                {"id":"c2","entity_id":"light.night_light","display_name":"Hallway","card_type":"light","size":"medium"},
                {"id":"c3","entity_id":"light.pendant_lamp","display_name":"Dining","card_type":"light","size":"medium"},
                {"id":"c4","entity_id":"climate.e_auto_klima","display_name":"Tesla climate","card_type":"climate","size":"medium"},
                {"id":"c5","entity_id":"vacuum.saugroboter","display_name":"Robot vacuum","card_type":"vacuum","size":"medium"}
            ]
        }],
        "energy_config": {
            "solar_power": "sensor.batteriespeicher_solarleistung",
            "battery_charge_power": "sensor.batteriespeicher_ladeleistung",
            "battery_discharge_power": "sensor.batteriespeicher_entladeleistung",
            "grid_import_power": "sensor.stromzaehler_bezugsleistung",
            "grid_export_power": "sensor.stromzaehler_einspeiseleistung",
            "battery_soc": "sensor.batteriespeicher_ladezustand",
            "solar_energy_today": "sensor.batteriespeicher_solarertrag_heute",
            "battery_energy_in": "sensor.batteriespeicher_energie_geladen",
            "battery_energy_out": "sensor.batteriespeicher_energie_entladen",
            "grid_import": "sensor.stromzaehler_bezug_energie",
            "grid_export": "sensor.stromzaehler_einspeisung_energie",
            "cost_per_kwh_import": 0.32,
            "cost_per_kwh_export": 0.08
        },
        "tesla_config": {
            "battery_level": "sensor.e_auto_akkustand",
            "battery_range": "sensor.e_auto_reichweite",
            "charging_state": "sensor.e_auto_ladestatus",
            "charge_limit": "number.e_auto_ladelimit",
            "time_to_full_charge": "sensor.e_auto_restladezeit",
            "charger_power": "sensor.e_auto_ladeleistung",
            "charge_energy_added": "sensor.e_auto_ladeenergie",
            "inside_temperature": "sensor.e_auto_innentemperatur",
            "outside_temperature": "sensor.e_auto_aussentemperatur",
            "climate_state": "climate.e_auto_klima",
            "locked": "lock.e_auto_schloss",
            "windows": "cover.e_auto_fenster",
            "doors": "binary_sensor.e_auto_tueren",
            "trunk": "cover.e_auto_kofferraum",
            "frunk": "cover.e_auto_frunk",
            "tire_pressure_fl": "sensor.e_auto_reifendruck_vorne_links",
            "tire_pressure_fr": "sensor.e_auto_reifendruck_vorne_rechts",
            "tire_pressure_rl": "sensor.e_auto_reifendruck_hinten_links",
            "tire_pressure_rr": "sensor.e_auto_reifendruck_hinten_rechts",
            "odometer": "sensor.e_auto_kilometerstand",
            "location": "device_tracker.e_auto_standort",
            "state": "binary_sensor.e_auto_status",
            "show_on_dashboard": true
        }
    }$$::jsonb),

    -- Cameras — the mock-go2rtc serves three demo streams as a static SVG
    -- via /api/stream.mjpeg?src=NAME. Stream URLs go through the webapp's
    -- internal proxy, so cameras config just references the stream names.
    ('00000000-0000-0000-0000-000000000001', 'cameras',
     '{"cameras":[
        {"id":"cam1","name":"Kitchen","stream_type":"mjpeg","stream_url":"http://go2rtc:1984/api/stream.mjpeg?src=demo_kitchen","enabled":true,"position":0,"created_at":"2026-01-01T00:00:00Z"},
        {"id":"cam2","name":"Garden","stream_type":"mjpeg","stream_url":"http://go2rtc:1984/api/stream.mjpeg?src=demo_garden","enabled":true,"position":1,"created_at":"2026-01-01T00:00:00Z"},
        {"id":"cam3","name":"Front door","stream_type":"mjpeg","stream_url":"http://go2rtc:1984/api/stream.mjpeg?src=demo_front_door","enabled":true,"position":2,"created_at":"2026-01-01T00:00:00Z"}
     ]}'::jsonb);

-- =========================================================================
-- Integration secrets — server-only table (see
-- webapp/docker/migrations/020_integration_secrets.sql). The mock-ha token
-- above belongs here, not in `settings` (which is anon-readable), so
-- the demo box exercises the same read-path sentinel-masking as a real
-- install. ON CONFLICT DO UPDATE keeps this re-runnable by the hourly
-- demo-reset cron (family_id is also deleted-and-reinserted above, so a
-- plain INSERT would work too, but this matches the migration's style).
-- =========================================================================
INSERT INTO public.integration_secrets (family_id, key, value) VALUES
    ('00000000-0000-0000-0000-000000000001', 'home_assistant',
     jsonb_build_object('access_token', 'demo-token-not-real'))
ON CONFLICT (family_id, key)
  DO UPDATE SET value = EXCLUDED.value, updated_at = now();

-- =========================================================================
-- Vehicles (Vehicles plugin, v1.0.12+)
-- =========================================================================
-- One Tesla wired to the mock-tesla / mock-ha entities. The legacy
-- tesla_config blob in `settings` above is the back-compat fallback;
-- this row is what the v1.0.12+ /vehicles page actually reads.
INSERT INTO public.vehicles (family_id, vendor, position, nickname, color, config) VALUES
    ('00000000-0000-0000-0000-000000000001', 'tesla', 0, 'Model Y', '#cc0000',
     '{
        "battery_level": "sensor.e_auto_akkustand",
        "battery_range": "sensor.e_auto_reichweite",
        "charging_rate": "sensor.e_auto_laderate",
        "charging_state": "sensor.e_auto_ladestatus",
        "charge_limit": "number.e_auto_ladelimit",
        "time_to_full_charge": "sensor.e_auto_restladezeit",
        "charger_power": "sensor.e_auto_ladeleistung",
        "charge_energy_added": "sensor.e_auto_ladeenergie",
        "inside_temperature": "sensor.e_auto_innentemperatur",
        "outside_temperature": "sensor.e_auto_aussentemperatur",
        "climate_state": "climate.e_auto_klima",
        "locked": "lock.e_auto_schloss",
        "windows": "cover.e_auto_fenster",
        "doors": "binary_sensor.e_auto_tueren",
        "trunk": "cover.e_auto_kofferraum",
        "frunk": "cover.e_auto_frunk",
        "tire_pressure_fl": "sensor.e_auto_reifendruck_vorne_links",
        "tire_pressure_fr": "sensor.e_auto_reifendruck_vorne_rechts",
        "tire_pressure_rl": "sensor.e_auto_reifendruck_hinten_links",
        "tire_pressure_rr": "sensor.e_auto_reifendruck_hinten_rechts",
        "odometer": "sensor.e_auto_kilometerstand",
        "location": "device_tracker.e_auto_standort",
        "state": "binary_sensor.e_auto_status"
     }'::jsonb);

-- =========================================================================
-- Tickers (Stonks plugin, v1.0.19+)
-- =========================================================================
-- A small mixed watchlist: 2 stocks, 1 ETF, 2 crypto, 1 index.
-- Quotes hit Yahoo Finance from the demo box's egress; if the demo
-- box can't reach Yahoo, the per-ticker WidgetCard falls back to a
-- "quote unavailable" state — page still renders.
INSERT INTO public.tickers (family_id, position, symbol, asset_type, nickname, color) VALUES
    ('00000000-0000-0000-0000-000000000001', 0, 'AAPL',    'stock',  'Apple',     '#000000'),
    ('00000000-0000-0000-0000-000000000001', 1, 'MSFT',    'stock',  'Microsoft', '#0078d4'),
    ('00000000-0000-0000-0000-000000000001', 2, 'VOO',     'etf',    'S&P 500',   '#1f77b4'),
    ('00000000-0000-0000-0000-000000000001', 3, 'BTC-USD', 'crypto', 'Bitcoin',   '#f7931a'),
    ('00000000-0000-0000-0000-000000000001', 4, 'ETH-USD', 'crypto', 'Ethereum',  '#627eea'),
    ('00000000-0000-0000-0000-000000000001', 5, '^GDAXI',  'index',  'DAX',       '#0a5d2c');


-- =========================================================================
-- Pack list — matched to THIS seed's subject names
-- =========================================================================
-- DEFAULT_PACK_ITEMS in src/app/schedule/page.tsx keys on German subject names
-- (Sport, Kunst, Musik, ...) and matches with `includes()`. This seed's subjects
-- are English, so none of them matched and the "Für morgen einpacken" card never
-- rendered on the demo even once a child was marked. Seeding an explicit
-- schedule_pack_items row fixes the demo without touching the German defaults a
-- real household gets.
INSERT INTO public.settings (family_id, key, value) VALUES
    ('00000000-0000-0000-0000-000000000001', 'schedule_pack_items',
     -- Covers every subject on the timetable, not just the "special" ones:
     -- the card only lists items for TOMORROW's lessons, so a demo seeded with
     -- only PE/Art/Music renders nothing on four days out of five.
     '[{"subject":"PE","items":["Sports kit","Trainers","Water bottle"]},
       {"subject":"Art","items":["Apron","Brushes & paints"]},
       {"subject":"Music","items":["Instrument","Music book"]},
       {"subject":"Biology","items":["Lab notebook"]},
       {"subject":"Math","items":["Maths book","Calculator"]},
       {"subject":"English","items":["Reading book"]},
       {"subject":"German","items":["Vocab book"]},
       {"subject":"History","items":["Atlas"]},
       {"subject":"Physics","items":["Lab notebook","Ruler"]}]'::jsonb)
ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value;

-- =========================================================================
-- Notification preferences — subscribed=false, but preferences on
-- =========================================================================
-- Push is off while every toggle that depends on it is still on: the settings
-- page must not show those as active. Seeded so the regression suite can check.
INSERT INTO public.notification_preferences
    (family_id, device_id, shopping_reminders, shopping_collaborative,
     calendar_reminders, todo_reminders, todo_collaborative,
     default_event_reminder_minutes)
VALUES
    ('00000000-0000-0000-0000-000000000001', NULL, true, true, true, true, true, 15);

-- =========================================================================
-- Birthday density — ~50 entries spread across the year
-- =========================================================================
-- As many as a large family has, so that the year ring has crowded months to
-- draw; the hand-written entries above only fill the "next birthday" hero.
-- generate_series keeps the ~50 entries the same on every run.
INSERT INTO public.birthdays (family_id, name, date, notify_days_before, person_id)
SELECT
    '00000000-0000-0000-0000-000000000001',
    (ARRAY['Ada','Bruno','Cleo','Dmitri','Elif','Farid','Greta','Hugo','Ines','Jonas',
           'Kira','Lars','Maya','Nils','Olive','Pia','Quinn','Rosa','Sven','Tessa',
           'Uwe','Vera','Wim','Xenia','Yara','Zoe','Anton','Bea','Carl','Dora',
           'Emil','Frida','Gustav','Hanna','Ivo','Jette','Klaus','Lena','Mats','Nora',
           'Otto','Paula'])[i],
    (DATE_TRUNC('year', CURRENT_DATE)
       + ((i * 8.6)::int * INTERVAL '1 day')
       - ((20 + (i % 45)) * INTERVAL '1 year'))::date,
    7,
    NULL
FROM generate_series(1, 42) AS i;


-- =========================================================================
-- Pocket money — one account per child
-- =========================================================================
-- /pocket-money showed every demo visitor an empty state, so the evolving
-- avatar, the saving goal and the allowance countdown — the whole point of the
-- feature — were invisible. Balances are chosen so the two children sit at
-- different avatar tiers, which is what makes the progression legible.
INSERT INTO public.pocket_money_accounts
    (family_id, person_id, currency, balance_cents, apr_bps, weekly_allowance_cents,
     allowance_day_of_week, lifetime_saved_cents)
VALUES
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3',
     'EUR', 2480, 300, 500, 6, 7300),
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4',
     'EUR', 640, 300, 300, 6, 1900);

-- Their creatures (RFC-017): a dragon and a penguin growing with the money
-- saved above, at the stages it reaches. (The seed used to name a turtle,
-- which was never one of the species, src/plugins/pocket-money/catalog/
-- avatars.json.) Until RFC-017 these were columns of
-- the account; the seed wrote them there, and since the move the demo
-- children had no creature at all -- the one-time backfill runs only when the
-- table is created, before this seed. Guarded like the sections below.
DO $seed$
BEGIN
  IF to_regclass('public.creatures') IS NOT NULL THEN
    INSERT INTO public.creatures
        (person_id, family_id, species, style, best_tier, last_seen_tier, grows_with, enabled)
    VALUES
        ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-000000000001', 'dragon', 'classic', 4, 4, 'money', true),
        ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-000000000001', 'penguin', 'classic', 2, 2, 'money', true)
    ON CONFLICT (person_id) DO NOTHING;
  END IF;

  -- Let visitors try both a reward they can request now and one they
  -- can work towards. Complete real tasks so the normal trigger awards
  -- the points and reopening a task reverses the award.
  IF to_regclass('public.point_rewards') IS NOT NULL THEN
    INSERT INTO public.todos (family_id, person_id, title, due_date, recurrence, points) VALUES
      ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a3', 'Set the table', CURRENT_DATE, 'once', 30),
      ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a4', 'Feed the cat', CURRENT_DATE, 'once', 20);
    UPDATE public.todos SET completed = true
      WHERE family_id = '00000000-0000-0000-0000-000000000001' AND title IN ('Set the table', 'Feed the cat');
    UPDATE public.todos SET points = 10
      WHERE family_id = '00000000-0000-0000-0000-000000000001' AND title IN ('Math homework — Chapter 7', 'Practice piano (30 min)');
    INSERT INTO public.point_rewards (family_id, title, cost_points, icon) VALUES
      ('00000000-0000-0000-0000-000000000001', 'Pick the film tonight', 30, '🍿'),
      ('00000000-0000-0000-0000-000000000001', 'Choose dessert', 20, '🍨'),
      ('00000000-0000-0000-0000-000000000001', 'Family bowling trip', 60, '🎳');
  END IF;

  IF to_regclass('public.pocket_money_goals') IS NOT NULL THEN
    INSERT INTO public.pocket_money_goals (account_id, name, target_amount_cents, is_primary)
    SELECT account.id, goal.name, goal.target_cents, true
    FROM public.pocket_money_accounts account
    JOIN (VALUES
      ('00000000-0000-0000-0000-0000000000a3'::uuid, 'Skateboard', 5000),
      ('00000000-0000-0000-0000-0000000000a4'::uuid, 'Football', 1800)
    ) AS goal(person_id, name, target_cents) ON account.person_id = goal.person_id
    WHERE account.family_id = '00000000-0000-0000-0000-000000000001';
  END IF;
END $seed$;

-- =========================================================================
-- Everything shipped since this seed was first written
-- =========================================================================
-- The seed had drifted a long way behind the product: it wrote four settings
-- keys out of the twenty-three the app knows, and populated none of the
-- tables added by RFC-003 (media players), RFC-004 (timers), RFC-005
-- (messages), RFC-006 (the device catalogue) or RFC-007 (rooms). A visitor
-- therefore met a demo that showed none of the last two months of work.
--
-- Every section below is guarded on `to_regclass`. The whole file is one
-- transaction, so a single reference to a table an older install has not
-- migrated yet would abort the entire seed and leave the demo with nothing.
-- The guards let the same file seed a current box and an older one.
--
-- Deliberately NOT seeded: `integration_tokens`, `integration_clients`,
-- `oauth_credentials`, `push_subscriptions`, `device_sessions`,
-- `domain_events`, `notification_logs`, `scheduled_notifications` and
-- `integration_idempotency`. Those are credentials and runtime bookkeeping.
-- A public demo anybody can join should hold no secrets, and seeding
-- machine-generated rows would only make them stale. `attention_items` is
-- left alone for the same reason: the engine computes it, and a seeded row
-- would be a hint about a state the demo is no longer in.

-- Settings the seed never learned about. ON CONFLICT DO UPDATE so re-running
-- moves an existing demo forward rather than erroring.
INSERT INTO public.settings (family_id, key, value) VALUES
    -- Widgets are the demo's shop window. The defaults hide most of them
    -- because a fresh household has no data behind them; the demo does, so
    -- the ones with something to show are switched on. `photos` stays off —
    -- it needs a photo source, and there is no credential-free one to seed.
    ('00000000-0000-0000-0000-000000000001', 'widget_visibility',
     '{"weather":true,"upcomingEvents":true,"weekOverview":true,"schedule":true,
       "tasks":true,"mealPlan":true,"birthday":true,"wasteCollection":false,
       "notes":true,"shopping":true,"vehicles":true,"stonks":false,
       "pocketMoney":true,"photos":false,"timers":true,"media":true,
       "messages":true}'::jsonb),
    ('00000000-0000-0000-0000-000000000001', 'week_start', '"monday"'::jsonb),
    ('00000000-0000-0000-0000-000000000001', 'currency', '"EUR"'::jsonb),
    ('00000000-0000-0000-0000-000000000001', 'locale', '"en"'::jsonb),
    ('00000000-0000-0000-0000-000000000001', 'weather_units', '"metric"'::jsonb),
    ('00000000-0000-0000-0000-000000000001', 'weather_location', '{"type":"city","city":"Hamburg"}'::jsonb),
    -- RFC-014: the demo lives in Hamburg and has picked it, so visitors are
    -- not asked "Which state are you in?".
    ('00000000-0000-0000-0000-000000000001', 'holiday_region', '{"code":"DE-HH","chosen":true}'::jsonb),
    -- RFC-014 §8: the sync is on for the demo, so the OpenHolidays rows and
    -- the ODbL line are where visitors see them. Empty status: the demo's
    -- hourly reset recreates the family, and ofelia.demo.ini fetches again.
    ('00000000-0000-0000-0000-000000000001', 'school_holiday_sync',
     '{"enabled":true,"region":"DE-HH","group":null,"pending":null,"last_success_at":null,"last_error_at":null,"last_error":null}'::jsonb)
ON CONFLICT (family_id, key) DO UPDATE SET value = EXCLUDED.value;

-- `enabled_plugins` is deliberately absent: a plugin missing from that blob
-- counts as enabled (use-enabled-plugins.ts), so writing it can only ever
-- turn things off, and a plugin shipped after this seed would arrive
-- switched off on the demo alone.

-- Rooms and the device catalogue (RFC-006, RFC-007) — the room-by-room
-- automation screen has nothing to draw without them. Entity ids are the
-- ones the mock-ha container actually serves, so the tiles carry live state
-- rather than sitting at "Not reachable".
DO $seed$
BEGIN
  IF to_regclass('public.rooms') IS NOT NULL THEN
    INSERT INTO public.rooms (id, family_id, name, icon, color, position) VALUES
      ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000001', 'Hallway',     'door-open', '#67f264', 0),
      ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000001', 'Living room', 'sofa',      '#4A8FD6', 1),
      ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-000000000001', 'Kitchen',     'utensils',  '#D667A0', 2),
      ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-000000000001', 'Garage',      'car',       NULL,      3);
  END IF;

  IF to_regclass('public.catalogue_items') IS NOT NULL THEN
    -- `room` (the legacy free text) is filled as well as `room_id`: RFC-007
    -- keeps it for one release as the copy a household recovers from, and a
    -- demo that seeds only the new column would not exercise that path.
    INSERT INTO public.catalogue_items
      (family_id, kind, entity_id, builtin_key, name, room, room_id, position) VALUES
      ('00000000-0000-0000-0000-000000000001', 'ha_entity', 'light.night_light',              NULL, 'Hall light',        'Hallway',     '00000000-0000-0000-0000-0000000000f1', 0),
      ('00000000-0000-0000-0000-000000000001', 'ha_entity', 'light.ceiling_lamp',        NULL, 'Living room light', 'Living room', '00000000-0000-0000-0000-0000000000f2', 1),
      ('00000000-0000-0000-0000-000000000001', 'ha_entity', 'light.pendant_lamp',          NULL, 'Dining table',      'Kitchen',     '00000000-0000-0000-0000-0000000000f3', 2),
      ('00000000-0000-0000-0000-000000000001', 'ha_entity', 'sensor.indoor_temperature',  NULL, 'Indoor temperature','Living room', '00000000-0000-0000-0000-0000000000f2', 3),
      ('00000000-0000-0000-0000-000000000001', 'ha_entity', 'sensor.outdoor_temperature', NULL, 'Outside temperature','Garage',     '00000000-0000-0000-0000-0000000000f4', 4),
      -- A row with no entity behind it: the catalogue holds things that are
      -- not smart devices, and the screen must render one without inventing
      -- a state for it.
      ('00000000-0000-0000-0000-000000000001', 'builtin',   NULL, 'bike', 'Riley''s bike', 'Garage', '00000000-0000-0000-0000-0000000000f4', 5);
  END IF;

  -- Media players (RFC-003 M1). The widget only appears while something is
  -- playing, and the /media page lists them either way.
  IF to_regclass('public.media_players') IS NOT NULL THEN
    INSERT INTO public.media_players (family_id, position, driver, nickname, config) VALUES
      ('00000000-0000-0000-0000-000000000001', 0, 'home_assistant', 'Kitchen speaker',
       '{"entity_id":"media_player.kitchen_radio"}'::jsonb),
      ('00000000-0000-0000-0000-000000000001', 1, 'home_assistant', 'Living room TV',
       '{"entity_id":"media_player.living_room_tv"}'::jsonb);
  END IF;

  -- School holidays: without one the timetable demo cannot show the thing
  -- that makes it interesting — the packing reminders going quiet.
  IF to_regclass('public.school_holidays') IS NOT NULL THEN
    INSERT INTO public.school_holidays (family_id, name, starts_on, ends_on) VALUES
      ('00000000-0000-0000-0000-000000000001', 'Autumn half-term',
       (CURRENT_DATE + INTERVAL '24 days')::date,
       (CURRENT_DATE + INTERVAL '32 days')::date),
      ('00000000-0000-0000-0000-000000000001', 'Christmas holidays',
       (CURRENT_DATE + INTERVAL '90 days')::date,
       (CURRENT_DATE + INTERVAL '104 days')::date);
  END IF;

  -- Recipe tags: the seed already writes recipes, so the tag filter on
  -- /recipes had nothing to filter by.
  IF to_regclass('public.recipe_tags') IS NOT NULL THEN
    INSERT INTO public.recipe_tags (family_id, name, color) VALUES
      ('00000000-0000-0000-0000-000000000001', 'Quick',      '#4A8FD6'),
      ('00000000-0000-0000-0000-000000000001', 'Vegetarian', '#67C46A'),
      ('00000000-0000-0000-0000-000000000001', 'Family favourite', '#D667A0');
  END IF;

  -- Gift ideas hang off whichever birthdays the seed created above; picked
  -- by subquery rather than a hardcoded id so this survives that list
  -- being edited.
  IF to_regclass('public.birthday_gift_ideas') IS NOT NULL THEN
    INSERT INTO public.birthday_gift_ideas (family_id, birthday_id, text, bought)
    SELECT '00000000-0000-0000-0000-000000000001', b.id, g.text, g.bought
    FROM (SELECT id FROM public.birthdays WHERE family_id = '00000000-0000-0000-0000-000000000001' ORDER BY id LIMIT 1) b
    CROSS JOIN (VALUES ('Bouldering session', false), ('Field guide to birds', true)) AS g(text, bought);
  END IF;

  -- Shopping autocomplete has nothing to suggest on a fresh box.
  IF to_regclass('public.item_catalog') IS NOT NULL THEN
    INSERT INTO public.item_catalog (family_id, name, name_normalized, category, default_unit, source)
    VALUES
      ('00000000-0000-0000-0000-000000000001', 'Milk',    'milk',    'Dairy',   'l',     'demo'),
      ('00000000-0000-0000-0000-000000000001', 'Bread',   'bread',   'Bakery',  'loaf',  'demo'),
      ('00000000-0000-0000-0000-000000000001', 'Apples',  'apples',  'Produce', 'kg',    'demo'),
      ('00000000-0000-0000-0000-000000000001', 'Coffee',  'coffee',  'Pantry',  'pack',  'demo');
  END IF;

  -- One message, unacknowledged but two hours old (RFC-005): past the minute
  -- it would have taken over the board, so it sits quietly in the widget
  -- waiting for somebody to tap "Got it" — which is the half of the feature
  -- worth demonstrating. A fresh one would hijack the screen of every
  -- visitor who loaded the demo.
  IF to_regclass('public.messages') IS NOT NULL THEN
    INSERT INTO public.messages (family_id, body, created_at)
    VALUES ('00000000-0000-0000-0000-000000000001', 'Back by six — dinner is in the oven', now() - INTERVAL '2 hours');
  END IF;
END
$seed$;


COMMIT;

\echo
\echo 'Demo family seeded. Join code: DEMO01'
\echo
