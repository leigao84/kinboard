import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import { createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { NextRequest } from "next/server";
import webpush from "web-push";
import { POST as birthdayReminders } from "../src/app/api/cron/birthday-reminders/route";
import { POST as mealPrepReminders } from "../src/app/api/cron/meal-prep-reminders/route";
import { POST as processNotifications } from "../src/app/api/cron/process-notifications/route";
import { POST as scheduleEventReminders } from "../src/app/api/cron/schedule-event-reminders/route";
import { POST as todoReminders } from "../src/app/api/cron/todo-reminders/route";
import { errorText, logApiError } from "../src/lib/api-error";
import { evaluate } from "../src/lib/attention/engine";
import { RULES } from "../src/lib/attention/rules";
import { runAttentionForFamily } from "../src/lib/attention/runner";
import { collectSignals, resetSignalCaches } from "../src/lib/attention/signals";
import { desktopOutbox } from "../src/lib/notifications/desktop-outbox";
import { sendPushNotification } from "../src/lib/push-sender";

/**
 * Reminders from the job that queues them to the device that gets them: when
 * each device is told, on whose clock, and what happens when a read fails.
 *
 * The routes run in process, at a chosen instant, against a small stand-in
 * for PostgREST that keeps rows in memory. What a device was sent is read
 * from device_notifications, where the pipeline records every push it sends
 * (lib/notifications/inbox.ts); the push service itself is never reached.
 */

const DB = "http://reminder-delivery-db.invalid";
const SECRET = "reminder-delivery-cron-secret";
const FAMILY = "c1a0de00-5e55-4000-8000-0000000c1001";

type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};
/** Tables whose reads fail, as PostgREST fails them. */
let failing = new Set<string>();

const DB_ERROR = { code: "57014", message: "canceling statement due to statement timeout", details: "Row: (Oma)", hint: null };

/** `calendars.family_id` and `data->>start_at`, as PostgREST names a nested value. */
const valueAt = (row: Row, column: string) => column.split(/\.|->>/).reduce<any>((v, k) => v?.[k], row);

function matches(row: Row, params: URLSearchParams): boolean {
  for (const [column, filter] of params) {
    // `or` is not modelled: no row here depends on it.
    if (["select", "order", "limit", "on_conflict", "columns", "or"].includes(column) || column.endsWith(".or")) continue;
    const value = valueAt(row, column) ?? null;
    const [, not, op, operand] = /^(not\.)?(\w+)\.(.*)$/.exec(filter)!;
    const instant = (v: unknown) => (/^\d{4}-\d\d-\d\dT/.test(String(v)) ? Date.parse(String(v)) : String(v));
    let hit: boolean;
    if (op === "eq") hit = String(value) === operand;
    else if (op === "neq") hit = value !== null && String(value) !== operand;
    else if (op === "is") hit = String(value) === operand;
    else if (op === "in") hit = operand.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(value));
    else if (op === "gte") hit = value !== null && instant(value) >= instant(operand);
    else if (op === "gt") hit = value !== null && instant(value) > instant(operand);
    else if (op === "like") hit = String(value).startsWith(operand.replace(/[*%]$/, ""));
    else if (op === "lte") hit = value !== null && instant(value) <= instant(operand);
    else if (op === "lt") hit = value !== null && instant(value) < instant(operand);
    else throw new Error(`stand-in database: no operator ${op}`);
    if (not ? hit : !hit) return false;
  }
  return true;
}

let nextId = 1;
function answer(url: URL, init?: RequestInit): Response {
  const table = url.pathname.split("/").pop()!;
  const method = (init?.method ?? "GET").toUpperCase();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "content-range": `*/${Array.isArray(body) ? body.length : 0}` } });
  const rows = (tables[table] ??= []);
  if (method === "POST") {
    const body = JSON.parse(String(init?.body));
    const key = url.searchParams.get("on_conflict");
    const known = key && rows.find((r) => r[key] === body[key]);
    if (known) Object.assign(known, body);
    else rows.push(...[body].flat().map((r: Row) => ({ id: `row-${nextId++}`, processed: false, created_at: new Date().toISOString(), ...r })));
    return new Response(null, { status: 201 });
  }
  if (method === "PATCH") {
    const hit = rows.filter((r) => matches(r, url.searchParams));
    for (const r of hit) Object.assign(r, JSON.parse(String(init?.body)));
    return json(hit);
  }
  if (method === "DELETE") return new Response(null, { status: 204 });
  if (failing.has(table)) return json(DB_ERROR, 500);
  const found = rows.filter((r) => matches(r, url.searchParams));
  return method === "HEAD" ? new Response(null, { status: 200, headers: { "content-range": `*/${found.length}` } }) : json(found);
}

const realFetch = globalThis.fetch;
const RealDate = Date;
const realError = console.error;
let logged: string[] = [];

/** Runs `fn` with `new Date()` and `Date.now()` reading `iso`. */
async function at<T>(iso: string, fn: () => Promise<T>): Promise<T> {
  const fixed = RealDate.parse(iso);
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(fixed);
      else super(...(args as [string]));
    }
    static now() {
      return fixed;
    }
  }
  globalThis.Date = FixedDate as DateConstructor;
  try {
    return await fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

const cron = () => new NextRequest("http://localhost/api/cron/x", { method: "POST", headers: { authorization: `Bearer ${SECRET}` } });

const vapid = webpush.generateVAPIDKeys();
const ENV: Record<string, string> = {
  POSTGREST_URL: DB,
  TIEDENWERK_SERVICE_ROLE_KEY: "reminder-delivery-key",
  CRON_SECRET: SECRET,
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  VAPID_SUBJECT: "https://tiedenwerk.invalid",
};
const before: Record<string, string | undefined> = {};
test.beforeAll(() => {
  // It talks to Postgres itself, not through PostgREST; the sender's clean-up is not what is tested here.
  desktopOutbox().sweep = async () => {};
  for (const [k, v] of Object.entries(ENV)) {
    before[k] = process.env[k];
    process.env[k] = v;
  }
});
test.afterAll(() => {
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
test.beforeEach(() => {
  tables = {};
  failing = new Set();
  logged = [];
  resetSignalCaches();
  console.error = (...args: unknown[]) => void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input instanceof Request ? input.url : input);
    return URL.canParse(href) && new URL(href).origin === DB ? answer(new URL(href), init) : realFetch(input, init);
  }) as typeof fetch;
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

/** A subscribed device; no `prefs` is a device without a preferences row. */
function device(id: string, prefs?: Row): void {
  // The keys are no real keys, so web-push refuses the row before it opens a connection.
  (tables.push_subscriptions ??= []).push({
    id: `sub-${id}`, family_id: FAMILY, device_id: id, endpoint: "https://push.invalid/x", p256dh_key: "x", auth_key: "x", is_active: true,
  });
  if (prefs) (tables.notification_preferences ??= []).push({ family_id: FAMILY, device_id: id, calendar_reminders: true, quiet_hours_enabled: false, ...prefs });
}
const zone = (timeZone: string) => void (tables.settings ??= []).push({ family_id: FAMILY, key: "timezone", value: timeZone });
const language = (locale: string) => void (tables.settings ??= []).push({ family_id: FAMILY, key: "locale", value: locale });
const event = (id: string, startAt: string) =>
  void (tables.events ??= []).push({ id, calendar_id: "cal", title: id, start_at: startAt, all_day: false, calendars: { family_id: FAMILY } });
/** Who was sent what. */
const sent = () => (tables.device_notifications ?? []).map((n) => `${n.device_id}: ${n.title} / ${n.body}`).sort();

const QUIET = { quiet_hours_enabled: true, quiet_hours_start: "22:00:00", quiet_hours_end: "07:00:00" };

/** Both reminder jobs as the scheduler runs them, every 5 minutes and right after; what went out, and when. */
async function runFrom(from: string, minutes: number): Promise<string[]> {
  const out: string[] = [];
  for (let m = 0; m <= minutes; m++) {
    const now = new RealDate(RealDate.parse(from) + m * 60_000).toISOString();
    const already = (tables.device_notifications ?? []).length;
    await at(now, async () => {
      if (m % 5 === 0) await scheduleEventReminders(cron());
      await processNotifications(cron());
    });
    for (const n of (tables.device_notifications ?? []).slice(already)) out.push(`${now.slice(11, 16)} ${n.device_id}`);
  }
  return out.sort();
}

test.describe("a birthday reminder and the default quiet hours", () => {
  for (const [timeZone, run, seven] of [
    ["America/New_York", "2026-12-05T12:00:00Z", "2026-12-05T12:00:15Z"],
    ["Asia/Tokyo", "2026-12-05T22:00:00Z", "2026-12-05T22:00:15Z"],
  ]) {
    test(`queued for 07:00 in ${timeZone}, it reaches a device that is quiet until 07:00`, async () => {
      zone(timeZone);
      language("en");
      device("phone", QUIET);
      const day = timeZone === "Asia/Tokyo" ? "13" : "12";
      tables.birthdays = [{ id: "b1", family_id: FAMILY, name: "Oma", date: `1950-12-${day}`, notify_days_before: 7 }];
      await at(run, () => birthdayReminders(cron()));
      expect(tables.scheduled_notifications).toHaveLength(1);
      await at(seven, () => processNotifications(cron()));
      expect(sent()).toHaveLength(1);
      expect(sent()[0]).toContain("Oma");
    });
  }
});

/** One instant's reminder jobs, then the sender: what the scheduler does at a quarter hour. */
async function quarter(iso: string): Promise<void> {
  for (const job of [todoReminders, birthdayReminders, mealPrepReminders]) expect((await at(iso, () => job(cron()))).status).toBe(200);
  await at(new RealDate(RealDate.parse(iso) + 10_000).toISOString(), () => processNotifications(cron()));
}

/** Runs the quarter hours from `from` up to `to`, `off` skipped; every push as `instant device: title`. */
async function quarters(from: string, to: string, off: (iso: string) => boolean = () => false): Promise<string[]> {
  const out: string[] = [];
  for (let t = RealDate.parse(from); t <= RealDate.parse(to); t += 15 * 60_000) {
    const iso = new RealDate(t).toISOString();
    if (off(iso)) continue;
    const already = (tables.device_notifications ?? []).length;
    await quarter(iso);
    for (const n of (tables.device_notifications ?? []).slice(already)) out.push(`${iso.slice(5, 16)} ${n.device_id}: ${n.title}`);
  }
  return out;
}

const task = (due: string, title = "Bins", family = FAMILY) =>
  void (tables.todos ??= []).push({ id: `t-${title}-${family}`, family_id: family, title, completed: false, due_date: due, recurrence: null, last_completed: null, deleted_at: null, created_at: "2026-12-01T00:00:00Z" });
const meal = (date: string, note = "Soup", family = FAMILY) =>
  void (tables.meal_plan_entries ??= []).push({ id: `m-${date}-${family}`, date, meal_type: "dinner", note, created_at: "2026-12-01T10:00:00Z", recipe: null, deleted_at: null, meal_plan: { id: "plan", family_id: family } });
const birthday = (date: string, days: number | null, more: Row = {}) =>
  void (tables.birthdays ??= []).push({ id: `b-${date}`, family_id: FAMILY, name: "Oma", date, notify_days_before: days, notify_on_day: false, deleted_at: null, ...more });

test.describe("the daily reminders go out at the family's own hour", () => {
  test("Los Angeles, Berlin, Auckland and Kathmandu: tasks at 08:00, birthdays at 07:00, meals at 18:00", async () => {
    const families = { "America/Los_Angeles": "la", "Europe/Berlin": "berlin", "Pacific/Auckland": "auckland", "Asia/Kathmandu": "kathmandu" };
    Object.entries(families).forEach(([timeZone, id], i) => {
      const family_id = `c1a0de00-5e55-4000-8000-0000000c200${i}`;
      tables.settings = [...(tables.settings ?? []), { family_id, key: "timezone", value: timeZone }, { family_id, key: "locale", value: "en" }];
      device(id);
      tables.push_subscriptions.at(-1)!.family_id = family_id;
      task("2026-12-01", "Bins", family_id);
      for (const d of ["06", "07", "08"]) meal(`2026-12-${d}`, "Soup", family_id);
      birthday("1950-12-13", 7, { id: `b-${id}`, family_id });
    });
    const local = (iso: string, timeZone: string) =>
      new Intl.DateTimeFormat("en-CA", { timeZone, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new RealDate(`2026-${iso}Z`));
    // Two and a half days, so every family has its whole 6 December in it.
    const pushes = await quarters("2026-12-05T06:00:00Z", "2026-12-07T18:00:00Z");
    for (const [timeZone, id] of Object.entries(families)) {
      const on6th = pushes
        .filter((p) => p.includes(` ${id}: `))
        .map((p) => `${local(p.slice(0, 11), timeZone)} ${p.split(": ")[1]}`)
        .filter((p) => p.startsWith("12-06"));
      expect(on6th, id).toEqual(["12-06, 07:00 🎂 Oma", "12-06, 08:00 Task due", "12-06, 18:00 Tomorrow's meals"]);
    }
  });

  test("on the days the clocks change", async () => {
    zone("Europe/Berlin");
    device("phone");
    task("2026-10-01");
    const out = await quarters("2026-10-24T05:00:00Z", "2026-10-25T08:00:00Z");
    // 08:00 is 06:00 UTC on the 24th and 07:00 UTC from the 25th on.
    expect(out.map((p) => p.slice(0, 11))).toEqual(["10-24T06:00", "10-25T07:00"]);
  });

  test("a task added after the hour waits for the next morning", async () => {
    zone("UTC");
    device("phone");
    expect(await quarters("2026-12-05T07:45:00Z", "2026-12-05T08:30:00Z")).toEqual([]);
    task("2026-12-05");
    expect((await quarters("2026-12-05T08:45:00Z", "2026-12-06T08:00:00Z")).map((p) => p.slice(0, 11))).toEqual(["12-06T08:00"]);
  });

  test("the task push names the first three, in the family's language", async () => {
    zone("UTC");
    language("en");
    device("phone");
    for (const t of ["Bins", "Dog", "Post", "Plants"]) task("2026-12-05", t);
    await quarters("2026-12-05T08:00:00Z", "2026-12-05T08:00:00Z");
    expect(sent()).toEqual(["phone: 4 tasks due / Bins, Dog, Post +1 more"]);
    expect(tables.device_notifications[0]).toMatchObject({ tag: "todo-reminder-2026-12-05", url: "/todos" });
  });

  test("a restart in between: caught up once when short, left out when the hour is long gone", async () => {
    zone("UTC");
    language("en");
    device("phone");
    task("2026-12-01");
    birthday("1950-12-12", 7);
    meal("2026-12-06");
    // Down from 06:50 to 10:20: tasks and birthday at 10:30, once.
    expect(await quarters("2026-12-05T06:30:00Z", "2026-12-05T13:00:00Z", (t) => t > "2026-12-05T06:50" && t < "2026-12-05T10:20"))
      .toEqual(["12-05T10:30 phone: Task due", "12-05T10:30 phone: \u{1F382} Oma"]);
    // Down over 08:00 and until 13:00 the next day: no task reminder that day.
    const next = await quarters("2026-12-05T13:15:00Z", "2026-12-07T08:00:00Z", (t) => t > "2026-12-06T06:00" && t < "2026-12-06T13:00");
    expect(next.map((p) => p.slice(0, 11))).toEqual(["12-05T18:00", "12-07T08:00"]);
  });

  test("a new time zone never brings the same day's reminder again", async () => {
    zone("Pacific/Auckland");
    device("phone");
    task("2026-12-01");
    birthday("1950-12-13", 7);
    birthday("1950-12-06", 0, { id: "b-today", name: "Tom" });
    const first = await quarters("2026-12-05T17:00:00Z", "2026-12-05T20:00:00Z"); // the 6th, 07:00 and 08:00 there
    expect(first).toHaveLength(3);
    tables.settings.find((s) => s.key === "timezone")!.value = "America/Los_Angeles";
    // The rest of the 5th and the whole 6th in Los Angeles.
    expect(await quarters("2026-12-05T20:15:00Z", "2026-12-07T07:45:00Z")).toEqual([]);
    // The 7th comes as usual.
    expect((await quarters("2026-12-07T08:00:00Z", "2026-12-07T16:00:00Z")).map((p) => p.slice(0, 11))).toEqual(["12-07T16:00"]);
  });

  test("the day of the update: what the version before sent or queued is not sent again", async () => {
    zone("America/New_York");
    device("phone");
    task("2026-12-01");
    birthday("1950-12-12", 7);
    meal("2026-12-06");
    // It pushed the tasks at 08:00 UTC (03:00 there), and had queued the birthday and the meals ahead.
    tables.device_notifications = [{ family_id: FAMILY, device_id: "phone", title: "Task due", body: "Bins", tag: "todo-reminder-2026-12-05", created_at: "2026-12-05T08:00:01Z" }];
    tables.scheduled_notifications = [
      { id: "q1", family_id: FAMILY, notification_type: "birthday_reminder", scheduled_for: "2026-12-05T12:00:00.000Z", title: "Oma", processed: false, related_entity_type: "birthday", related_entity_id: "b-1950-12-12", data: { days_until: "7" } },
      { id: "q2", family_id: FAMILY, notification_type: "meal_prep_reminder", scheduled_for: "2026-12-05T23:00:00.000Z", title: "Tomorrow's meals", processed: false, related_entity_type: "meal_plan", related_entity_id: "plan", data: { titles_json: '["Soup"]' } },
    ];
    const out = await quarters("2026-12-05T09:00:00Z", "2026-12-06T12:45:00Z");
    expect(out.map((p) => p.slice(0, 11))).toEqual(["12-05T12:00", "12-05T23:00"]);
  });
});

test.describe("birthdays: ahead, on the day, or both", () => {
  const days = async (from: string, to: string) => (await quarters(`${from}T07:00:00Z`, `${to}T07:00:00Z`, (t) => !t.includes("T07:00"))).map((p) => p.slice(3, 5));
  test.beforeEach(() => {
    zone("UTC");
    language("en");
    device("phone");
  });

  test("7 days before and on the day", async () => {
    birthday("1950-12-20", 7, { notify_on_day: true });
    expect(await days("2026-12-05", "2026-12-22")).toEqual(["13", "20"]);
    expect(sent()).toEqual(["phone: \u{1F382} Oma / Birthday in 7 days", "phone: \u{1F382} Oma / Birthday is today!"]);
  });
  test("7 days before only, on the day only, and never", async () => {
    birthday("1950-12-20", 7);
    birthday("1950-12-21", 0);
    birthday("1950-12-22", -1, { notify_on_day: true });
    expect(await days("2026-12-05", "2026-12-24")).toEqual(["13", "21"]);
  });
  test("entered five days ahead: told the next morning, once, and again on the day", async () => {
    await days("2026-12-05", "2026-12-14");
    birthday("1950-12-20", 7, { notify_on_day: true });
    expect(await days("2026-12-15", "2026-12-22")).toEqual(["15", "20"]);
  });
  test("a longer lead is not repeated when its record is deleted after 30 days", async () => {
    birthday("1950-12-31", 60);
    expect(await days("2026-11-01", "2026-11-05")).toEqual(["01"]);
    await days("2026-11-06", "2026-12-04");
    tables.scheduled_notifications = [];
    expect(await days("2026-12-05", "2026-12-31")).toEqual([]);
  });
  test("today's and those ahead are two pushes", async () => {
    birthday("1950-12-12", 7);
    birthday("1951-12-12", 7, { name: "Opa" });
    birthday("1950-12-05", 0, { name: "Tom" });
    birthday("1951-12-05", 0, { name: "Mia" });
    await days("2026-12-05", "2026-12-05");
    expect(sent()).toEqual(["phone: 2 birthdays today / Tom, Mia", "phone: 2 upcoming birthdays / Oma, Opa"]);
  });
});

test.describe("the queue", () => {
  const queue = (type: string, at_: string, more: Row = {}) =>
    void (tables.scheduled_notifications ??= []).push({ id: `q-${type}-${at_}`, family_id: FAMILY, notification_type: type, scheduled_for: at_, title: type, processed: false, data: {}, ...more });

  test("after an outage: old news is retired unsent, fresh news goes out", async () => {
    zone("UTC");
    device("phone");
    for (const type of ["shopping_collaborative", "todo_created", "todo_assigned", "birthday_reminder", "meal_prep_reminder", "todo_reminder", "reward_requested"]) queue(type, "2026-12-03T10:00:00Z");
    queue("calendar_reminder", "2026-12-05T09:30:00Z", { data: { start_at: "2026-12-05T10:00:00Z", reminder_minutes: "15" } });
    queue("shopping_collaborative", "2026-12-05T11:30:00Z", { data: { item_name: "Milk" } });
    await at("2026-12-05T12:00:00Z", () => processNotifications(cron()));
    expect(tables.scheduled_notifications.every((r) => r.processed)).toBe(true);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("Milk");
  });

  test("without push keys it is emptied, and that is no failure", async () => {
    device("phone");
    queue("todo_created", "2026-12-05T11:59:00Z");
    queue("timer", "2026-12-05T12:30:00Z");
    const key = process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    try {
      expect((await at("2026-12-05T12:00:00Z", () => processNotifications(cron()))).status).toBe(200);
      expect((await at("2026-12-05T12:00:00Z", () => todoReminders(cron()))).status).toBe(200);
    } finally {
      process.env.VAPID_PRIVATE_KEY = key;
    }
    expect(tables.scheduled_notifications.map((r) => r.processed)).toEqual([true, false]);
    expect(sent()).toEqual([]);
  });
});

test.describe("event reminders at the time each device chose", () => {
  test("5, 15, 30 and 60 minutes before, each device once", async () => {
    for (const lead of [5, 15, 30, 60]) device(`d${lead}`, { default_event_reminder_minutes: lead });
    event("Dentist", "2026-12-05T14:00:00+00:00");
    expect(await runFrom("2026-12-05T12:47:00Z", 80)).toEqual(["13:00 d60", "13:30 d30", "13:45 d15", "13:55 d5"]);
  });

  test("a device without a choice gets the 15 minutes Settings shows, one with event reminders off none", async () => {
    device("new");
    device("off", { calendar_reminders: false, default_event_reminder_minutes: 60 });
    event("Dentist", "2026-12-05T14:00:00+00:00");
    expect(await runFrom("2026-12-05T12:50:00Z", 75)).toEqual(["13:45 new"]);
    expect(tables.scheduled_notifications).toHaveLength(1);
  });

  test("an event entered less than the lead time ahead is told at once, once; one that has started is not", async () => {
    device("phone", { default_event_reminder_minutes: 30 });
    await at("2026-12-05T13:30:00Z", () => scheduleEventReminders(cron()));
    event("Dentist", "2026-12-05T14:00:00+00:00");
    event("Started", "2026-12-05T13:41:00+00:00");
    expect(await runFrom("2026-12-05T13:42:00Z", 30)).toEqual(["13:42 phone"]);
    expect(sent()[0]).toContain("Dentist");
  });

  test("a reminder queued by the previous version goes to everyone, once", async () => {
    device("a", { default_event_reminder_minutes: 5 });
    device("b", { default_event_reminder_minutes: 30 });
    event("Dentist", "2026-12-05T14:00:00+00:00");
    tables.scheduled_notifications = [{
      id: "old", family_id: FAMILY, notification_type: "calendar_reminder", scheduled_for: "2026-12-05T13:30:00.000Z", title: "Dentist",
      processed: false, related_entity_type: "event", related_entity_id: "Dentist", data: { start_at: "2026-12-05T14:00:00+00:00" },
    }];
    expect(await runFrom("2026-12-05T13:25:00Z", 40)).toEqual(["13:30 a", "13:30 b"]);
  });

  test("the push says the event's time on the family's clock", async () => {
    zone("Asia/Kathmandu"); // UTC+5:45, no server's zone
    language("de");
    device("phone", { default_event_reminder_minutes: 15 });
    event("Zahnarzt", "2026-12-05T14:00:00+00:00");
    await runFrom("2026-12-05T13:45:00Z", 1);
    expect(sent()).toEqual(["phone: Zahnarzt / Beginnt um 19:45"]);
    expect(tables.scheduled_notifications[0].body).toBe("Beginnt um 19:45");
  });

  // The language alone says 12 hours for "en"; the screens go by the setting, 24 until it is changed.
  for (const [theme, time] of [[null, "18:42"], [{ use24Hour: true }, "18:42"], [{ use24Hour: false }, "06:42 PM"]] as const) {
    test(`an English family's clock setting ${JSON.stringify(theme)}: the push says ${time}`, async () => {
      zone("UTC");
      language("en-US");
      if (theme) tables.settings.push({ family_id: FAMILY, key: "theme", value: theme });
      device("phone", { default_event_reminder_minutes: 15 });
      event("Dentist", "2026-12-05T18:42:00+00:00");
      await runFrom("2026-12-05T18:25:00Z", 5);
      const plain = (s: string) => s.replace(/\s/g, " ");
      expect(sent().map(plain)).toEqual([`phone: Dentist / Starts at ${time}`]);
      expect(plain(tables.scheduled_notifications[0].body)).toBe(`Starts at ${time}`);
    });
  }
});

test.describe("a read that fails", () => {
  const now = "2026-12-05T08:00:00Z";
  const dueTask = () => void (tables.todos = [
    { id: "t1", family_id: FAMILY, title: "Bins", completed: false, due_date: "2026-12-05", recurrence: null, last_completed: null, deleted_at: null, created_at: "2026-12-01T00:00:00Z" },
  ]);

  test("the daily task reminder goes out when everything can be read", async () => {
    device("phone", {});
    zone("UTC");
    dueTask();
    expect((await at(now, () => todoReminders(cron()))).status).toBe(200);
    await at(now, () => processNotifications(cron()));
    expect(sent()).toHaveLength(1);
  });

  for (const table of ["push_subscriptions", "todos", "settings", "scheduled_notifications", "device_notifications"]) {
    test(`${table}: the task reminder job fails, and the next run still reminds, once`, async () => {
      device("phone", {});
      zone("UTC");
      dueTask();
      await at("2026-12-05T07:45:00Z", () => todoReminders(cron()));
      failing.add(table);
      expect((await at(now, () => todoReminders(cron()))).status).toBe(500);
      expect(tables.scheduled_notifications ?? []).toEqual([]);
      expect(logged.join("\n")).toContain("57014");
      failing.clear();
      for (const minute of ["15", "30"]) {
        expect((await at(`2026-12-05T08:${minute}:00Z`, () => todoReminders(cron()))).status).toBe(200);
        await at(`2026-12-05T08:${minute}:10Z`, () => processNotifications(cron()));
      }
      expect(sent()).toHaveLength(1);
    });
  }

  test("the job's own last run: unreadable is not never, so nothing is lost", async () => {
    device("phone", {});
    zone("UTC");
    dueTask();
    await at("2026-12-05T07:45:00Z", () => todoReminders(cron()));
    failing.add("system_heartbeats");
    await expect(at(now, () => todoReminders(cron()))).rejects.toThrow("57014");
    failing.clear();
    await at("2026-12-05T08:15:00Z", () => todoReminders(cron()));
    expect(tables.scheduled_notifications).toHaveLength(1);
  });

  for (const table of ["push_subscriptions", "notification_preferences", "events", "scheduled_notifications"]) {
    test(`${table}: the event reminder job fails, and the next run still reminds`, async () => {
      device("phone", { default_event_reminder_minutes: 15 });
      event("Dentist", "2026-12-05T14:00:00+00:00");
      failing.add(table);
      expect((await at("2026-12-05T13:40:00Z", () => scheduleEventReminders(cron()))).status).toBe(500);
      expect(tables.scheduled_notifications ?? []).toEqual([]);
      failing.clear();
      expect((await at("2026-12-05T13:45:00Z", () => scheduleEventReminders(cron()))).status).toBe(200);
      expect(tables.scheduled_notifications).toHaveLength(1);
    });
  }

  test("push_subscriptions: a queued push waits for the next tick instead of being dropped", async () => {
    device("phone", {});
    tables.scheduled_notifications = [{
      id: "q", family_id: FAMILY, notification_type: "timer", scheduled_for: "2026-12-05T07:59:00.000Z", title: "Timer", processed: false, data: {},
    }];
    failing.add("push_subscriptions");
    await at(now, () => processNotifications(cron()));
    expect(tables.scheduled_notifications[0].processed).toBe(false);
    failing.clear();
    await at(now, () => processNotifications(cron()));
    expect(sent()).toHaveLength(1);
  });

  test("settings: a push waits for the next tick when nobody can say whether the device is in its quiet hours", async () => {
    zone("Asia/Tokyo");
    device("phone", QUIET);
    const timer = () => void (tables.scheduled_notifications = [{
      id: "q", family_id: FAMILY, notification_type: "timer", scheduled_for: "2026-12-05T13:59:00.000Z", title: "Timer", processed: false, data: {},
    }]);
    const tick = (iso: string) => at(iso, () => processNotifications(cron()));
    timer();
    failing.add("settings");
    await tick("2026-12-05T14:00:00Z"); // 23:00 in Tokyo, 15:00 in Berlin
    expect(sent()).toEqual([]);
    expect(tables.scheduled_notifications[0].processed).toBe(false);
    expect(logged.join("\n")).toContain("57014");
    // Readable again: quiet at 23:00, so not sent; a push at 07:00 comes through.
    failing.clear();
    await tick("2026-12-05T14:00:30Z");
    expect(sent()).toEqual([]);
    expect(tables.scheduled_notifications[0].processed).toBe(true);
    timer();
    await tick("2026-12-05T22:00:00Z");
    expect(sent()).toHaveLength(1);
  });
});

test.describe("the board's hints", () => {
  const task = (due: string) => void (tables.todos = [
    { id: "t1", family_id: FAMILY, title: "Bins", completed: false, due_date: due, person_id: null, deleted_at: null },
  ]);
  const overdue = async (now: string) => {
    const signals = await collectSignals(FAMILY, { now: new Date(now) });
    return evaluate(signals, RULES).some((i) => i.ruleId === "overdue-tasks");
  };

  test("a task is overdue from the family's midnight, not the server's", async () => {
    zone("America/Los_Angeles");
    task("2026-12-04");
    expect(await overdue("2026-12-05T07:59:00Z")).toBe(false); // 23:59 on the 4th there
    expect(await overdue("2026-12-05T08:01:00Z")).toBe(true); // 00:01 on the 5th
    tables.settings = [];
    zone("Pacific/Auckland");
    expect(await overdue("2026-12-04T10:59:00Z")).toBe(false);
    expect(await overdue("2026-12-04T11:01:00Z")).toBe(true);
  });

  test("a family without a zone is on the server's clock", async () => {
    const tz = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      expect((await collectSignals(FAMILY, { now: new Date("2026-12-05T08:00:00Z") })).timeZone).toBe("America/New_York");
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  const hint = (rule: string, key: string): Row => ({ id: key, family_id: FAMILY, rule_id: rule, item_key: key, state: "active", snoozed_until: null, resolved_at: null });
  const open = () => (tables.attention_items ?? []).filter((i) => (i.resolved_at ?? null) === null).map((i) => i.rule_id).sort();

  for (const [table, kept] of [["todos", "overdue-tasks"], ["events", "leave-soon"], ["calendars", "leave-soon"], ["shopping_items", "shopping-before-the-weekend"]]) {
    test(`${table} unreadable: ${kept} stays, a hint from another source still resolves`, async () => {
      zone("Europe/Berlin");
      tables.calendars = [{ id: "cal", family_id: FAMILY }];
      tables.attention_items = [hint(kept, "old-hint"), hint("birthday-today", "yesterdays-birthday")];
      failing.add(table);
      await runAttentionForFamily(FAMILY, { now: new Date("2026-12-05T10:00:00Z") });
      expect(open()).toEqual([kept]);
      failing.clear();
      // Readable again, and nothing there: now it is over.
      await runAttentionForFamily(FAMILY, { now: new Date("2026-12-05T10:05:00Z") });
      expect(open()).toEqual([]);
    });
  }

  // The day before is over in Auckland but not on the server; in New York it is the other way round.
  for (const [timeZone, now, open_] of [
    ["Pacific/Auckland", "2026-12-04T12:00:00Z", ["overdue-tasks"]],
    ["America/New_York", "2026-12-05T01:00:00Z", []],
  ] as const) {
    test(`settings unreadable: the board of a family in ${timeZone} stays as it is`, async () => {
      const tz = process.env.TZ;
      process.env.TZ = "Europe/Berlin";
      try {
        zone(timeZone);
        task("2026-12-04");
        await runAttentionForFamily(FAMILY, { now: new Date(now) });
        expect(open()).toEqual(open_);
        failing.add("settings");
        await expect(runAttentionForFamily(FAMILY, { now: new Date(now) })).rejects.toThrow("time zone");
        expect(open()).toEqual(open_);
      } finally {
        if (tz === undefined) delete process.env.TZ;
        else process.env.TZ = tz;
      }
    });
  }

  test("every rule declares the tables it reads", () => {
    const SOURCES = ["events", "todos", "lessons", "meals", "birthdays", "shoppingItemCount", "holidayRegion"];
    for (const rule of RULES) {
      const code = rule.evaluate.toString();
      expect([...(rule.reads ?? [])].sort(), rule.id).toEqual(SOURCES.filter((s) => new RegExp(`signals\\.${s}\\b`).test(code)).sort());
    }
  });
});

test("a push service that accepts the connection and never answers fails the send instead of holding up the next", async () => {
  const sockets: Socket[] = [];
  const silent = createServer((s) => void sockets.push(s.on("error", () => {})));
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  try {
    const result = await Promise.race([
      sendPushNotification({
        id: "s", device_id: "d", family_id: FAMILY, is_active: true,
        endpoint: `https://127.0.0.1:${(silent.address() as AddressInfo).port}/push`,
        p256dh_key: keys.getPublicKey("base64url"), auth_key: randomBytes(16).toString("base64url"),
      }, { title: "Timer", body: "" }),
      new Promise((resolve) => setTimeout(resolve, 30_000, "still waiting")),
    ]);
    expect(sockets.length).toBeGreaterThan(0);
    // Failed, and the subscription kept: a silent service says nothing about the device.
    expect(result).toMatchObject({ success: false, shouldDeactivate: false });
  } finally {
    for (const s of sockets) s.destroy();
    silent.close();
  }
});

test("an answer that trickles in, or breaks off half way, ends the send too", async () => {
  test.setTimeout(60_000);
  const dir = mkdtempSync(join(tmpdir(), "push-tls-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  const answered: string[] = [];
  const closed: string[] = [];
  const drips: ReturnType<typeof setInterval>[] = [];
  const service = createHttpsServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (req, res) => {
    const path = req.url!;
    answered.push(path);
    res.on("error", () => {});
    res.on("close", () => closed.push(path));
    if (path === "/ok") return void res.writeHead(201).end();
    res.writeHead(201, { "content-length": "100000" });
    res.write("x");
    if (path === "/drip") drips.push(setInterval(() => res.write("x"), 500));
    else setTimeout(() => res.destroy(), 200);
  });
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  const send = (path: string) =>
    Promise.race([
      sendPushNotification({
        id: "s", device_id: "d", family_id: FAMILY, is_active: true,
        endpoint: `https://127.0.0.1:${(service.address() as AddressInfo).port}${path}`,
        p256dh_key: keys.getPublicKey("base64url"), auth_key: randomBytes(16).toString("base64url"),
      }, { title: "Timer", body: "" }),
      new Promise((resolve) => setTimeout(resolve, 25_000, "still waiting")),
    ]);
  // The stand-in signs its own certificate: trusted for this test, put back below.
  const trusted = getCACertificates("default");
  setDefaultCACertificates([...trusted, readFileSync(join(dir, "cert.pem"), "utf8")]);
  try {
    const [ok, drip, cut] = await Promise.all([send("/ok"), send("/drip"), send("/cut")]);
    expect([...answered].sort()).toEqual(["/cut", "/drip", "/ok"]);
    expect(ok).toMatchObject({ success: true });
    expect(drip).toMatchObject({ success: false, shouldDeactivate: false });
    expect(cut).toMatchObject({ success: false, shouldDeactivate: false });
    // Hung up, not just no longer waited for.
    await expect.poll(() => closed).toContain("/drip");
  } finally {
    setDefaultCACertificates(trusted);
    drips.forEach(clearInterval);
    service.closeAllConnections();
    service.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.describe("the error log", () => {
  test("names a database error's code and message, never its details", async () => {
    await logApiError("timers", DB_ERROR, "k1");
    expect(logged).toEqual(["[k1] timers: 57014: canceling statement due to statement timeout"]);
  });

  test("other errors read as before", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
    expect(errorText(null)).toBe("null");
    // A request that never reached the database has an empty code.
    expect(errorText({ code: "", message: "TypeError: fetch failed" })).toBe("TypeError: fetch failed");
  });
});
