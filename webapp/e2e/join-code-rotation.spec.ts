import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { POST as rotate } from "../src/app/api/family/join-code/route";
import { useFamilyStore } from "../src/stores/family-store";
import { appProbe } from "./helpers/hook-probe";
import { expectBehindThePin, FAMILY, OTHER_FAMILY, routeRequest, SESSION, withTableDb } from "./helpers/table-db";

/**
 * Rotating the join code said "all connected devices will need to rejoin",
 * and none did: the rotation was a browser-side UPDATE of the code, a
 * session lives for a year, and nothing tied it to the code it joined with.
 * After a lost phone the new code changed who could join next, not who was
 * already in. revokeFamilySessions existed for exactly this and had no caller.
 *
 * Where the code is drawn from is join-code-random.spec.ts.
 */

test.describe("rotating the join code", () => {
  const db = withTableDb();
  const PATH = "/api/family/join-code";
  const code = (family: string) => db.rows("families").find((f) => f.id === family)!.join_code;
  const signedIn = () => db.rows("device_sessions").filter((s) => !s.revoked_at).map((s) => s.id);
  test.beforeEach(() => {
    const session = { ...db.session(), token_hash: "x" };
    db.rows("device_sessions").push({ ...session, id: "lost-phone" }, { ...session, id: "neighbour", family_id: OTHER_FAMILY });
  });

  test("takes the settings PIN, gives the session's family a new code and signs every other device out", async () => {
    // The family is the session's, never one named in the request.
    const res = await expectBehindThePin(db, rotate, "POST", PATH, { family_id: OTHER_FAMILY });
    expect(res.status).toBe(200);
    expect(code(FAMILY)).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(code(FAMILY)).not.toBe("ABC123");
    expect(code(OTHER_FAMILY)).toBe("XYZ789");
    expect(signedIn()).toEqual([SESSION, "neighbour"]);
  });

  test("a device that could not be signed out is not reported as success", async () => {
    db.refuse = (method, table) => (method === "PATCH" && table === "device_sessions" ? { status: 500, code: "XX000" } : null);
    const quiet = console.error;
    console.error = () => undefined;
    try {
      const res = await rotate(routeRequest("POST", PATH, {}));
      expect(res.status).toBe(500);
      // The new code is there all the same, and the answer carries it.
      expect((await res.json()).family.join_code).toBe(code(FAMILY));
    } finally {
      console.error = quiet;
    }
  });

  test("the settings page goes through the route and shows the code it answers", async () => {
    db.elsewhere = () => Response.json({ family: { ...db.rows("families")[0], join_code: "NEW234" } });
    const app = await appProbe(db);
    try {
      const { useRegenerateJoinCode } = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
      const hook = await app.hook(useRegenerateJoinCode);
      await app.act(() => hook().mutateAsync({ ttlHours: 24 }));
      expect(db.outside.map((r) => [r.method, r.url, r.body])).toEqual([["POST", PATH, '{"ttl_hours":24}']]);
      expect(db.writes).toEqual([]);
      expect(useFamilyStore.getState().family?.join_code).toBe("NEW234");
    } finally {
      await app.close();
    }
  });

  test("the confirmation says what happens, in every language", () => {
    for (const locale of ["en", "de", "fr"]) {
      const messages = JSON.parse(readFileSync(join(__dirname, "..", "messages", `${locale}.json`), "utf8"));
      expect(messages.settings.regenerateConfirm, locale).toBeTruthy();
      expect(messages.settings.regenerateFailed, locale).toBeTruthy();
    }
  });
});
