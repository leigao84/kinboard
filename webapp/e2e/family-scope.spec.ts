import { test, expect } from "@playwright/test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { familyIdFrom, rowInFamily, accountInFamily } from "../src/lib/family-scope";
import { GET as goalPictures } from "../src/app/api/pocket-money/goal-image-search/route";
import { STUB_DB, STUB_FAMILY_ID, stubSessionAnswer, stubSessionCookie, withStubSession } from "./helpers/stub-session";

/**
 * RLS is off. The Security & Threat Model page says so and names the
 * consequence: "every API route filters by `family_id` ... There is no
 * database-level backstop if a route ever forgot to filter."
 *
 * A route that takes an id from the path, uses the service-role client, and
 * matches on that id alone will happily read, edit or delete another
 * family's row. These cover both halves: the helper's behaviour, and a scan
 * that no dynamic route is missing the filter.
 */

// --- a stand-in for the database client, recording what it was asked ---
function fakeClient(rows: Record<string, Array<Record<string, unknown>>>) {
  const calls: Array<{ table: string; filters: Record<string, unknown> }> = [];
  const api = {
    calls,
    from(table: string) {
      const filters: Record<string, unknown> = {};
      calls.push({ table, filters });
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        maybeSingle: async () => {
          const match = (rows[table] ?? []).find((row) =>
            Object.entries(filters).every(([k, v]) => row[k] === v),
          );
          return { data: match ?? null };
        },
      };
      return chain;
    },
  };
  return api;
}

const OURS = "family-a";
const THEIRS = "family-b";

const DATA = {
  tickers: [
    { id: "t-ours", family_id: OURS },
    { id: "t-theirs", family_id: THEIRS },
  ],
  vehicles: [
    { id: "v-ours", family_id: OURS },
    { id: "v-theirs", family_id: THEIRS },
  ],
  pocket_money_accounts: [
    { id: "acct-ours", family_id: OURS },
    { id: "acct-theirs", family_id: THEIRS },
  ],
  pocket_money_goals: [
    { id: "g-ours", account_id: "acct-ours" },
    { id: "g-theirs", account_id: "acct-theirs" },
  ],
};

test.describe("rowInFamily", () => {
  test("accepts our row and rejects another family's", async () => {
    const db = fakeClient(DATA);
    expect(await rowInFamily(db, "tickers", "t-ours", OURS)).toBe(true);
    expect(await rowInFamily(db, "tickers", "t-theirs", OURS)).toBe(false);
    expect(await rowInFamily(db, "vehicles", "v-ours", OURS)).toBe(true);
    expect(await rowInFamily(db, "vehicles", "v-theirs", OURS)).toBe(false);
  });

  test("a missing row is indistinguishable from a foreign one", async () => {
    // Both are false, so callers return the same 404 and ids can't be
    // enumerated by watching the status code.
    const db = fakeClient(DATA);
    expect(await rowInFamily(db, "tickers", "does-not-exist", OURS)).toBe(false);
    expect(await rowInFamily(db, "tickers", "t-theirs", OURS)).toBe(false);
  });

  test("it actually filters on family_id, not just on id", async () => {
    const db = fakeClient(DATA);
    await rowInFamily(db, "vehicles", "v-ours", OURS);
    const call = db.calls.find((c) => c.table === "vehicles");
    expect(call?.filters).toMatchObject({ id: "v-ours", family_id: OURS });
  });

  test("rows that reach a family through their account are checked one hop out", async () => {
    const db = fakeClient(DATA);
    expect(await rowInFamily(db, "pocket_money_goals", "g-ours", OURS)).toBe(true);
    expect(await rowInFamily(db, "pocket_money_goals", "g-theirs", OURS)).toBe(false);
  });

  test("empty ids are rejected rather than matching everything", async () => {
    const db = fakeClient(DATA);
    expect(await rowInFamily(db, "tickers", "", OURS)).toBe(false);
    expect(await rowInFamily(db, "tickers", "t-ours", "")).toBe(false);
    expect(await accountInFamily(db, "", OURS)).toBe(false);
  });
});

test.describe("familyIdFrom", () => {
  const request = (url: string, body?: unknown) =>
    ({ nextUrl: new URL(url), ...(body ? {} : {}) }) as never;

  test("reads the query string for reads and the body for writes", () => {
    expect(familyIdFrom(request("https://x/api/tickers/1?family_id=abc"))).toBe("abc");
    expect(familyIdFrom(request("https://x/api/tickers/1"), { family_id: "abc" })).toBe("abc");
  });

  test("returns null when absent or empty, so callers 400 instead of matching all", () => {
    expect(familyIdFrom(request("https://x/api/tickers/1"))).toBeNull();
    expect(familyIdFrom(request("https://x/api/tickers/1?family_id="))).toBeNull();
    expect(familyIdFrom(request("https://x/api/tickers/1"), { family_id: "" })).toBeNull();
    expect(familyIdFrom(request("https://x/api/tickers/1"), { family_id: 42 })).toBeNull();
    expect(familyIdFrom(request("https://x/api/tickers/1"), null)).toBeNull();
  });
});

const SESSION_FAMILY_RPC_ROUTES = new Set([
  "rewards/redemptions/[id]/route.ts",
  // applyCreaturePatch (lib/creatures/server.ts) filters every read and write
  // on the family it is handed.
  "creatures/[personId]/route.ts",
  // buyItem (lib/creatures/purchases.ts) hands the session's family to
  // purchase_person_point_item(), which filters on p_family_id.
  "creatures/[personId]/purchases/route.ts",
  // refundPurchase (lib/creatures/purchases.ts): the same, through
  // refund_person_point_purchase().
  "creatures/purchases/[id]/route.ts",
  // removeAdjustment (lib/creatures/adjustments.ts): the same, through
  // remove_person_point_adjustment(), which filters on p_family_id (#349).
  "points/adjustments/[id]/route.ts",
]);

test("no dynamic API route uses the admin client without a family filter", () => {
  const root = join(__dirname, "..", "src", "app", "api");
  const routes: string[] = [];

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === "route.ts" && full.includes("[")) routes.push(full);
    }
  };
  walk(root);

  // If this ever finds nothing, the walk is broken, not the codebase.
  expect(routes.length).toBeGreaterThan(5);

  const unscoped = routes.filter((file) => {
    const source = readFileSync(file, "utf8");
    if (!source.includes("createAdminClient")) return false;
    if (/family_id|familyIdFrom|rowInFamily|accountInFamily/.test(source)) return false;
    // A route that hands the session's own family to a database function
    // that filters on it (p_family_id in
    // migrations/074_pocket_money_creatures_out.sql), so no family_id
    // appears in its source. Named, so a new route cannot pass on
    // `auth.session.familyId` alone.
    const rel = file.slice(root.length + 1);
    if (SESSION_FAMILY_RPC_ROUTES.has(rel) && source.includes("familyId: auth.session.familyId")) return false;
    return true;
  });

  expect(unscoped.map((f) => f.slice(root.length + 1))).toEqual([]);
});

/** Static routes that read or write with the service role and name no family, and why that is right. */
const NO_FAMILY_ROUTES: Record<string, string> = {
  "cron/accrue-interest/route.ts": "behind the cron secret, for every family",
  "cron/close-task-days/route.ts": "behind the cron secret, for every family",
  "cron/commit-interest/route.ts": "behind the cron secret, for every family",
  "cron/extend-event-series/route.ts": "behind the cron secret, for every family",
  "cron/process-allowance/route.ts": "behind the cron secret, for every family",
  "cron/purge-domain-events/route.ts": "behind the cron secret, for every family",
  "cron/purge-recycle-bin/route.ts": "behind the cron secret, for every family",
  "health/route.ts": "whether the database answers, no family's data",
  "import/archive/route.ts": "counts the families; /api/import writes the new one",
  "session/recognize/route.ts": "finds the one device that sends its own id",
  "setup/status/route.ts": "whether there is any family yet",
};

test("no static API route uses the admin client without naming a family, unless listed", () => {
  const root = join(__dirname, "..", "src", "app", "api");
  const routes = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts") && !f.includes("["));
  expect(routes.length).toBeGreaterThan(50);
  const unscoped = routes.filter((f) => {
    // Comments out: one saying why there is no family_id is not a filter.
    const source = readFileSync(join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    return source.includes("createAdminClient()") && !/family_id|familyId/.test(source);
  });
  expect(unscoped.sort()).toEqual(Object.keys(NO_FAMILY_ROUTES).sort());
});

test.describe("the goal picture search", () => {
  withStubSession();
  const realFetch = globalThis.fetch;
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });
  test("asks for shared products and the session's family's own", async () => {
    let asked: URL | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.origin === STUB_DB && url.pathname.endsWith("/item_catalog")) {
        asked = url;
        return Response.json(Array.from({ length: 5 }, (_, i) => ({ name: `Lego ${i}`, image_url: `/p/${i}.jpg`, source: null })));
      }
      return stubSessionAnswer(input, init) ?? new Response(null, { status: 404 });
    }) as typeof fetch;
    const res = await goalPictures(
      new NextRequest("http://localhost/api/pocket-money/goal-image-search?q=lego", { headers: { cookie: stubSessionCookie } }),
    );
    expect((await res.json()).results).toHaveLength(5);
    expect(asked!.searchParams.get("or")).toBe(`(family_id.eq.${STUB_FAMILY_ID},family_id.is.null)`);
  });
});
