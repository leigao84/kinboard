import { test, expect } from "@playwright/test";
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { useFamilyStore } from "../src/stores/family-store";
import { useRealtimeStatusStore } from "../src/stores/realtime-status-store";
import type { Device, Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * How much an open screen asks for (#908). While live updates run, a change
 * arrives by itself and the polls are only a slow backstop; a page's first
 * live connection reads again what changed while it was loading instead of
 * everything; and the settings of a page are one request. Each of these must
 * still let a change through, which is what the other half of the tests hold.
 */

const FAMILY = "fam-live-traffic";
const DEVICE = "dev-live-traffic";
/** Every interval of the app runs this many times as fast. */
const SPEED = 100;

class FakeEventSource {
  static last: FakeEventSource;
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, (event: unknown) => void>();
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, listener);
  }
  close() {}
  open = () => act(async () => this.onopen?.());
  send = (type: string, data: unknown = {}) => act(async () => this.listeners.get(type)?.({ data: JSON.stringify(data) }));
}

let dom: DomRender;
let client: QueryClient;
let requests: string[];
/** What the server would answer, by path. */
let server: Record<string, unknown>;
let settings: Record<string, unknown>;
/** Paths that answer 500. */
let broken: Set<string>;
const realFetch = globalThis.fetch;
const realSetInterval = globalThis.setInterval;
const g = globalThis as { EventSource?: unknown };
const realSource = g.EventSource;

test.beforeEach(async () => {
  requests = [];
  settings = {};
  broken = new Set();
  server = {
    "/api/messages": { messages: [] },
    "/api/timers": { timers: [] },
    "/api/assistant-actions": { requests: [] },
    "/api/camera-takeover": { takeover: null },
    "/api/presence": { detected: false, lastSeen: 1, stale: false },
    "/api/session/token": { token: "t", expiresAt: "2999-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z", expiresIn: 3600 },
  };
  g.EventSource = FakeEventSource;
  useFamilyStore.setState({
    family: { id: FAMILY, name: "Test" } as Family,
    device: { id: DEVICE, family_id: FAMILY, is_kiosk: true, has_presence_sensor: true } as Device,
  });
  useRealtimeStatusStore.setState({ status: "connecting" });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
    requests.push(url.pathname + url.search);
    if (broken.has(url.pathname)) return new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
    let body = server[url.pathname] ?? [];
    if (url.pathname === "/rest/v1/settings") {
      const wanted = /^(?:eq\.|in\.\()(.*?)\)?$/.exec(url.searchParams.get("key") ?? "")![1].split(",").map((k) => k.replaceAll('"', ""));
      body = wanted.filter((key) => key in settings).map((key) => ({ key, value: settings[key] }));
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  globalThis.setInterval = ((callback: () => void, ms?: number) => realSetInterval(callback, (ms ?? 0) / SPEED)) as typeof setInterval;
  dom = await domRender();
  environmentManager.setIsServer(() => false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
});

test.afterEach(async () => {
  await dom.render(null);
  dom.close();
  client.clear();
  environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
  globalThis.fetch = realFetch;
  globalThis.setInterval = realSetInterval;
  g.EventSource = realSource;
  useFamilyStore.setState({ family: null, device: null });
  useRealtimeStatusStore.setState({ status: "connecting" });
});

const show = (node: ReactNode) => dom.render(createElement(QueryClientProvider, { client }, node));
const count = (path: string) => requests.filter((r) => r.startsWith(path)).length;
const until = async (ready: () => boolean, ms = 3_000) => {
  for (let waited = 0; !ready() && waited < ms; waited += 20) await dom.wait(20);
  return ready();
};

/** What a wall screen keeps asking for, whatever page it shows. */
async function wallScreen() {
  const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
  const { useMessages } = require("../src/hooks/use-messages") as typeof import("../src/hooks/use-messages");
  const { useTimers } = require("../src/hooks/use-timers") as typeof import("../src/hooks/use-timers");
  const { usePendingAssistantActions } = require("../src/hooks/use-assistant-actions") as typeof import("../src/hooks/use-assistant-actions");
  const { useCameraTakeover } = require("../src/hooks/use-camera-takeover") as typeof import("../src/hooks/use-camera-takeover");
  const { usePresence } = require("../src/hooks/use-presence") as typeof import("../src/hooks/use-presence");
  function Screen() {
    useRealtime();
    const messages = useMessages().data ?? [];
    useTimers();
    usePendingAssistantActions();
    useCameraTakeover();
    const presence = usePresence();
    return createElement("p", null, `${messages.map((m) => m.body).join()}|${presence.detected ? "somebody" : "nobody"}`);
  }
  await show(createElement(Screen));
}
const text = () => dom.document.body.textContent ?? "";
const POLLED = ["/api/messages", "/api/timers", "/api/assistant-actions", "/api/camera-takeover", "/api/presence"];
/** Requests for each polled path during two minutes of a wall screen's life. */
async function twoMinutes(): Promise<number[]> {
  requests = [];
  await dom.wait(120_000 / SPEED + 60);
  return POLLED.map(count);
}
/** The first live connection, on a server where nothing changed lately. */
async function connect() {
  await FakeEventSource.last.open();
  await FakeEventSource.last.send("recent", { coversMs: 86_400_000, tables: {} });
}

test.describe("a wall screen with live updates", () => {
  test("asks rarely while they run, and often again as soon as they do not", async () => {
    await wallScreen();
    await connect();
    const live = await twoMinutes();
    // Slow, never off: each of them asked at least once, four of them at most every 30 s.
    expect(Math.min(...live)).toBeGreaterThanOrEqual(1);
    expect(live[0] + live[1] + live[2] + live[3]).toBeLessThanOrEqual(8);
    expect(live[4]).toBeLessThanOrEqual(8);

    await FakeEventSource.last.send("down");
    const down = await twoMinutes();
    // 10 s for a door request and a doorbell, 30 s for messages and timers, 3 s for the sensor.
    expect(down[0]).toBeGreaterThanOrEqual(3);
    expect(down[1]).toBeGreaterThanOrEqual(3);
    expect(down[2]).toBeGreaterThanOrEqual(8);
    expect(down[3]).toBeGreaterThanOrEqual(8);
    expect(down[4]).toBeGreaterThanOrEqual(20);
  });

  test("shows a message at once when it is announced", async () => {
    await wallScreen();
    await connect();
    server["/api/messages"] = { messages: [{ id: "m", body: "Dinner!" }] };
    await FakeEventSource.last.send("change", { table: "messages", eventType: "INSERT", new: { id: "m" }, old: {} });
    // Well before the backstop's two minutes.
    expect(await until(() => text().startsWith("Dinner!"), 700)).toBe(true);
  });

  test("shows a message nobody announced too, though the stream looks fine", async () => {
    await wallScreen();
    await connect();
    server["/api/messages"] = { messages: [{ id: "m", body: "Dinner!" }] };
    expect(await until(() => text().startsWith("Dinner!"))).toBe(true);
  });

  test("notices somebody walking up as soon as the server says so, and without being told as well", async () => {
    await wallScreen();
    await connect();
    await until(() => count("/api/presence") > 0);
    server["/api/presence"] = { detected: true, lastSeen: 2, stale: false };
    await FakeEventSource.last.send("presence");
    expect(text()).toContain("somebody");
    // The way back is not announced.
    server["/api/presence"] = { detected: false, lastSeen: 3, stale: false };
    expect(await until(() => text().includes("nobody"), 1_000)).toBe(true);
  });
});

test("a setting a wall screen must not miss is asked for every few minutes, and every minute while live updates are down", async () => {
  const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
  const { useSetting } = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
  const Screen = () => {
    useRealtime();
    return createElement("p", null, useSetting<string>("festivals", "default", { backstop: true }).data);
  };
  const minutes = (n: number) => dom.wait((n * 60_000) / SPEED);
  const reads = () => count("/rest/v1/settings");
  await show(createElement(Screen));
  expect(await until(() => text() === "default")).toBe(true);
  await connect();
  requests = [];
  await minutes(2.5);
  expect(reads()).toBeLessThanOrEqual(1);
  // Slow, never off: a change nobody announced is seen all the same.
  settings.festivals = "changed";
  expect(await until(() => text() === "changed", (6 * 60_000) / SPEED)).toBe(true);

  await FakeEventSource.last.send("down");
  requests = [];
  await minutes(4.5);
  expect(reads()).toBeGreaterThanOrEqual(3);
  expect(reads()).toBeLessThanOrEqual(5);
});

/** Three settings and the task list, as widgets on one page read them. */
async function page() {
  const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
  const { useSetting, useNotes } = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
  const Setting = ({ name }: { name: string }) => createElement("i", null, `${name}=${useSetting<string>(name, "default").data};`);
  const Notes = () => (useNotes(), null);
  function Screen() {
    useRealtime();
    return createElement("p", null, createElement(Notes), ...["one", "two", "three"].map((name) => createElement(Setting, { name, key: name })));
  }
  await show(createElement(Screen));
  await until(() => text().includes("one=") && !text().includes("undefined") && count("/rest/v1/notes") === 1);
  await dom.wait(30);
}

test.describe("a page's settings", () => {
  test("are one request, each with its own value or its own default", async () => {
    settings = { one: "1", three: "3" };
    await page();
    expect(text()).toBe("one=1;two=default;three=3;");
    expect(count("/rest/v1/settings")).toBe(1);
  });

  test("the time zone does not wait for the others: it is asked for first, on its own", async () => {
    settings = { timezone: "Europe/Berlin" };
    const { useSetting } = require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries");
    const Setting = ({ name }: { name: string }) => createElement("i", null, `${name}=${useSetting<string>(name, "default").data};`);
    await show(createElement("p", null, ...["one", "timezone", "two"].map((name) => createElement(Setting, { name, key: name }))));
    expect(await until(() => text() === "one=default;timezone=Europe/Berlin;two=default;")).toBe(true);
    const asked = requests.filter((r) => r.startsWith("/rest/v1/settings")).map((r) => new URL(r, "http://x").searchParams.get("key"));
    expect(asked).toEqual(["eq.timezone", "in.(one,two)"]);
  });

  test("a change to one setting reads that one again and leaves the others", async () => {
    settings = { one: "1", three: "3" };
    await page();
    await connect();
    await dom.wait(400);
    requests = [];
    settings.one = "changed";
    await FakeEventSource.last.send("change", { table: "settings", eventType: "UPDATE", new: { key: "one" }, old: {} });
    expect(await until(() => text().includes("one=changed"), 1_500)).toBe(true);
    const asked = requests.filter((r) => r.startsWith("/rest/v1/settings"));
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toMatch(/two|three/);
  });

  test("a deleted setting, whose change does not say which, reads them all again", async () => {
    settings = { one: "1", three: "3" };
    await page();
    await connect();
    delete settings.three;
    await FakeEventSource.last.send("change", { table: "settings", eventType: "DELETE", new: {}, old: { id: "x" } });
    expect(await until(() => text().includes("three=default"), 1_500)).toBe(true);
  });
});

test.describe("a page's first live connection", () => {
  test("reads nothing again when nothing changed while the page was loading", async () => {
    await page();
    requests = [];
    await FakeEventSource.last.open();
    // An hour ago is long before this page: known, and of no interest.
    await FakeEventSource.last.send("recent", { coversMs: 86_400_000, tables: { notes: 86_000_000 } });
    await dom.wait(2_600);
    expect(requests.filter((r) => r.startsWith("/rest/v1/"))).toEqual([]);
  });

  test("reads the one table again that changed meanwhile, and only that", async () => {
    await page();
    requests = [];
    await FakeEventSource.last.open();
    await FakeEventSource.last.send("recent", { coversMs: 86_400_000, tables: { notes: 1_500 } });
    await until(() => count("/rest/v1/notes") > 0);
    await dom.wait(400);
    expect(count("/rest/v1/notes")).toBe(1);
    expect(count("/rest/v1/settings")).toBe(0);
  });

  test("reads again what failed before it, though nothing changed", async () => {
    settings = { one: "1" };
    broken.add("/rest/v1/settings");
    await page();
    expect(text()).toContain("one=undefined");
    broken.clear();
    requests = [];
    await connect();
    expect(await until(() => text().includes("one=1"), 1_500)).toBe(true);
    expect(count("/rest/v1/notes"), "what was read well is left alone").toBe(0);
  });

  for (const [why, recent] of [
    ["cannot look back as far as the page began", { coversMs: 200, tables: {} }],
    ["says nothing about it", null],
  ] as const) {
    test(`reads everything again when the server ${why}`, async () => {
      await page();
      requests = [];
      await FakeEventSource.last.open();
      if (recent) await FakeEventSource.last.send("recent", recent);
      expect(await until(() => count("/rest/v1/notes") === 1 && count("/rest/v1/settings") === 1)).toBe(true);
    });
  }

  test("every later connection reads everything again, whatever the server says", async () => {
    await page();
    await connect();
    await dom.wait(100);
    requests = [];
    await FakeEventSource.last.open();
    await FakeEventSource.last.send("recent", { coversMs: 86_400_000, tables: {} });
    expect(await until(() => count("/rest/v1/notes") === 1 && count("/rest/v1/settings") === 1)).toBe(true);
  });
});

test("points are one row a child, read again when points change and not at every task", async () => {
  const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
  const { useTodoPoints } = require("../src/hooks/use-todo-points") as typeof import("../src/hooks/use-todo-points");
  const Screen = () => (useRealtime(), createElement("p", null, `${(useTodoPoints().data ?? []).map((p) => p.points)}`));
  server["/rest/v1/todo_point_totals"] = [{ person_id: "kid", points: 40 }];
  await show(createElement(Screen));
  expect(await until(() => text() === "40")).toBe(true);
  await connect();
  requests = [];
  await FakeEventSource.last.send("change", { table: "todos", eventType: "UPDATE", new: { id: "t" }, old: { id: "t" } });
  await dom.wait(600);
  expect(count("/rest/v1/todo_point")).toBe(0);
  server["/rest/v1/todo_point_totals"] = [{ person_id: "kid", points: 45 }];
  await FakeEventSource.last.send("change", { table: "todo_point_awards", eventType: "INSERT", new: { id: "a" }, old: {} });
  expect(await until(() => text() === "45", 1_500)).toBe(true);
});
