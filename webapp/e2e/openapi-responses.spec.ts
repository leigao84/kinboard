import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { GET as infoRoute } from "../src/app/api/integration/v1/info/route";
import { GET as eventsRoute } from "../src/app/api/integration/v1/events/route";
import { GET as summaryRoute } from "../src/app/api/integration/v1/family/summary/route";
import { GET as listRoute } from "../src/app/api/integration/v1/lists/[list]/route";
import { GET as rewardsRoute } from "../src/app/api/integration/v1/rewards/route";
import { GET as calendarRoute } from "../src/app/api/integration/v1/calendar/events/route";
import { GET as birthdaysRoute, POST as birthdayAdd } from "../src/app/api/integration/v1/birthdays/route";
import { DELETE as birthdayRemove, PATCH as birthdayChange } from "../src/app/api/integration/v1/birthdays/[id]/route";
import { GET as notesRoute } from "../src/app/api/integration/v1/notes/route";
import { GET as mealsRoute } from "../src/app/api/integration/v1/meals/route";
import { GET as messagesRoute } from "../src/app/api/integration/v1/messages/route";
import { GET as weekRoute } from "../src/app/api/integration/v1/week-summary/route";
import { GET as camerasRoute } from "../src/app/api/integration/v1/cameras/route";
import { GET as vehiclesRoute } from "../src/app/api/integration/v1/vehicles/route";
import { GET as devicesRoute } from "../src/app/api/integration/v1/home/devices/route";
import { GET as recipesRoute } from "../src/app/api/integration/v1/recipes/route";
import { GET as recipeRoute } from "../src/app/api/integration/v1/recipes/[id]/route";
import { GET as timersRoute } from "../src/app/api/integration/v1/timers/route";
import { GET as scheduleRoute } from "../src/app/api/integration/v1/schedule/route";
import { GET as holidaysRoute } from "../src/app/api/integration/v1/holidays/route";
import { GET as binRoute } from "../src/app/api/integration/v1/recycle-bin/route";
import { POST as binRestore } from "../src/app/api/integration/v1/recycle-bin/[type]/[id]/restore/route";
import { GET as countdownsRoute } from "../src/app/api/integration/v1/countdowns/route";
import { GET as attentionRoute } from "../src/app/api/integration/v1/attention/route";
import { GET as moneyRoute } from "../src/app/api/integration/v1/pocket-money/route";
import { GET as transactionsRoute } from "../src/app/api/integration/v1/pocket-money/transactions/route";
import { DELETE as transactionRemove } from "../src/app/api/integration/v1/pocket-money/transactions/[id]/route";
import { GET as peopleRoute } from "../src/app/api/integration/v1/people/route";
import { GET as calendarsRoute } from "../src/app/api/integration/v1/calendars/route";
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
 * with a row in every part of the answer: every call that only reads the
 * database, and the ones that change something and that no other spec makes
 * with a real request. Not here: what comes from Home Assistant or the
 * weather service (/weather, /energy/current, the devices themselves,
 * /services), and
 * the changes that have a spec of their own.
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

const child = { id: id(1), name: "Enno", is_child: true, color: "#336699", avatar_url: null, creature_species: "dragon", deleted_at: null, schedule_week_a: "2026-11-02" };
const task = (over: Record<string, unknown>) => ({
  id: id(2), title: "Bins", completed: false, due_date: null, recurrence: "once", last_completed: null, last_completed_day: null,
  created_at: at(-40 * DAY), rotation_person_ids: null, track_completion: false, schedule_start_day: null,
  deleted_at: at(-DAY), schedule_anchor_day: null, carry_day: null, rotation_offset: 0, person_id: null, ...over,
});
const meal = (meal_type: string, note: string | null, title: string | null = null) =>
  ({
    id: id(20), date: today, servings: null, deleted_at: at(-DAY), meal_plan_id: id(21), meal_type, note, recipe_id: title ? id(3) : null,
    recipes: title ? { title } : null, recipe: title ? { title, deleted_at: null, family_id: FAMILY } : null,
  });

const SETTINGS: Record<string, unknown> = {
  timezone: TZ,
  countdowns: [{ id: id(19), title: "Holiday", date: addDays(today, 9) }],
  cameras: { cameras: [{ id: "front", name: "Front door", type: "mjpeg", url: "http://camera.invalid/stream" }] },
};

/** A family with something in every part of every answer. */
function household(q: Asked): Answer {
  switch (q.table) {
    case "families": return { rows: [{ id: FAMILY, name: "Beispiel" }] };
    case "calendars": return { rows: [{
      id: id(q.params.has("is_waste_collection") ? 11 : 10), name: "Family", person_id: null, google_calendar_id: null,
      ics_url: null, caldav_url: null, caldav_server_url: null, caldav_read_only: false,
    }] };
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
    case "birthdays": return { rows: [{
      id: id(6), name: "Nora", date: "1990-05-05", year_known: true, person_id: null, notify_days_before: 1, deleted_at: at(-DAY),
    }] };
    case "people": return { rows: [child] };
    case "pocket_money_accounts": return { rows: [{
      id: id(7), person_id: child.id, balance_cents: 550, currency: "EUR",
      lifetime_saved_cents: 900, weekly_allowance_cents: 200, allowance_interval_days: 7, allowance_month_day: null,
    }] };
    case "pocket_money_goals": return { rows: [{
      id: id(8), name: "Lego", target_amount_cents: 1000, status: "active", account_id: id(7), is_primary: true, position: 0, pocket_money_accounts: { person_id: child.id },
    }] };
    case "attention_items": return { rows: [{ item_key: "k", rule_id: "overdue-tasks", title: "Late", detail: null, first_seen_at: at(-DAY), message_key: null, params: null, priority: 1 }] };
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
    case "vehicles": return { rows: [{ id: id(22), family_id: FAMILY, vendor: "generic", nickname: "Zoe", config: { battery_level: "sensor.zoe" } }] };
    case "notes": return { rows: [{
      id: id(14), content: "Key is at Oma's", kind: "typed", pinned: true, person_id: child.id, created_at: at(-DAY), updated_at: at(-DAY), deleted_at: at(-DAY),
    }] };
    case "messages": return { rows: [{
      id: id(15), body: "Dinner!", sender_label: "HA", created_at: at(-DAY), expires_at: at(DAY), acknowledged_at: null,
      acknowledged_by_device_id: null, source: "integration", sender_device_id: null, target_device_ids: null,
    }] };
    case "timers": return { rows: [{
      id: id(16), label: "Eggs", duration_seconds: 300, started_at: at(-60_000), ends_at: at(240_000), paused_at: null, remaining_seconds: null,
      dismissed_at: null, created_at: at(-60_000),
    }] };
    case "recipes": return { rows: [{
      id: id(3), title: "Pasta", servings: 4, prep_time_minutes: 10, cook_time_minutes: 20, total_time_minutes: 30, difficulty: "einfach",
      is_favorite: true, image_url: null, tags: [{ name: "quick" }], description: "Good", source_url: null, instructions: "Boil.",
      ingredients: [{ id: id(17), name: "Noodles", quantity: 500, unit: "g", group_name: null, notes: null, category: null, sort_order: 0 }],
    }] };
    case "schedules": return { rows: [{ person_id: child.id, day_of_week: 1, time_slots: [{ start: "08:00", end: "08:45", subject: "Maths" }, { period: 3, start: "10:00", end: "10:45", subject: "Art" }], time_slots_b: [{ start: "08:00", end: "08:45", subject: "PE" }] }] };
    // An extra lesson with a note, and a cancelled one: both kinds of day in the contract.
    case "schedule_changes": return { rows: [
      { person_id: child.id, day: "2026-11-02", period: 2, start_time: "09:00", end_time: "09:45", cancelled: false, subject: "Choir", room: null, note: "Hall" },
      { person_id: child.id, day: "2026-11-02", period: 3, start_time: "10:00", end_time: "10:45", cancelled: true, subject: null, room: null, note: null },
    ] };
    case "pocket_money_transactions": return { rows: [{
      id: id(18), account_id: id(7), amount_cents: 200, type: "allowance", note: "Weekly", created_at: at(-DAY),
    }] };
    case "rpc/reverse_pocket_money_transaction": return { rows: { ok: true, balance_cents: 350, transaction: { id: id(18), amount_cents: 200, type: "manual_add", note: null } } };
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
        id: "tok-openapi", family_id: FAMILY, name: "HA", scopes: [
          "family:read", "events:read", "notes:read", "notes:write", "birthdays:write", "vehicles:read", "home:read", "pocket_money:read", "pocket_money:manage",
        ],
        token_hash: hashIntegrationToken(TOKEN), expires_at: null, revoked_at: null,
        last_used_at: new Date().toISOString(), oauth_client_id: null, resource: null,
      };
      const a: Answer = q.table === "integration_tokens" ? { rows: [token] }
        : q.table === broken ? { status: 500, rows: { message: "canceling statement due to statement timeout", code: "57014" } }
        : q.table === "settings" ? { rows: [SETTINGS[q.params.get("key")?.slice(3) ?? ""]].filter(Boolean).map((value) => ({ value })) }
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
const byId = (value: string) => ({ params: Promise.resolve({ id: value }) });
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
  { path: "/notes", call: () => notesRoute(request("/notes")), filled: (b) => b.notes[0].id, reads: "notes" },
  { path: "/meals", call: () => mealsRoute(request(`/meals?start=${today}&end=${today}`)), filled: (b) => b.entries[0].recipe_title, reads: "meal_plan_entries" },
  { path: "/messages", call: () => messagesRoute(request("/messages")), filled: (b) => b.messages[0].id, reads: "messages" },
  { path: "/week-summary", call: () => weekRoute(request("/week-summary")), filled: (b) => b, reads: "todo_events" },
  { path: "/cameras", call: () => camerasRoute(request("/cameras")), filled: (b) => b.cameras[0].id, reads: "settings" },
  { path: "/vehicles", call: () => vehiclesRoute(request("/vehicles")), filled: (b) => b.vehicles[0].id, reads: "vehicles" },
  { path: "/home/devices", call: () => devicesRoute(request("/home/devices")), filled: (b) => b.devices, reads: "catalogue_items" },
  { path: "/recipes", call: () => recipesRoute(request("/recipes")), filled: (b) => b.recipes[0].id, reads: "recipes" },
  { path: "/recipes/{id}", call: () => recipeRoute(request(`/recipes/${id(3)}`), byId(id(3))), filled: (b) => b.recipe.ingredients[0].id, reads: "recipes" },
  { path: "/timers", call: () => timersRoute(request("/timers")), filled: (b) => b.timers[0].id, reads: "timers" },
  { path: "/schedule", call: () => scheduleRoute(request("/schedule")), filled: (b) => b.children[0].other_week, reads: "schedules" },
  { path: "/schedule", call: () => scheduleRoute(request("/schedule?day=2026-11-02")), filled: (b) => b.children[0].slots[1].change && b.cancelled[0], reads: "schedules" },
  { path: "/holidays", call: () => holidaysRoute(request("/holidays")), filled: (b) => b, reads: "school_holidays" },
  { path: "/recycle-bin", call: () => binRoute(request("/recycle-bin")), filled: (b) => b.items[3].id, reads: "notes" },
  { path: "/birthdays", call: () => birthdaysRoute(request("/birthdays")), filled: (b) => b.birthdays[0].id, reads: "birthdays" },
  { path: "/countdowns", call: () => countdownsRoute(request("/countdowns")), filled: (b) => b.countdowns[0].id, reads: "settings" },
  { path: "/attention", call: () => attentionRoute(request("/attention")), filled: (b) => b, reads: "attention_items" },
  { path: "/pocket-money", call: () => moneyRoute(request("/pocket-money")), filled: (b) => b.accounts[0], reads: "pocket_money_accounts" },
  { path: "/pocket-money/transactions", call: () => transactionsRoute(request("/pocket-money/transactions")), filled: (b) => b.transactions[0].id, reads: "pocket_money_transactions" },
  { path: "/people", call: () => peopleRoute(request("/people")), filled: (b) => b.people[0].id, reads: "people" },
  { path: "/calendars", call: () => calendarsRoute(request("/calendars")), filled: (b) => b.calendars[0].id, reads: "calendars" },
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
    expect([500, 502, 503]).toContain(res.status);
    expect(responseProblems(path, "get", res.status, await res.json())).toEqual([]);
  });
}

const send = (path: string, method: string, body?: unknown) =>
  new NextRequest(`https://kb.example.com/api/integration/v1${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "idempotency-key": randomUUID() },
  });
const inBin = (type: string, value: string) => ({ params: Promise.resolve({ type, id: value }) });

/** Calls that change something, with the status each is to answer. */
const CHANGES: { path: string; method: string; status: number; call: () => Promise<Response> }[] = [
  { path: "/birthdays", method: "post", status: 201, call: () => birthdayAdd(send("/birthdays", "POST", { name: "Nora", date: "1990-05-05" })) },
  { path: "/birthdays", method: "post", status: 400, call: () => birthdayAdd(send("/birthdays", "POST", { name: "Nora", date: "yesterday" })) },
  { path: "/birthdays/{id}", method: "patch", status: 200, call: () => birthdayChange(send("/birthdays/x", "PATCH", { name: "Nora B." }), byId(id(6))) },
  { path: "/birthdays/{id}", method: "delete", status: 200, call: () => birthdayRemove(send("/birthdays/x", "DELETE"), byId(id(6))) },
  { path: "/recycle-bin/{type}/{id}/restore", method: "post", status: 200, call: () => binRestore(send("/recycle-bin/note/x/restore", "POST"), inBin("note", id(14))) },
  { path: "/recycle-bin/{type}/{id}/restore", method: "post", status: 404, call: () => binRestore(send("/recycle-bin/car/x/restore", "POST"), inBin("car", id(14))) },
  { path: "/recycle-bin/{type}/{id}/restore", method: "post", status: 404, call: () => binRestore(send("/recycle-bin/note/x/restore", "POST"), inBin("note", "14")) },
  { path: "/recycle-bin/{type}/{id}/restore", method: "post", status: 401, call: () => binRestore(send("/recycle-bin/meal/x/restore", "POST"), inBin("meal", id(20))) },
  { path: "/pocket-money/transactions/{id}", method: "delete", status: 200, call: () => transactionRemove(send("/pocket-money/transactions/x", "DELETE"), byId(id(18))) },
];
for (const [i, { path, method, status, call }] of CHANGES.entries()) {
  test(`${method.toUpperCase()} ${path} (${i + 1}) answers ${status} as the file describes`, async () => {
    const res = await call();
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(status);
    expect(responseProblems(path, method, status, body)).toEqual([]);
  });
}

test("a renamed, missing or extra field is found", async () => {
  const body = await (await eventsRoute(request("/events?after=0&names=tiedenwerk"))).json();
  const { id: eventId, ...rest } = body.events[0];
  expect(responseProblems("/events", "get", 200, { ...body, events: [{ ...rest, event_id: eventId }] }).length).toBeGreaterThan(0);
  expect(responseProblems("/events", "get", 200, { ...body, events: [{ ...rest, id: eventId, extra: 1 }] }).length).toBeGreaterThan(0);
  expect(responseProblems("/events", "get", 418, body)).toEqual(["GET /events answered 418, which the file does not list"]);
});
