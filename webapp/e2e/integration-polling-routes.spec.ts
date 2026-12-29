import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { GET as summaryRoute, type FamilySummary } from "../src/app/api/integration/v1/family/summary/route";
import { GET as eventsRoute } from "../src/app/api/integration/v1/events/route";
import { PATCH as itemPatch } from "../src/app/api/integration/v1/lists/[list]/[item]/route";
import { hashIntegrationToken } from "../src/lib/integration-auth";
import { addDays } from "../src/lib/local-date";
import { familyDateKey } from "../src/lib/family-time";

/**
 * What Home Assistant asks every minute -- the summary and the events -- and
 * the edit its to-do list sends, run through the real routes. In place of
 * PostgREST stands a small HTTP server that answers from `answer`, so a query
 * can be made to fail exactly the way PostgREST fails one: with a status and
 * a body, which the client hands back as `error` rather than throwing.
 */

const FAMILY = "11111111-1111-1111-1111-111111111111";
const TASK = "dddddddd-dddd-4ddd-8ddd-000000000001";
const TOKEN = "kbi_polling_example";
const TZ = "Europe/Berlin";
const DAY = 86_400_000;

interface Asked { method: string; table: string; params: URLSearchParams; body: unknown }
type Answer = { status?: number; rows?: unknown; count?: number };

let server: Server;
let answer: (q: Asked) => Answer;
let asked: Asked[] = [];
/** The family's own words for its bins, when it has any. */
let wasteWords: unknown = null;
const saved: Record<string, string | undefined> = {};

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let text = "";
    req.on("data", (d) => { text += d; });
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const q: Asked = { method: req.method ?? "GET", table: url.pathname.slice(1), params: url.searchParams, body: text ? JSON.parse(text) : null };
      asked.push(q);
      const token = {
        id: "tok-polling", family_id: FAMILY, name: "HA", scopes: ["family:read", "events:read", "tasks:write", "shopping:write"],
        token_hash: hashIntegrationToken(TOKEN), expires_at: null, revoked_at: null,
        last_used_at: new Date().toISOString(), oauth_client_id: null, resource: null,
      };
      const a = q.table === "integration_tokens" ? { rows: [token] }
        : q.table === "settings" ? { rows: q.params.get("key") === "eq.timezone" ? [{ value: TZ }] : q.params.get("key") === "eq.waste_words" && wasteWords ? [{ value: wasteWords }] : [] }
        : answer(q);
      res.writeHead(a.status ?? 200, { "content-type": "application/json", "content-range": a.count === undefined ? "*/*" : `*/${a.count}` });
      const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
      const rows = a.rows ?? [];
      res.end(q.method === "HEAD" ? undefined : JSON.stringify(single && Array.isArray(rows) ? rows[0] ?? null : rows));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  for (const key of ["POSTGREST_URL", "TIEDENWERK_SERVICE_ROLE_KEY"]) saved[key] = process.env[key];
  process.env.POSTGREST_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.TIEDENWERK_SERVICE_ROLE_KEY = "test-key";
});

test.afterAll(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await new Promise((done) => server.close(done));
});

test.beforeEach(() => { asked = []; wasteWords = null; });

const request = (path: string, init: { method?: string; body?: string } = {}) =>
  new NextRequest(`https://kb.example.com/api/integration/v1${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}` } });

const today = () => familyDateKey(new Date(), TZ);
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();

/** A task row as the database returns it. */
const task = (over: Record<string, unknown> = {}) => ({
  id: TASK, title: "Bins", completed: false, due_date: null, recurrence: "weekly",
  last_completed: null, last_completed_day: null, created_at: at(40),
  rotation_person_ids: null, track_completion: false, schedule_start_day: null,
  schedule_anchor_day: null, carry_day: null, rotation_offset: 0, person_id: null,
  ...over,
});
const meal = (meal_type: string, note: string | null, title: string | null = null) =>
  ({ meal_type, note, recipe_id: title ? `recipe-${title}` : null, recipes: title ? { title } : null });

const start = new Date(Date.now() + 2 * DAY);
/** A family with something in every part of the summary. */
function household(q: Asked): Answer {
  const waste = q.params.has("is_waste_collection");
  switch (q.table) {
    case "calendars": return { rows: [{ id: waste ? "cal-waste" : "cal-1" }] };
    case "shopping_items": return { count: 3 };
    case "todos": return { rows: [task({ recurrence: "once", due_date: addDays(today(), -2) })] };
    case "meal_plan_entries": return { rows: [meal("dinner", "Soup")] };
    case "birthdays": return { rows: [{ name: "Nora", date: "1990-05-05", year_known: true }] };
    case "people": return { rows: [{ id: "p-1", name: "Enno", is_child: true }] };
    case "pocket_money_accounts": return { rows: [{ person_id: "p-1", balance_cents: 500, currency: "EUR" }] };
    case "pocket_money_goals": return { rows: [{ name: "Lego", target_amount_cents: 1000, status: "active", account_id: "a", pocket_money_accounts: { person_id: "p-1" } }] };
    case "attention_items": return { rows: [{ item_key: "k", rule_id: "overdue-tasks", title: "Late", message_key: null, params: null, priority: 1 }] };
    case "events": {
      return { rows: [{
        id: "e-1", title: q.params.get("calendar_id")?.includes("waste") ? "Restmüll" : "Physio", person_id: "p-1", location: null,
        start_at: start.toISOString(), end_at: new Date(start.getTime() + 3_600_000).toISOString(), all_day: false, starts_on: null, ends_on: null,
      }] };
    }
    default: return { rows: [] };
  }
}

async function summary(): Promise<{ status: number; summary: FamilySummary }> {
  const res = await summaryRoute(request("/family/summary"));
  return { status: res.status, summary: (await res.json()).summary };
}
const failed: Answer = { status: 500, rows: { message: "canceling statement due to statement timeout", code: "57014" } };
/** A query without the instants in it, which differ from call to call. */
const shape = (q: Asked) => `${q.table}?${[...q.params].map(([k, v]) => `${k}=${v.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "T")}`).join("&")}`;

test.describe("GET /family/summary", () => {
  test("a query that fails is a 500, never a summary with zeros in it", async () => {
    answer = household;
    const whole = await summary();
    expect(whole.status).toBe(200);
    expect(whole.summary).toMatchObject({
      shopping_items: 3, tasks_overdue: 1, attention_required: true,
      waste_collection: { state: "Restmüll" }, next_family_event: { title: "Physio", person: "Enno" },
      saving_goals: [{ name: "Lego" }], birthdays_upcoming: { name: "Nora" },
    });
    // The token (503) and the settings (a fallback of their own) aside.
    const queries = [...new Set(asked.filter((q) => !["integration_tokens", "settings"].includes(q.table)).map(shape))];

    const refused: string[] = [];
    for (const broken of queries) {
      answer = (q) => (shape(q) === broken ? failed : household(q));
      const got = await summary();
      if (got.status === 500) { refused.push(broken); continue; }
      // Only school_tomorrow may fail on its own, and it says so.
      expect(got.summary.school_tomorrow.school_day, broken).toBeNull();
      const { school_tomorrow: _a, ...rest } = got.summary;
      const { school_tomorrow: _b, ...expected } = whole.summary;
      expect(rest, broken).toEqual(expected);
    }
    const tables = refused.map((r) => r.split("?")[0]);
    expect(tables.sort()).toEqual([
      "attention_items", "birthdays", "calendars", "calendars", "events", "events", "meal_plan_entries",
      "meal_plan_entries", "people", "pocket_money_accounts", "pocket_money_goals", "shopping_items", "todos",
    ]);
  });

  test("the bins go by the family's own words too", async () => {
    const entry = { title: "LVP Tour 4", start_at: start.toISOString(), end_at: start.toISOString(), all_day: false, starts_on: null, ends_on: null };
    answer = (q) => (q.table === "events" && q.params.get("calendar_id")?.includes("waste") ? { rows: [entry] } : household(q));
    expect((await summary()).summary.waste_collection).toMatchObject({ state: "LVP Tour 4", type: null, types: [] });
    wasteWords = { recyclable: ["LVP"] };
    expect((await summary()).summary.waste_collection).toMatchObject({ state: "LVP Tour 4", type: "recyclable", types: ["recyclable"] });
  });

  test("a shopping count that comes back without a number is a 500 too", async () => {
    // postgrest-js turns an empty 404 -- which a HEAD request always gets --
    // into a success without a count.
    answer = (q) => (q.table === "shopping_items" ? { status: 404 } : household(q));
    expect((await summary()).status).toBe(500);
  });

  test("a repeating task that is done is neither due nor overdue", async () => {
    const rows = [
      // Weekly, done yesterday, first due weeks ago: done.
      task({ last_completed: at(1), last_completed_day: addDays(today(), -1), due_date: addDays(today(), -50) }),
      // Weekly, done ten days ago: due again three days ago.
      task({ last_completed: at(10), last_completed_day: addDays(today(), -10), due_date: addDays(today(), -50) }),
      // Weekly, done exactly a week ago: due today, not overdue.
      task({ last_completed: at(7), last_completed_day: addDays(today(), -7), due_date: addDays(today(), -50) }),
      // One-offs: late, due today, without a date.
      task({ recurrence: "once", due_date: addDays(today(), -1) }),
      task({ recurrence: "once", due_date: today() }),
      task({ recurrence: null }),
    ];
    answer = (q) => (q.table === "todos" ? { rows } : household(q));
    const { summary: s } = await summary();
    expect(s.tasks_due).toEqual({ state: 5, open: 5, overdue: 2 });
    expect(s.tasks_overdue).toBe(2);
  });

  test("the meal is dinner, whatever order the rows come in; the others are listed", async () => {
    answer = (q) => {
      if (q.table !== "meal_plan_entries") return household(q);
      return q.params.get("date") === `eq.${today()}`
        ? { rows: [meal("breakfast", "Porridge"), meal("snack", "Apple"), meal("dinner", null, "Lasagne"), meal("lunch", "Soup")] }
        : { rows: [meal("snack", "Cake"), meal("breakfast", "Toast"), meal("lunch", "Pasta")] };
    };
    const { summary: s } = await summary();
    expect(s.meal_today).toEqual({
      state: "Lasagne", meal: "Lasagne", recipe_id: "recipe-Lasagne", meal_type: "dinner",
      meals: [
        { meal_type: "breakfast", meal: "Porridge", recipe_id: null },
        { meal_type: "lunch", meal: "Soup", recipe_id: null },
        { meal_type: "dinner", meal: "Lasagne", recipe_id: "recipe-Lasagne" },
        { meal_type: "snack", meal: "Apple", recipe_id: null },
      ],
    });
    expect(s.meal_tomorrow).toMatchObject({ state: "Pasta", meal_type: "lunch" });

    answer = (q) => (q.table === "meal_plan_entries" ? { rows: [] } : household(q));
    expect((await summary()).summary.meal_today).toEqual({ state: null, meal: null, recipe_id: null, meal_type: null, meals: [] });
  });
});

test.describe("PATCH /lists/tasks/{id}, sent the way Home Assistant sends an edit", () => {
  /** Sends `body` for `row`; returns the status and what was written, if anything. */
  async function patch(row: Record<string, unknown>, body: Record<string, unknown>, onWrite: Answer = { rows: [{ id: TASK }] }) {
    answer = (q) => (q.method === "PATCH" ? onWrite : { rows: [row] });
    const res = await itemPatch(request(`/lists/tasks/${TASK}`, { method: "PATCH", body: JSON.stringify(body) }), {
      params: Promise.resolve({ list: "tasks", item: TASK }),
    });
    return { status: res.status, body: await res.json(), written: asked.filter((q) => q.method === "PATCH").at(-1)?.body };
  }
  const done = () => task({ last_completed: at(1), last_completed_day: addDays(today(), -1) });

  test("an open chore can be renamed and re-dated", async () => {
    expect(await patch(task(), { summary: "Bins out", status: "needs_action", due: "2027-01-05" }))
      .toMatchObject({ status: 200, written: { title: "Bins out", due_date: "2027-01-05" } });
  });

  test("editing a done chore leaves its tick on the day it was done", async () => {
    const { status, written } = await patch(done(), { summary: "Bins out", status: "completed", due: "2027-01-05" });
    expect(status).toBe(200);
    expect(written).toEqual({ title: "Bins out", due_date: "2027-01-05" });
  });

  test("a changed status is still a tick, and a plain chore still cannot be reopened", async () => {
    const ticked = await patch(task(), { summary: "Bins", status: "completed", due: null });
    expect(ticked.written).toMatchObject({ title: "Bins", completed: false, last_completed_day: today() });
    expect(await patch(done(), { summary: "Bins", status: "needs_action", due: null }))
      .toMatchObject({ status: 409, body: { code: "conflict" } });
  });

  test("`completed` on its own ticks a chore before it is due, as before", async () => {
    expect((await patch(done(), { status: "completed" })).written).toMatchObject({ last_completed_day: today() });
  });

  test("a one-off made repeating while its status is sent along is not taken for a reopened chore", async () => {
    expect(await patch(task({ recurrence: "once" }), { status: "needs_action", recurrence: "weekly" }))
      .toMatchObject({ status: 200, written: { recurrence: "weekly" } });
  });

  test("the status sent along is compared with the task as it was, not under its new repetition", async () => {
    // Done yesterday: done as a weekly chore, due again as a daily one.
    expect(await patch(done(), { summary: "Bins", status: "completed", due: null, recurrence: "daily" }))
      .toMatchObject({ status: 200, written: { title: "Bins", due_date: null, recurrence: "daily" } });
    expect(asked.filter((q) => q.method === "PATCH").at(-1)?.body).not.toHaveProperty("last_completed");
    expect((await patch(done(), { status: "needs_action", recurrence: "daily" })).status).toBe(409);
  });

  test("a tick with a new date in one request is refused with a reason, not a 500", async () => {
    const refusal = { status: 400, rows: { code: "P0001", message: "a tick cannot change how the task repeats in the same write", hint: "tick_with_edit", details: null } };
    expect(await patch(task(), { status: "completed", due: "2027-01-05" }, refusal))
      .toMatchObject({ status: 409, body: { code: "conflict" } });
  });
});

test.describe("GET /events", () => {
  const event = (id: number, secondsAgo: number) => ({
    id, event_type: "kinboard_task_completed", payload_version: 1, payload: {}, actor_id: null, source: "app",
    occurred_at: new Date(Date.now() - secondsAgo * 1000).toISOString(),
  });
  type EventsPage = { events: { id: number }[]; cursor: number; reset: boolean; has_more: boolean };

  async function poll(log: ReturnType<typeof event>[], query = "", newest?: Answer): Promise<EventsPage> {
    answer = (q) => {
      if (q.params.get("order") === "id.desc") return newest ?? { rows: [...log].sort((a, b) => b.id - a.id).slice(0, Number(q.params.get("limit"))) };
      const after = Number(q.params.get("id")?.replace("gt.", "") ?? 0);
      return { rows: log.filter((e) => e.id > after).slice(0, Number(q.params.get("limit"))) };
    };
    return (await (await eventsRoute(request(`/events${query}`))).json()) as EventsPage;
  }
  const ids = (page: EventsPage) => page.events.map((e) => e.id);

  test("an event committed late is still delivered", async () => {
    // 101 is readable, 100 is still being committed.
    const first = await poll([event(99, 60), event(101, 1)], "?after=98");
    expect(ids(first)).toEqual([99]);
    expect(first).toMatchObject({ cursor: 99, reset: false, has_more: false });
    const second = await poll([event(99, 70), event(100, 11), event(101, 11)], `?after=${first.cursor}`);
    expect(ids(second)).toEqual([100, 101]);
  });

  test("events only seconds old are neither skipped nor taken for a reset", async () => {
    expect(await poll([event(101, 1)], "?after=99")).toMatchObject({ events: [], cursor: 99, reset: false, has_more: false });
    // Without a cursor, the next request must still find them.
    expect(await poll([event(101, 1)])).toMatchObject({ events: [], cursor: 0, reset: false });
  });

  test("a full page that was cut short does not ask to be fetched again at once", async () => {
    expect(await poll([event(1, 60), event(2, 1)], "?after=0&limit=2")).toMatchObject({ cursor: 1, has_more: false });
    expect(await poll([event(1, 60), event(2, 60)], "?after=0&limit=2")).toMatchObject({ cursor: 2, has_more: true });
  });

  test("an event dated in the future by a wrong clock does not hold up the rest", async () => {
    expect(ids(await poll([event(1, -7200), event(2, 60)], "?after=0"))).toEqual([1, 2]);
  });

  test("a cursor ahead of the log is moved back, and says so", async () => {
    const page = await poll([event(300, 600)], "?after=500");
    expect(page).toMatchObject({ events: [], cursor: 300, reset: true, has_more: false });
    // From there the next event arrives.
    expect(ids(await poll([event(300, 600), event(301, 10)], `?after=${page.cursor}`))).toEqual([301]);
    // Not past an event that is still held back: it would never be delivered.
    const held = await poll([event(300, 600), event(301, 1)], "?after=500");
    expect(held).toMatchObject({ events: [], cursor: 300, reset: true });
    expect(ids(await poll([event(300, 610), event(301, 11)], `?after=${held.cursor}`))).toEqual([301]);
    expect(await poll([event(301, 1), event(302, 1)], "?after=500")).toMatchObject({ cursor: 300, reset: true });
    // An empty log: nothing to replay, start over.
    expect(await poll([], "?after=500")).toMatchObject({ cursor: 0, reset: true });
  });

  test("an up-to-date cursor stays, and so does one that could not be checked", async () => {
    expect(await poll([event(300, 600)], "?after=300")).toMatchObject({ cursor: 300, reset: false });
    expect(await poll([event(300, 600)], "?after=500", failed)).toMatchObject({ cursor: 500, reset: false });
  });
});
