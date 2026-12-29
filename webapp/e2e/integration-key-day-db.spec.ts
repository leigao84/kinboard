import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { acquireWholeDatabase, dbContainer, releaseWholeDatabase } from "./whole-database";

/**
 * An Idempotency-Key whose request broke off is refused for a day
 * (lib/integration-idempotency.ts answers 409 while its row is there), so the
 * nightly clean-up may not take the row sooner. One transaction, rolled back.
 * Needs a running stack: FAMILY_CODE says there is one (e2e.yml sets it).
 */

test.skip(!process.env.FAMILY_CODE, "needs FAMILY_CODE: a running stack");
test.beforeEach(acquireWholeDatabase);
test.afterEach(releaseWholeDatabase);

test("the nightly clean-up keeps a broken-off request's key for a day", () => {
  const family = "c1a0de00-0906-4000-8000-000000000001";
  const out = execFileSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres", "-tA", "-q", "-v", "ON_ERROR_STOP=1"],
    {
      input: `BEGIN;
        INSERT INTO families (id, name, join_code) VALUES ('${family}', 'claude-key-day', 'CLAUDEKD1');
        INSERT INTO integration_idempotency (family_id, idempotency_key, service, request_hash, status, response, created_at)
        SELECT '${family}', 'claude-' || h, 'x', 'x', 0, '{}', now() - make_interval(hours => h) FROM unnest(ARRAY[1, 23, 25]) h;
        DO $$ BEGIN PERFORM purge_integration_idempotency(24); END $$;
        SELECT 'out:' || idempotency_key FROM integration_idempotency WHERE family_id = '${family}' ORDER BY created_at DESC;
        ROLLBACK;`,
      encoding: "utf8",
    },
  );
  expect(out.split("\n").filter((l) => l.startsWith("out:"))).toEqual(["out:claude-1", "out:claude-23"]);
});
