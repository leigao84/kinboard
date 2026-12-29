-- Two people editing one recipe keep each other's changes.
--
-- The edit form is filled once and may stay open while somebody else changes
-- the recipe. Its save compared the form with the recipe as it was by then, so
-- an ingredient added elsewhere was deleted again and a corrected amount put
-- back, without a word.
--
-- Now a recipe carries a mark of its content, `content_rev`, that changes
-- with every change to its text, ingredients or tags (a heart is not one), and
--
--   save_recipe_edit()  writes one edit as a whole, and only when the recipe
--                       still is the one the edit was worked out against.
--                       Otherwise it writes nothing and says 'changed'; the
--                       page then works the edit out again against the newer
--                       recipe (src/lib/recipe-edit.ts).
--
-- A browser tab still running the previous version writes the tables itself
-- and cannot say what it had loaded. Its change to a recipe that ANOTHER
-- device saved through save_recipe_edit(), or an assistant or the server
-- changed, in the last day is refused, with nothing of it written: the page
-- says the recipe could not be saved, and after a reload it runs this version.
--
-- After a rollback every page is the previous version and a reload does not
-- help. So a browser's own table write never leads to a refusal: devices on an
-- older image edit each other's recipes as before. What stays refused there,
-- until the day is over, is a recipe this version saved before the rollback or
-- an assistant changed.
--
-- `content_changed_at` / `content_changed_by` are what that is decided by.
-- All three columns are the triggers' own: whatever a statement (or a restored
-- file) puts there is replaced.
--
-- Additive (three columns, functions, triggers) and idempotent.

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('tiedenwerk.143_recipe_edits_keep_both'));

ALTER TABLE public.recipes
  ADD COLUMN IF NOT EXISTS content_rev UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS content_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS content_changed_by UUID;

COMMENT ON COLUMN public.recipes.content_rev IS
  'Changes with every change to the recipe''s text, ingredients or tags; save_recipe_edit() compares it.';

CREATE OR REPLACE FUNCTION public.recipes_track_content()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  -- A statement that sets content_rev is recipe_parts_track_content below:
  -- the ingredients or tags changed, not the row.
  parts BOOLEAN;
  own BOOLEAN;
  browser BOOLEAN := current_user = 'authenticated';
  -- A browser writing the tables itself: a page of the previous version.
  direct BOOLEAN := current_user = 'authenticated'
                    AND coalesce(current_setting('tiedenwerk.recipe_save', true), '') <> 'on';
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.content_rev := gen_random_uuid();
    NEW.content_changed_at := NULL;
    NEW.content_changed_by := NULL;
    RETURN NEW;
  END IF;

  parts := NEW.content_rev IS DISTINCT FROM OLD.content_rev;
  own := (NEW.title, NEW.description, NEW.servings, NEW.prep_time_minutes, NEW.cook_time_minutes,
          NEW.total_time_minutes, NEW.difficulty, NEW.instructions, NEW.image_url)
         IS DISTINCT FROM
         (OLD.title, OLD.description, OLD.servings, OLD.prep_time_minutes, OLD.cook_time_minutes,
          OLD.total_time_minutes, OLD.difficulty, OLD.instructions, OLD.image_url);
  NEW.content_rev := OLD.content_rev;
  NEW.content_changed_at := OLD.content_changed_at;
  NEW.content_changed_by := OLD.content_changed_by;
  IF NOT parts AND NOT own THEN
    RETURN NEW;
  END IF;

  IF direct
     AND OLD.content_changed_at > now() - INTERVAL '1 day'
     AND OLD.content_changed_by IS DISTINCT FROM public.current_device_id() THEN
    RAISE EXCEPTION 'this recipe was changed on another device in the meantime'
      USING ERRCODE = 'PT409', HINT = 'Reload the page and edit the recipe again.';
  END IF;

  NEW.content_rev := gen_random_uuid();
  -- The ingredients and tags do not count as an edit of the recipe's own row.
  IF parts AND NOT own THEN
    NEW.updated_at := OLD.updated_at;
  END IF;
  -- Not remembered: after a rollback every page writes like this, and each
  -- device's edit would shut the others out of the recipe for a day.
  IF direct THEN
    RETURN NEW;
  END IF;
  -- Not an edit: the ingredients and tags that follow a new recipe's row, and
  -- the server keeping a copy of a picture (nothing but image_url differs).
  IF OLD.content_changed_at IS NULL AND OLD.created_at > now() - INTERVAL '1 minute' AND parts THEN
    RETURN NEW;
  END IF;
  IF NOT browser AND NOT parts
     AND (NEW.title, NEW.description, NEW.servings, NEW.prep_time_minutes, NEW.cook_time_minutes,
          NEW.total_time_minutes, NEW.difficulty, NEW.instructions)
         IS NOT DISTINCT FROM
         (OLD.title, OLD.description, OLD.servings, OLD.prep_time_minutes, OLD.cook_time_minutes,
          OLD.total_time_minutes, OLD.difficulty, OLD.instructions) THEN
    RETURN NEW;
  END IF;
  NEW.content_changed_at := now();
  NEW.content_changed_by := CASE WHEN browser THEN public.current_device_id() END;
  RETURN NEW;
END $$;

-- zz_: after the updated_at trigger, whose stamp it takes back for a change
-- to the ingredients or tags alone.
DROP TRIGGER IF EXISTS zz_recipes_track_content ON public.recipes;
CREATE TRIGGER zz_recipes_track_content BEFORE INSERT OR UPDATE ON public.recipes
  FOR EACH ROW EXECUTE FUNCTION public.recipes_track_content();

-- Ingredients and tag links: one touch of each recipe per statement.
CREATE OR REPLACE FUNCTION public.recipe_parts_track_content()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN
    UPDATE public.recipes SET content_rev = gen_random_uuid()
     WHERE id IN (SELECT recipe_id FROM new_rows);
  END IF;
  IF TG_OP = 'DELETE' THEN
    UPDATE public.recipes SET content_rev = gen_random_uuid()
     WHERE id IN (SELECT recipe_id FROM old_rows);
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['recipe_ingredients', 'recipe_tag_assignments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS recipe_parts_insert ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS recipe_parts_update ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS recipe_parts_delete ON public.%I', t);
    EXECUTE format('CREATE TRIGGER recipe_parts_insert AFTER INSERT ON public.%I REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.recipe_parts_track_content()', t);
    EXECUTE format('CREATE TRIGGER recipe_parts_update AFTER UPDATE ON public.%I REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.recipe_parts_track_content()', t);
    EXECUTE format('CREATE TRIGGER recipe_parts_delete AFTER DELETE ON public.%I REFERENCING OLD TABLE AS old_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.recipe_parts_track_content()', t);
  END LOOP;
END $$;

-- One edit, whole or not at all, by the browser under its own row-level
-- security (SECURITY INVOKER: it can write what the caller could write).
--   p_fields       the recipe's changed columns; a column left out stays
--   p_ingredients  {"deletes": [id], "updates": [{"id", "patch": {…}}], "inserts": [{…}]}
--   p_tags_add, p_tags_remove  tag names, compared without case
-- Answers 'saved', 'changed' (it is not at p_rev any more) or 'gone'.
CREATE OR REPLACE FUNCTION public.save_recipe_edit(
  p_recipe_id UUID, p_rev UUID, p_fields JSONB, p_ingredients JSONB, p_tags_add TEXT[], p_tags_remove TEXT[]
) RETURNS TEXT LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r public.recipes%ROWTYPE;
  f JSONB := coalesce(p_fields, '{}'::jsonb);
  item JSONB;
  p JSONB;
  tag TEXT;
  tag_id_ UUID;
BEGIN
  SELECT * INTO r FROM public.recipes WHERE id = p_recipe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  IF r.content_rev IS DISTINCT FROM p_rev THEN RETURN 'changed'; END IF;
  PERFORM set_config('tiedenwerk.recipe_save', 'on', true);

  IF f <> '{}'::jsonb THEN
    UPDATE public.recipes SET
      title = CASE WHEN f ? 'title' THEN f ->> 'title' ELSE title END,
      description = CASE WHEN f ? 'description' THEN f ->> 'description' ELSE description END,
      image_url = CASE WHEN f ? 'image_url' THEN f ->> 'image_url' ELSE image_url END,
      servings = CASE WHEN f ? 'servings' THEN (f ->> 'servings')::INTEGER ELSE servings END,
      prep_time_minutes = CASE WHEN f ? 'prep_time_minutes' THEN (f ->> 'prep_time_minutes')::INTEGER ELSE prep_time_minutes END,
      cook_time_minutes = CASE WHEN f ? 'cook_time_minutes' THEN (f ->> 'cook_time_minutes')::INTEGER ELSE cook_time_minutes END,
      total_time_minutes = CASE WHEN f ? 'total_time_minutes' THEN (f ->> 'total_time_minutes')::INTEGER ELSE total_time_minutes END,
      difficulty = CASE WHEN f ? 'difficulty' THEN f ->> 'difficulty' ELSE difficulty END,
      instructions = CASE WHEN f ? 'instructions' THEN f -> 'instructions' ELSE instructions END
     WHERE id = p_recipe_id;
  END IF;

  DELETE FROM public.recipe_ingredients
   WHERE recipe_id = p_recipe_id
     AND id IN (SELECT d::uuid FROM jsonb_array_elements_text(coalesce(p_ingredients -> 'deletes', '[]'::jsonb)) AS d);
  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(p_ingredients -> 'updates', '[]'::jsonb)) LOOP
    p := item -> 'patch';
    UPDATE public.recipe_ingredients SET
      name = CASE WHEN p ? 'name' THEN p ->> 'name' ELSE name END,
      quantity = CASE WHEN p ? 'quantity' THEN (p ->> 'quantity')::NUMERIC ELSE quantity END,
      unit = CASE WHEN p ? 'unit' THEN p ->> 'unit' ELSE unit END,
      notes = CASE WHEN p ? 'notes' THEN p ->> 'notes' ELSE notes END,
      group_name = CASE WHEN p ? 'group_name' THEN p ->> 'group_name' ELSE group_name END,
      category = CASE WHEN p ? 'category' THEN p ->> 'category' ELSE category END,
      sort_order = CASE WHEN p ? 'sort_order' THEN (p ->> 'sort_order')::INTEGER ELSE sort_order END
     WHERE recipe_id = p_recipe_id AND id = (item ->> 'id')::uuid;
  END LOOP;
  INSERT INTO public.recipe_ingredients (recipe_id, name, quantity, unit, notes, group_name, category, sort_order)
  SELECT p_recipe_id, i ->> 'name', (i ->> 'quantity')::NUMERIC, i ->> 'unit', i ->> 'notes',
         i ->> 'group_name', i ->> 'category', (i ->> 'sort_order')::INTEGER
    FROM jsonb_array_elements(coalesce(p_ingredients -> 'inserts', '[]'::jsonb)) AS i;

  DELETE FROM public.recipe_tag_assignments a USING public.recipe_tags t
   WHERE a.recipe_id = p_recipe_id AND t.id = a.tag_id
     AND lower(t.name) IN (SELECT lower(x) FROM unnest(p_tags_remove) AS x);
  FOREACH tag IN ARRAY coalesce(p_tags_add, '{}') LOOP
    tag := btrim(tag);
    CONTINUE WHEN tag = '';
    SELECT id INTO tag_id_ FROM public.recipe_tags
     WHERE family_id = r.family_id AND lower(name) = lower(tag) ORDER BY created_at LIMIT 1;
    IF tag_id_ IS NULL THEN
      INSERT INTO public.recipe_tags (family_id, name) VALUES (r.family_id, tag) RETURNING id INTO tag_id_;
    END IF;
    INSERT INTO public.recipe_tag_assignments (recipe_id, tag_id) VALUES (p_recipe_id, tag_id_) ON CONFLICT DO NOTHING;
  END LOOP;

  PERFORM set_config('tiedenwerk.recipe_save', '', true);
  RETURN 'saved';
END $$;

REVOKE ALL ON FUNCTION public.save_recipe_edit(UUID, UUID, JSONB, JSONB, TEXT[], TEXT[]) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.save_recipe_edit(UUID, UUID, JSONB, JSONB, TEXT[], TEXT[]) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.save_recipe_edit(UUID, UUID, JSONB, JSONB, TEXT[], TEXT[]) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.save_recipe_edit(UUID, UUID, JSONB, JSONB, TEXT[], TEXT[]) TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
