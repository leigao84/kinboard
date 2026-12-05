import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DB_CONTAINER, SKIP_WITHOUT_DATABASE, dbContainer } from "./whole-database";

/**
 * Migration 112 against the running database: a family pins one note,
 * not several. The pin means "the note on the wall" — Home and the
 * screensaver have room for one — so pinning a note unpins the one
 * before it, and the rule lives in the table (a trigger that moves
 * the pin, a partial unique index behind it), because a pin is
 * written through PostgREST from the screens and with the service
 * role from the Integration API, and no one of those writers owns it.
 *
 * Each test runs inside BEGIN ... ROLLBACK and leaves nothing behind.
 * The first takes the notes table back to how it was before 112
 * inside that transaction (trigger and index dropped), seeds families
 * with several pinned notes, then applies the file TWICE and checks
 * each family keeps the pin the wall was already showing. The second
 * exercises the pin moving through every write shape the app uses.
 * The third drops the trigger and proves the index alone refuses a
 * second pin.
 */

test.skip(SKIP_WITHOUT_DATABASE, "no database container reachable, and no FAMILY_CODE promising a stack");

const MIGRATION = readFileSync(join(__dirname, "..", "docker", "migrations", "112_notes_single_pin.sql"), "utf8");

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    { input: `BEGIN;\n${sql}\nROLLBACK;\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

const FAMILY = "0f0f0f0f-0000-4000-8000-0000000112b1";
const FAMILY2 = "0f0f0f0f-0000-4000-8000-0000000112b2";
const FAMILY3 = "0f0f0f0f-0000-4000-8000-0000000112b3";
const family = (id: string, name: string) =>
  `INSERT INTO families (id, name, join_code) VALUES ('${id}', '${name}', 'CLSP' || upper(substr(md5(random()::text), 1, 6)));`;
const STROKES = `[{"color": "#1F2937", "size": 14, "points": [{"x": 10, "y": 20}, {"x": 30, "y": 40}]}]`;
const pinnedSet = (label: string, fam: string) =>
  `SELECT '${label}:' || coalesce(string_agg(content, ',' ORDER BY content), '(none)') FROM notes WHERE family_id = '${fam}' AND pinned;`;

test("applied twice on families with several pinned notes: each keeps the pin the wall was showing", () => {
  expect(DB_CONTAINER).not.toBeNull();
  const out = psql(`
    DROP TRIGGER IF EXISTS notes_single_pin ON public.notes;
    DROP INDEX IF EXISTS public.notes_one_pinned_per_family;
    ${family(FAMILY, "claude-single-pin-a")}
    ${family(FAMILY2, "claude-single-pin-b")}
    ${family(FAMILY3, "claude-single-pin-c")}
    -- Family A: three pinned typed notes and a pinned drawn one; the
    -- drawn note was updated most recently, so it is the wall's note.
    INSERT INTO notes (family_id, content, pinned, created_at, updated_at) VALUES
      ('${FAMILY}', 'Alpha', true, '2026-11-01T09:00:00Z', '2026-11-01T09:00:00Z'),
      ('${FAMILY}', 'Bravo', true, '2026-11-01T09:00:00Z', '2026-11-03T09:00:00Z'),
      ('${FAMILY}', 'Charlie', true, '2026-11-01T09:00:00Z', '2026-11-02T09:00:00Z'),
      ('${FAMILY}', 'Unpinned', false, '2026-11-05T09:00:00Z', '2026-11-05T09:00:00Z');
    INSERT INTO notes (family_id, content, kind, strokes, pinned, created_at, updated_at) VALUES
      ('${FAMILY}', 'Delta-ink', 'drawn', '${STROKES}'::jsonb, true, '2026-11-01T09:00:00Z', '2026-11-04T09:00:00Z');
    -- Family B: one pinned note — nothing to resolve.
    INSERT INTO notes (family_id, content, pinned) VALUES ('${FAMILY2}', 'Only pin', true);
    -- Family C: a tie in updated_at; the later created_at wins.
    INSERT INTO notes (family_id, content, pinned, created_at, updated_at) VALUES
      ('${FAMILY3}', 'Earlier', true, '2026-11-01T09:00:00Z', '2026-11-05T09:00:00Z'),
      ('${FAMILY3}', 'Later', true, '2026-11-02T09:00:00Z', '2026-11-05T09:00:00Z');
    ${MIGRATION}
    ${MIGRATION}
    ${pinnedSet("a", FAMILY)}
    ${pinnedSet("b", FAMILY2)}
    ${pinnedSet("c", FAMILY3)}
    SELECT 'counts:' || (SELECT count(*) FROM notes WHERE family_id = '${FAMILY}' AND pinned)
      || '/' || (SELECT count(*) FROM notes WHERE family_id = '${FAMILY2}' AND pinned)
      || '/' || (SELECT count(*) FROM notes WHERE family_id = '${FAMILY3}' AND pinned);
    SELECT 'objects:' || (SELECT count(*) FROM pg_trigger WHERE tgname = 'notes_single_pin' AND NOT tgisinternal)
      || '/' || (SELECT count(*) FROM pg_indexes WHERE indexname = 'notes_one_pinned_per_family');`);
  // The most recently updated pinned note keeps the pin; the rest are
  // unpinned, and a second application changes nothing further.
  expect(out).toContain("a:Delta-ink");
  expect(out).toContain("b:Only pin");
  expect(out).toContain("c:Later");
  expect(out).toContain("counts:1/1/1");
  expect(out).toContain("objects:1/1");
});

test("the pin moves through every write shape, and a binned note holds no second pin", () => {
  expect(DB_CONTAINER).not.toBeNull();
  const out = psql(`
    ${MIGRATION}
    ${family(FAMILY, "claude-single-pin-move")}
    ${family(FAMILY2, "claude-single-pin-other")}
    -- The list's pin toggle: an UPDATE that sets pinned on one row.
    INSERT INTO notes (family_id, content) VALUES ('${FAMILY}', 'Typed A');
    UPDATE notes SET pinned = true WHERE family_id = '${FAMILY}' AND content = 'Typed A';
    ${pinnedSet("after-a", FAMILY)}
    INSERT INTO notes (family_id, content) VALUES ('${FAMILY}', 'Typed B');
    UPDATE notes SET pinned = true WHERE family_id = '${FAMILY}' AND content = 'Typed B';
    ${pinnedSet("after-b", FAMILY)}
    -- The drawing sheet's pin: same UPDATE, on a drawn record.
    INSERT INTO notes (family_id, content, kind, strokes) VALUES ('${FAMILY}', 'Ink C', 'drawn', '${STROKES}'::jsonb);
    UPDATE notes SET pinned = true WHERE family_id = '${FAMILY}' AND content = 'Ink C';
    ${pinnedSet("after-c", FAMILY)}
    -- A note created already pinned, the conversion shape (108's
    -- settings note arrives this way): an INSERT with pinned true.
    INSERT INTO notes (family_id, content, kind, strokes, pinned) VALUES ('${FAMILY}', 'Ink D', 'drawn', '${STROKES}'::jsonb, true);
    ${pinnedSet("after-d", FAMILY)}
    -- Another family's pin is its own business.
    INSERT INTO notes (family_id, content, pinned) VALUES ('${FAMILY2}', 'Other family', true);
    ${pinnedSet("other", FAMILY2)}
    ${pinnedSet("still-d", FAMILY)}
    -- A write that does not touch the pin leaves it where it was.
    UPDATE notes SET content = 'Other family, edited' WHERE family_id = '${FAMILY2}';
    SELECT 'other-kept:' || pinned::text FROM notes WHERE family_id = '${FAMILY2}';
    -- Binning the pinned note does not free a second pin into being:
    -- pinning A unpins D even in the bin, so D restores unpinned.
    UPDATE notes SET deleted_at = now() WHERE family_id = '${FAMILY}' AND content = 'Ink D';
    UPDATE notes SET pinned = true WHERE family_id = '${FAMILY}' AND content = 'Typed A';
    UPDATE notes SET deleted_at = NULL WHERE family_id = '${FAMILY}' AND content = 'Ink D';
    SELECT 'd-restored:' || pinned::text FROM notes WHERE family_id = '${FAMILY}' AND content = 'Ink D';
    ${pinnedSet("after-restore", FAMILY)}
    -- Unpinning leaves none, which is a state the wall reads as none.
    UPDATE notes SET pinned = false WHERE family_id = '${FAMILY}' AND content = 'Typed A';
    ${pinnedSet("after-unpin", FAMILY)}`);
  expect(out).toContain("after-a:Typed A");
  expect(out).toContain("after-b:Typed B");
  expect(out).toContain("after-c:Ink C");
  expect(out).toContain("after-d:Ink D");
  expect(out).toContain("other:Other family");
  expect(out).toContain("still-d:Ink D");
  expect(out).toContain("other-kept:true");
  expect(out).toContain("d-restored:false");
  expect(out).toContain("after-restore:Typed A");
  expect(out).toContain("after-unpin:(none)");
});

test("with the trigger dropped, the index alone refuses a second pin", () => {
  expect(DB_CONTAINER).not.toBeNull();
  const out = psql(`
    ${MIGRATION}
    DROP TRIGGER IF EXISTS notes_single_pin ON public.notes;
    ${family(FAMILY, "claude-single-pin-index")}
    INSERT INTO notes (family_id, content, pinned) VALUES ('${FAMILY}', 'First', true);
    INSERT INTO notes (family_id, content) VALUES ('${FAMILY}', 'Second');
    CREATE TEMP TABLE verdicts (probe text, outcome text) ON COMMIT DROP;
    DO $$
    DECLARE refused text := 'accepted';
    BEGIN
      BEGIN
        UPDATE notes SET pinned = true WHERE family_id = '${FAMILY}' AND content = 'Second';
      EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS refused = CONSTRAINT_NAME;
      END;
      INSERT INTO verdicts VALUES ('update', refused);
    END $$;
    DO $$
    DECLARE refused text := 'accepted';
    BEGIN
      BEGIN
        INSERT INTO notes (family_id, content, pinned) VALUES ('${FAMILY}', 'Third', true);
      EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS refused = CONSTRAINT_NAME;
      END;
      INSERT INTO verdicts VALUES ('insert', refused);
    END $$;
    SELECT 'verdict:' || probe || '=' || outcome FROM verdicts ORDER BY probe;
    ${pinnedSet("final", FAMILY)}`);
  expect(out).toContain("verdict:insert=notes_one_pinned_per_family");
  expect(out).toContain("verdict:update=notes_one_pinned_per_family");
  expect(out).toContain("final:First");
});
