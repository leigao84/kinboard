-- A restored recipe is nobody's edit.
--
-- 143_recipe_edits_keep_both.sql closes a recipe that the server changed to
-- pages of the previous version for a day. The ingredients that follow a new
-- recipe's row were told from such a change by the recipe's created_at, under
-- a minute ago. A restored recipe keeps the day it was first written, so every
-- one with ingredients or tags counted as changed by the server, and on an
-- older image, after a rollback, it could not be edited for a day.
--
-- Now the row says when it was put into this database: content_inserted_at.
-- The trigger sets it, whatever a statement or a restored file says, so it
-- holds for a restore by any version's importer. Rows from before this
-- migration have none; they are not new.
--
-- Nothing else in the function differs from 143.
-- Additive (one column) and idempotent.

ALTER TABLE public.recipes ADD COLUMN IF NOT EXISTS content_inserted_at TIMESTAMPTZ;

COMMENT ON COLUMN public.recipes.content_inserted_at IS
  'When this row was put into this database, by the trigger; unlike created_at a restore does not carry it over.';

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
    NEW.content_inserted_at := now();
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
  NEW.content_inserted_at := OLD.content_inserted_at;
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
  -- Not an edit: the ingredients and tags that follow a new or restored
  -- recipe's row, and the server keeping a copy of a picture (nothing but
  -- image_url differs).
  IF OLD.content_changed_at IS NULL AND OLD.content_inserted_at > now() - INTERVAL '1 minute' AND parts THEN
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

NOTIFY pgrst, 'reload schema';
