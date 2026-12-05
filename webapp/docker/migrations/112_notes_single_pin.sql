-- migrations/112_notes_single_pin.sql — a family pins one note, not several.
--
-- The pin means "the note on the wall": beside the clock on Home and in
-- the screensaver's turn, and both places have room for exactly one.
-- Since the unified Notes (108) the pin itself belonged to as many
-- notes as a family cared to pin, and the wall quietly showed the most
-- recently changed of them — so a note could stand in the list with
-- its pin lit and never appear anywhere, and unpinning the wall's note
-- promoted whichever pinned note was next most recent, a note nobody
-- had chosen for the wall. The pin now says what the wall can do:
-- pinning a note unpins the one before it.
--
-- WHY THIS IS DONE IN THE DATABASE
--
-- A pin is written from more places than any one of them owns. The
-- Notes list and the drawing sheet write straight through PostgREST
-- from the browser; the Integration API's PATCH route writes with the
-- service role. A rule kept in a screen leaves every other writer free
-- to pin a second note, so the rule lives here, in two pieces that
-- cover every writer at once:
--
--   1. a BEFORE INSERT / BEFORE UPDATE OF pinned trigger: when a note
--      becomes pinned, every other pinned note of its family is
--      unpinned first — so the pin moves to the new note, rather than
--      the new pin being refused;
--   2. a partial unique index, one pinned row per family, as the wall
--      behind the trigger: however a write is shaped, it cannot leave
--      two pinned notes in a family behind.
--
-- A binned note counts like any other. Its pin is the family's one
-- pin for as long as it holds it, so restoring it from the bin can
-- never produce a second pin either — and pinning another note while
-- it sits in the bin unpins it there, like anywhere else.
--
-- Families that already have several pinned notes keep the one the
-- wall has been showing — the most recently updated, the pick
-- pinnedWallNote() in lib/note.ts makes — and the rest are unpinned
-- in section 1, before the index is built. Ties in updated_at are
-- settled by created_at, then by id, so the survivor is the same on
-- every run.
--
-- Idempotent: safe to re-run. init.sql carries the same function,
-- trigger and index for fresh installs (without the section 1 data
-- fix, which a fresh install has nothing to fix).
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Families with several pinned notes keep the wall's current note.
-- ---------------------------------------------------------------------------
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY family_id
           ORDER BY updated_at DESC NULLS LAST,
                    created_at DESC NULLS LAST,
                    id DESC
         ) AS rn
    FROM public.notes
   WHERE pinned
)
UPDATE public.notes n
   SET pinned = false
  FROM ranked r
 WHERE r.id = n.id
   AND r.rn > 1;

-- ---------------------------------------------------------------------------
-- 2. The pin moves: becoming pinned unpins the family's other notes.
--
-- The trigger's own unpinning updates land on rows whose pin is going
-- to false, so the function does nothing for them and there is no
-- loop. Firing only when pinned is written (INSERT, or UPDATE OF
-- pinned) keeps every other note write — a word changed, strokes
-- replaced — exactly as cheap as it was.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notes_single_pin()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.pinned THEN
        UPDATE public.notes
           SET pinned = false
         WHERE family_id = NEW.family_id
           AND id <> NEW.id
           AND pinned;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS notes_single_pin ON public.notes;
CREATE TRIGGER notes_single_pin
    BEFORE INSERT OR UPDATE OF pinned ON public.notes
    FOR EACH ROW EXECUTE FUNCTION public.notes_single_pin();

-- ---------------------------------------------------------------------------
-- 3. The wall behind the trigger: at most one pinned row per family,
--    whatever wrote it. Section 1 has already left every family with
--    at most one, so the index builds on any install.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS notes_one_pinned_per_family
    ON public.notes (family_id) WHERE pinned;

NOTIFY pgrst, 'reload schema';
