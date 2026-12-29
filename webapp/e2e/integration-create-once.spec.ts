import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { POST as calendarPost } from "../src/app/api/integration/v1/calendar/events/route";
import { POST as listPost } from "../src/app/api/integration/v1/lists/[list]/route";
import { POST as recipePost } from "../src/app/api/integration/v1/recipes/route";
import { PATCH as recipePatch } from "../src/app/api/integration/v1/recipes/[id]/route";
import { POST as recipeShopping } from "../src/app/api/integration/v1/recipes/[id]/shopping/route";
import { POST as mealPost } from "../src/app/api/integration/v1/meals/route";
import { POST as messagePost } from "../src/app/api/integration/v1/messages/route";
import { POST as birthdayPost } from "../src/app/api/integration/v1/birthdays/route";
import { POST as countdownPost } from "../src/app/api/integration/v1/countdowns/route";
import { POST as timerPost } from "../src/app/api/integration/v1/timers/route";
import { POST as rewardPost } from "../src/app/api/integration/v1/rewards/requests/route";
import { POST as servicePost } from "../src/app/api/integration/v1/services/[service]/route";
import { POST as batchPost } from "../src/app/api/integration/v1/tasks/batch/route";
import { GET as infoGet } from "../src/app/api/integration/v1/info/route";
import { GET as eventsGet } from "../src/app/api/integration/v1/events/route";
import { INTEGRATION_SCOPES, hashIntegrationToken } from "../src/lib/integration-auth";
import { callIntegration, type RouteHandler } from "../src/lib/mcp/call-integration";
import { assistantKey } from "../src/lib/mcp/server";

/**
 * One Idempotency-Key, one result, for every route that creates something.
 *
 * The real routes run against a small stand-in for PostgREST that keeps the
 * idempotency table the way the database does: one row per family and key.
 * Every other write takes a moment, so two requests sent together really are
 * under way at the same time — which is what a client that gave up waiting
 * and asked again looks like.
 */

const FAMILY = "11111111-1111-4111-8111-111111111111";
const TOKEN = "kbi_create_once_example";
const id = (n: number) => `dddddddd-dddd-4ddd-8ddd-${String(n).padStart(12, "0")}`;
const [CALENDAR, CHILD, RECIPE, REWARD, CAMERA] = [1, 2, 3, 4, 5].map(id);

interface Asked { method: string; table: string; params: URLSearchParams; body: any }
interface Answer { status?: number; rows?: unknown }

let server: Server;
let keys = new Map<string, Record<string, unknown>>();
let writes: Asked[] = [];
/** What fails, by table and method, as PostgREST fails it. */
let fails: (q: Asked) => boolean = () => false;
let made = 0;
let tokenId = "tok-0";
const saved: Record<string, string | undefined> = {};
const failure: Answer = { status: 500, rows: { message: "canceling statement due to statement timeout", code: "57014" } };

/** integration_idempotency, with its primary key. */
function keyTable(q: Asked): Answer {
  const row = (k: string | null) => k?.replace(/^eq\./, "") ?? "";
  if (q.method === "POST") {
    if (keys.has(q.body.idempotency_key)) return { status: 409, rows: { code: "23505", message: "duplicate key value" } };
    keys.set(q.body.idempotency_key, { ...q.body });
    return { status: 201, rows: [q.body] };
  }
  const key = row(q.params.get("idempotency_key"));
  const found = keys.get(key);
  const status = q.params.get("status");
  if (!found || (status && row(status) !== String(found.status))) return { rows: [] };
  if (q.method === "DELETE") keys.delete(key);
  if (q.method === "PATCH") Object.assign(found, q.body);
  return { rows: [found] };
}

function household(q: Asked): Answer {
  if (q.method === "POST" || q.method === "PATCH" || q.method === "DELETE") {
    if (q.table === "rpc/request_person_point_redemption") {
      return { rows: { ok: true, redemption: { id: id(++made + 100), person_id: CHILD, reward_id: REWARD, title: "Cinema", icon: null, cost_points: 5, created_at: new Date().toISOString() } } };
    }
    const rows = (Array.isArray(q.body) ? q.body : [q.body]).map((r: object) => ({
      id: id(++made + 100), created_at: new Date().toISOString(), started_at: new Date().toISOString(), paused_at: null, dismissed_at: null, ...r,
    }));
    return { status: q.method === "POST" ? 201 : 200, rows };
  }
  switch (q.table) {
    case "calendars": return { rows: [{ id: CALENDAR, google_calendar_id: null, ics_url: null, caldav_url: null, caldav_server_url: null, caldav_read_only: null }] };
    case "people": return { rows: [{ id: CHILD, name: "Enno", is_child: true }] };
    case "recipes": return { rows: [{
      id: RECIPE, title: "Pasta", servings: 2, instructions: [], recipe_tags: [],
      ingredients: [{ id: id(20), name: "Nudeln", quantity: 500, unit: "g", sort_order: 0 }],
    }] };
    case "meal_plans": return { rows: [{ id: id(21) }] };
    case "point_rewards": return { rows: [{ id: REWARD, title: "Cinema", icon: null, cost_points: 5 }] };
    default: return { rows: [] };
  }
}

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let text = "";
    req.on("data", (d) => { text += d; });
    req.on("end", async () => {
      const url = new URL(req.url ?? "/", "http://x");
      const q: Asked = { method: req.method ?? "GET", table: url.pathname.slice(1), params: url.searchParams, body: text ? JSON.parse(text) : null };
      let a: Answer;
      if (q.table === "integration_tokens") {
        a = { rows: [{
          id: tokenId, family_id: FAMILY, name: "HA", scopes: [...INTEGRATION_SCOPES], token_hash: hashIntegrationToken(TOKEN),
          expires_at: null, revoked_at: null, last_used_at: new Date().toISOString(), oauth_client_id: null, resource: null,
        }] };
      } else if (fails(q)) {
        a = failure;
      } else if (q.table === "integration_idempotency") {
        a = keyTable(q);
      } else if (q.table === "settings" && q.params.get("key") === "eq.cameras" && q.method === "GET") {
        a = { rows: [{ value: { cameras: [{ id: CAMERA, name: "Front door", enabled: true }] } }] };
      } else {
        a = household(q);
      }
      if (!["GET", "HEAD"].includes(q.method) && !["integration_tokens", "integration_idempotency"].includes(q.table)) {
        writes.push(q);
        await new Promise((done) => setTimeout(done, 40));
      }
      res.writeHead(a.status ?? 200, { "content-type": "application/json", "content-range": "*/0" });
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

test.beforeEach(() => {
  keys = new Map();
  writes = [];
  fails = () => false;
  // A budget of its own per test: the limits are counted per token.
  tokenId = `tok-${test.info().testId}`;
});

const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

interface Create {
  name: string;
  handler: RouteHandler;
  path: string;
  method?: "PATCH";
  params?: Record<string, string>;
  body: unknown;
  /** The write that must happen once. */
  table: string;
}

const CREATES: Create[] = [
  {
    name: "a calendar event", handler: calendarPost, path: "/calendar/events", table: "events",
    body: { calendar_id: CALENDAR, title: "Dentist", start_at: soon(1), end_at: soon(1.05) },
  },
  { name: "a shopping item", handler: listPost, path: "/lists/shopping", params: { list: "shopping" }, table: "shopping_items", body: { summary: "Milk", quantity: "2 l" } },
  { name: "a task", handler: listPost, path: "/lists/tasks", params: { list: "tasks" }, table: "todos", body: { summary: "Bins" } },
  { name: "a batch of tasks", handler: batchPost, path: "/tasks/batch", table: "todos", body: { tasks: [{ summary: "Bins" }] } },
  {
    name: "a recipe", handler: recipePost, path: "/recipes", table: "recipes",
    body: { title: "Soup", ingredients: [{ name: "Water" }], instructions: ["Boil."] },
  },
  {
    name: "a recipe's new ingredients", handler: recipePatch, path: `/recipes/${RECIPE}`, method: "PATCH", params: { id: RECIPE },
    table: "recipe_ingredients", body: { ingredients: [{ name: "Reis" }] },
  },
  { name: "a recipe's shopping", handler: recipeShopping, path: `/recipes/${RECIPE}/shopping`, params: { id: RECIPE }, table: "shopping_items", body: {} },
  { name: "a meal", handler: mealPost, path: "/meals", table: "meal_plan_entries", body: { date: soon(1).slice(0, 10), meal_type: "dinner", note: "Soup" } },
  { name: "a message", handler: messagePost, path: "/messages", table: "messages", body: { text: "Dinner!" } },
  { name: "a birthday", handler: birthdayPost, path: "/birthdays", table: "birthdays", body: { name: "Nora", date: "1990-05-05" } },
  { name: "a countdown", handler: countdownPost, path: "/countdowns", table: "settings", body: { title: "Holiday", date: soon(30).slice(0, 10) } },
  { name: "a timer", handler: timerPost, path: "/timers", table: "timers", body: { duration_seconds: 600 } },
  {
    name: "a reward request", handler: rewardPost, path: "/rewards/requests", table: "rpc/request_person_point_redemption",
    body: { child: CHILD, reward: REWARD },
  },
  {
    name: "the add_shopping_item service", handler: servicePost, path: "/services/add_shopping_item", params: { service: "add_shopping_item" },
    table: "shopping_items", body: { name: "Milch" },
  },
  { name: "the create_task service", handler: servicePost, path: "/services/create_task", params: { service: "create_task" }, table: "todos", body: { title: "Bins" } },
  { name: "the create_note service", handler: servicePost, path: "/services/create_note", params: { service: "create_note" }, table: "notes", body: { text: "Hi" } },
];

const KEY = "retry-example-1";

async function send(c: Create, key = KEY) {
  const request = new NextRequest(`https://kb.example.com/api/integration/v1${c.path}`, {
    method: c.method ?? "POST", body: JSON.stringify(c.body),
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "idempotency-key": key },
  });
  const res = await c.handler(request, { params: Promise.resolve(c.params ?? {}) });
  return { status: res.status, headers: res.headers, body: await res.json() };
}
const madeIn = (table: string) => writes.filter((w) => w.table === table && w.method === "POST").length;

for (const c of CREATES) {
  test.describe(c.name, () => {
    test("two requests with one key, sent together, make it once; the next one gets the first answer", async () => {
      const both = await Promise.all([send(c), send(c)]);
      const won = both.find((r) => r.status < 300);
      const lost = both.find((r) => r.status === 409);
      expect(won, JSON.stringify(both)).toBeTruthy();
      expect(lost?.body).toMatchObject({ code: "conflict", reason: "in_progress" });
      expect(Number(lost?.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(madeIn(c.table)).toBe(1);

      const again = await send(c);
      expect(again.status).toBe(won!.status);
      expect(again.headers.get("idempotent-replay")).toBe("true");
      expect(again.body).toEqual(won!.body);
      expect(madeIn(c.table)).toBe(1);
      // A new key is a new request.
      expect((await send(c, "retry-example-2")).status).toBeLessThan(300);
      expect(madeIn(c.table)).toBe(2);
    });

    test("a key that cannot be checked is a 503 and nothing is made", async () => {
      fails = (q) => q.table === "integration_idempotency";
      const res = await send(c);
      expect(res.status, JSON.stringify(res.body)).toBe(503);
      expect(res.body.code).toBe("unavailable");
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(writes).toEqual([]);
      fails = () => false;
      expect((await send(c)).status).toBeLessThan(300);
    });

    test("a write whose outcome is not known is not repeated", async () => {
      fails = (q) => q.table === c.table && q.method !== "GET";
      expect((await send(c)).status).toBe(500);
      fails = () => false;
      const tried = madeIn(c.table);
      const again = await send(c);
      expect(again.status).toBe(409);
      expect(again.body.reason).toBe("in_progress");
      expect(madeIn(c.table)).toBe(tried);
    });
  });
}

test("a failure before anything was written gives the key back", async () => {
  const event = CREATES[0];
  fails = (q) => q.table === "calendars";
  expect((await send(event)).status).toBe(500);
  expect(writes).toEqual([]);
  fails = () => false;
  expect((await send(event)).status).toBe(201);
});

test("a refusal gives the key back, and one key with other arguments is refused", async () => {
  const task = CREATES.find((c) => c.path === "/lists/tasks")!;
  expect((await send({ ...task, body: { summary: "Bins", priority: "urgent" } })).status).toBe(400);
  expect((await send(task)).status).toBe(201);
  const other = await send({ ...task, body: { summary: "Dishes" } });
  expect(other.status).toBe(409);
  expect(other.body.reason).toBeUndefined();
  expect(madeIn("todos")).toBe(1);
});

test("dismissing a hint, which can be done twice, may be tried again after a failure", async () => {
  const dismiss: Create = {
    name: "", handler: servicePost, path: "/services/dismiss_attention", params: { service: "dismiss_attention" }, table: "attention_items", body: { key: "k" },
  };
  fails = (q) => q.table === "attention_items";
  const failed = await send(dismiss);
  expect(failed.status).toBe(500);
  expect(failed.body.code).toBe("internal_error");
  fails = () => false;
  expect((await send(dismiss)).status).toBe(200);
});

test("showing a camera, which can be done twice, may be tried again after a failure", async () => {
  const show: Create = {
    name: "", handler: servicePost, path: "/services/show_camera", params: { service: "show_camera" }, table: "camera_takeovers", body: { camera: CAMERA },
  };
  fails = (q) => q.table === "camera_takeovers";
  expect((await send(show)).status).toBe(500);
  fails = () => false;
  const again = await send(show);
  expect(again.status, JSON.stringify(again.body)).toBe(200);
});

test("a replayed message costs nothing of the message budget", async () => {
  const message = CREATES.find((c) => c.path === "/messages")!;
  expect((await send(message)).status).toBe(201);
  for (let i = 0; i < 8; i++) expect((await send(message)).status).toBe(201);
  // Four of the five are left.
  for (let i = 0; i < 4; i++) expect((await send(message, `message-key-${i}`)).status).toBe(201);
  const over = await send(message, "message-key-over");
  expect(over.status).toBe(429);
  expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(madeIn("messages")).toBe(5);
});

test("an assistant's call repeated with its idempotency_key makes one task; without one, each call makes another", async () => {
  const task = CREATES.find((c) => c.path === "/lists/tasks")!;
  const call = (idempotencyKey?: string) => callIntegration(task.handler, {
    origin: "https://kb.example.com", path: task.path, params: task.params, token: TOKEN, body: task.body, idempotencyKey,
  });
  const key = assistantKey("client", "create_task", "3f2504e0-4f89-41d3-9a0c-0305e82c3301");
  expect(await call(key)).toEqual(await call(key));
  expect(madeIn("todos")).toBe(1);
  await call();
  await call();
  expect(madeIn("todos")).toBe(3);
});

test.describe("the event cursor", () => {
  const get = (path: string) => new NextRequest(`https://kb.example.com/api/integration/v1${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });

  test("GET /info answers 503 when the event log cannot be read, not the 0 that replays all of it", async () => {
    fails = (q) => q.table === "domain_events";
    const res = await infoGet(get("/info"));
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ code: "unavailable" });
  });

  test("a family without events still starts at 0", async () => {
    const res = await infoGet(get("/info"));
    expect(res.status).toBe(200);
    expect((await res.json()).cursor).toBe(0);
  });

  test("GET /events answers 503 when the log cannot be read, not an empty page", async () => {
    fails = (q) => q.table === "domain_events";
    for (const path of ["/events?after=5", "/events"]) {
      const res = await eventsGet(get(path));
      expect(res.status, path).toBe(503);
      expect((await res.json()).code).toBe("unavailable");
    }
    fails = () => false;
    const quiet = await eventsGet(get("/events"));
    expect(quiet.status).toBe(200);
    expect(await quiet.json()).toMatchObject({ events: [], cursor: 0, has_more: false });
  });
});
