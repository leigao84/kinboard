import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { GET as infoRoute } from "../src/app/api/integration/v1/info/route";
import { GET as eventsRoute } from "../src/app/api/integration/v1/events/route";
import { GET as summaryRoute } from "../src/app/api/integration/v1/family/summary/route";
import { GET as listRoute } from "../src/app/api/integration/v1/lists/[list]/route";
import { GET as rewardsRoute } from "../src/app/api/integration/v1/rewards/route";
import { GET as calendarRoute } from "../src/app/api/integration/v1/calendar/events/route";
import { hashIntegrationToken } from "../src/lib/integration-auth";
import { addDays } from "../src/lib/local-date";
import { familyDateKey } from "../src/lib/family-time";
import { responseProblems } from "./helpers/openapi-schema";

/**
 * What the handlers really answer, checked against the schemas in
 * openapi/integration-v1.yaml.
 *
 * openapi-contract.spec.ts compares names: paths, scopes, enums. It could not
 * see an answer whose fields differ from the file, and the Home Assistant
 * integration read `event_id` from events for two releases while the server
 * sent `id`. Here the real routes run against a small stand-in for PostgREST,
 * with a row in every part of the answer, for the calls the integration lives
 * on.
 */

const FAMILY = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `dddddddd-dddd-4ddd-8ddd-${String(n).padStart(12, "0")}`;
const TOKEN = "kbi_openapi_example";
const TZ = "Europe/Berlin";
const DAY = 86_400_000;

interface Asked { method: string; table: string; params: URLSearchParams }
interface Answer { status?: number; rows?: unknown; count?: number }

let server: Server;
let broken: string | null = null;
const saved: Record<string, string | undefined> = {};
const today = familyDateKey(new Date(), TZ);
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

const child = { id: id(1), name: "Enno", is_child: true, color: "#336699", avatar_url: null, creature_species: "dragon", deleted_at: null };
const task = (over: Record<string, unknown>) => ({
  id: id(2), title: "Bins", completed: false, due_date: null, recurrence: "once", last_completed: null, last_completed_day: null,
  created_at: at(-40 * DAY), rotation_person_ids: null, track_completion: false, schedule_start_day: null,
  schedule_anchor_day: null, carry_day: null, rotation_offset: 0, person_id: null, ...over,
});
const meal = (meal_type: string, note: string | null, title: string | null = null) =>
  ({ meal_type, note, recipe_id: title ? id(3) : null, recipes: title ? { title } : null });

/** A family with something in every part of every answer. */
function household(q: Asked): Answer {
  switch (q.table) {
    case "families": return { rows: [{ id: FAMILY, name: "Beispiel" }] };
    case "calendars": return { rows: [{ id: id(q.params.has("is_waste_collection") ? 11 : 10) }] };
    case "shopping_items": return {
      count: 1, rows: [{ id: id(4), name: "Milch", checked: false, quantity: 2, unit: "l" }],
    };
    case "todos": return { rows: [
      task({ due_date: addDays(today, -2) }),
      task({
        id: id(5), title: "Wash up", recurrence: "daily", due_date: today, rotation_person_ids: [child.id], track_completion: true,
        schedule_start_day: today, schedule_anchor_day: today, person_id: child.id,
      }),
    ] };
    case "meal_plan_entries": return { rows: [meal("dinner", null, "Pasta"), meal("lunch", "Soup")] };
    case "birthdays": return { rows: [{ id: id(6), name: "Nora", date: "1990-05-05", year_known: true }] };
    case "people": return { rows: [child] };
    case "pocket_money_accounts": return { rows: [{ id: id(7), person_id: child.id, balance_cents: 550, currency: "EUR" }] };
    case "pocket_money_goals": return { rows: [{
      id: id(8), name: "Lego", target_amount_cents: 1000, status: "active", account_id: id(7), pocket_money_accounts: { person_id: child.id },
    }] };
    case "attention_items": return { rows: [{ item_key: "k", rule_id: "overdue-tasks", title: "Late", message_key: null, params: null, priority: 1 }] };
    case "creatures": return { rows: [{ person_id: child.id, species: "dragon", grows_with: "points", best_tier: 1 }] };
    case "rpc/point_person_totals": return { rows: { balance: 30, earned: 50, owed: 0, pending: 20, purchased: 0 } };
    case "point_rewards": return { rows: [{ id: id(12), title: "Cinema", icon: "🎬", cost_points: 20 }] };
    case "point_redemptions": return { rows: [{
      id: id(13), person_id: child.id, reward_id: id(12), title: "Cinema", icon: "🎬", cost_points: 20, status: "pending", created_at: at(-DAY),
    }] };
    case "domain_events": return { rows: [{
      id: 41, event_type: "kinboard_task_completed", payload_version: 1, payload: { title: "Bins" }, actor_id: null, source: "app", occurred_at: at(-DAY),
    }] };
    case "events": return { rows: [{
      id: id(9), calendar_id: id(10), title: q.params.get("calendar_id")?.includes(id(11)) ? "Restmüll" : "Physio", description: null,
      person_id: child.id, location: null, start_at: at(60_000), end_at: at(3_600_000), all_day: false, starts_on: null, ends_on: null,
    }] };
    default: return { rows: [] };
  }
}

/** Only the columns asked for, as PostgREST does; a select with embedded tables is left as it is. */
function selected(q: Asked, rows: unknown): unknown {
  const select = q.params.get("select");
  if (!select || /[(*]/.test(select) || !Array.isArray(rows)) return rows;
  const columns = select.split(",").map((c) => c.trim());
  return rows.map((row: Record<string, unknown>) => Object.fromEntries(columns.map((c) => [c, row[c]])));
}

test.beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const q: Asked = { method: req.method ?? "GET", table: url.pathname.slice(1), params: url.searchParams };
      const token = {
        id: "tok-openapi", family_id: FAMILY, name: "HA", scopes: ["family:read", "events:read"],
        token_hash: hashIntegrationToken(TOKEN), expires_at: null, revoked_at: null,
        last_used_at: new Date().toISOString(), oauth_client_id: null, resource: null,
      };
      const a: Answer = q.table === "integration_tokens" ? { rows: [token] }
        : q.table === broken ? { status: 500, rows: { message: "canceling statement due to statement timeout", code: "57014" } }
        : q.table === "settings" ? { rows: q.params.get("key") === "eq.timezone" ? [{ value: TZ }] : [] }
        : household(q);
      res.writeHead(a.status ?? 200, { "content-type": "application/json", "content-range": a.count === undefined ? "*/*" : `*/${a.count}` });
      const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
      const rows = q.table === "integration_tokens" || a.status ? a.rows : selected(q, a.rows ?? []);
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

test.beforeEach(() => { broken = null; });

const request = (path: string) =>
  new NextRequest(`https://kb.example.com/api/integration/v1${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
const list = (name: string) => listRoute(request(`/lists/${name}`), { params: Promise.resolve({ list: name }) });
const window = `start=${encodeURIComponent(at(-DAY))}&end=${encodeURIComponent(at(DAY))}`;

/** Each call: the path in the file, how to make it, and a look that the answer is not simply empty. */
const CALLS: { path: string; call: () => Promise<Response>; filled: (body: any) => unknown; reads: string }[] = [
  { path: "/info", call: () => infoRoute(request("/info")), filled: (b) => b.cursor, reads: "families" },
  { path: "/events", call: () => eventsRoute(request("/events?after=0&names=tiedenwerk")), filled: (b) => b.events[0].id, reads: "domain_events" },
  { path: "/family/summary", call: () => summaryRoute(request("/family/summary")), filled: (b) => b.summary.next_family_event.id, reads: "todos" },
  { path: "/lists/{list}", call: () => list("tasks"), filled: (b) => b.items[1].today_person_id, reads: "todos" },
  { path: "/lists/{list}", call: () => list("shopping"), filled: (b) => b.items[0].amount, reads: "shopping_items" },
  { path: "/rewards", call: () => rewardsRoute(request("/rewards")), filled: (b) => b.children[0].points && b.rewards[0].id && b.pending[0].id, reads: "point_rewards" },
  { path: "/calendar/events", call: () => calendarRoute(request(`/calendar/events?${window}`)), filled: (b) => b.events[0].id, reads: "events" },
];

for (const [i, { path, call, filled, reads }] of CALLS.entries()) {
  test(`GET ${path} (${i + 1}) answers what the file describes`, async () => {
    const res = await call();
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(filled(body)).toBeTruthy();
    expect(responseProblems(path, "get", 200, body)).toEqual([]);
  });

  test(`GET ${path} (${i + 1}) answers a failed read with a documented error`, async () => {
    broken = reads;
    const res = await call();
    expect([500, 503]).toContain(res.status);
    expect(responseProblems(path, "get", res.status, await res.json())).toEqual([]);
  });
}

test("a renamed, missing or extra field is found", async () => {
  const body = await (await eventsRoute(request("/events?after=0&names=tiedenwerk"))).json();
  const { id: eventId, ...rest } = body.events[0];
  expect(responseProblems("/events", "get", 200, { ...body, events: [{ ...rest, event_id: eventId }] }).length).toBeGreaterThan(0);
  expect(responseProblems("/events", "get", 200, { ...body, events: [{ ...rest, id: eventId, extra: 1 }] }).length).toBeGreaterThan(0);
  expect(responseProblems("/events", "get", 418, body)).toEqual(["GET /events answered 418, which the file does not list"]);
});
