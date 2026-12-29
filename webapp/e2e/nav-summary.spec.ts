import { test, expect } from "@playwright/test";
import { createElement, type ReactNode } from "react";
import { QueryClientProvider, environmentManager, useMutation, type QueryClient } from "@tanstack/react-query";
import { NextRequest } from "next/server";
import { AppQueryClient } from "../src/lib/app-query-client";
import type { NavSummary } from "../src/lib/nav-summary";
import { useFamilyStore } from "../src/stores/family-store";
import { useRealtimeStatusStore } from "../src/stores/realtime-status-store";
import type { Device, Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";
import { act } from "react";
import { STUB_FAMILY, installRouteDbStub, routeDbAnswer, stubCookie } from "./helpers/route-db-stub";

/**
 * The navigation on one small answer instead of thirteen lists, and lists a
 * running change feed keeps fresh are not read again on every page (#908).
 * Each with the other half: what changes is shown.
 */
const FAMILY = "fam-nav-summary";
const NOTHING: NavSummary = {
  subjects: 0, schedules: 0, creatures: 0, tickers: 0, vehicles: 0, mediaPlayers: 0, pocketMoneyAccounts: 0,
  pendingWithdrawals: 0, pendingRedemptions: 0, openTasks: 0, repeatingTasks: [], birthdays: [], members: [],
};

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
let summary: NavSummary;
/** GET /api/nav-summary answers 500. */
let broken = false;
let notes: unknown[];
/** Added to the clock. */
let later = 0;
const realNow = Date.now;
const realFetch = globalThis.fetch;
const g = globalThis as { EventSource?: unknown };
const realSource = g.EventSource;

test.describe("in the browser", () => {
  test.beforeEach(async () => {
    requests = [];
    summary = { ...NOTHING };
    notes = [];
    later = 0;
    broken = false;
    Date.now = () => realNow() + later;
    g.EventSource = FakeEventSource;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family, device: { id: "d", family_id: FAMILY } as Device });
    useRealtimeStatusStore.setState({ status: "connecting" });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
      requests.push(url.pathname);
      if (broken && url.pathname === "/api/nav-summary") return new Response("{}", { status: 500 });
      const body =
        url.pathname === "/api/nav-summary" ? summary
        : url.pathname === "/rest/v1/notes" ? notes
        : url.pathname === "/api/session/token" ? { token: "t", expiresAt: "2999-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z", expiresIn: 3600 }
        : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    dom = await domRender();
    environmentManager.setIsServer(() => false);
    client = new AppQueryClient(() => {}, () => {});
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  });

  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    Date.now = realNow;
    globalThis.fetch = realFetch;
    g.EventSource = realSource;
    useFamilyStore.setState({ family: null, device: null });
    useRealtimeStatusStore.setState({ status: "connecting" });
  });

  const show = (node: ReactNode) => dom.render(createElement(QueryClientProvider, { client }, node));
  const text = () => dom.document.body.textContent ?? "";
  const count = (path: string) => requests.filter((r) => r === path).length;
  const until = async (ready: () => boolean, ms = 2_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 20) await dom.wait(20);
    return ready();
  };
  const hooks = () => ({
    ...(require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime")),
    ...(require("../src/hooks/use-nav-summary") as typeof import("../src/hooks/use-nav-summary")),
    ...(require("../src/hooks/use-nav-badges") as typeof import("../src/hooks/use-nav-badges")),
    ...(require("../src/hooks/use-visible-nav-items") as typeof import("../src/hooks/use-visible-nav-items")),
    ...(require("../src/hooks/use-queries") as typeof import("../src/hooks/use-queries")),
  });

  /** The navigation of a page, and the notes when that page shows them. */
  function App({ view }: { view: "home" | "notes" }) {
    const { useRealtime, useNavSummaryAfterSaves } = hooks();
    useRealtime();
    useNavSummaryAfterSaves();
    return createElement("p", null, createElement(Nav), view === "notes" ? createElement(Notes) : null, createElement(Save));
  }
  function Nav() {
    const { useNavBadges, useVisibleNavItems } = hooks();
    const badges = useNavBadges();
    const pages = useVisibleNavItems().map((item) => `${item.href}${badges[item.href] ? `(${badges[item.href]})` : ""}`);
    return createElement("i", null, `${pages.join(" ")} `);
  }
  function Notes() {
    return createElement("b", null, `notes:${(hooks().useNotes().data ?? []).length}`);
  }
  function Save() {
    const { mutate } = useMutation({ mutationFn: async () => null });
    return createElement("button", { onClick: () => mutate() });
  }
  const connect = async () => {
    await FakeEventSource.last.open();
    await FakeEventSource.last.send("recent", { coversMs: 86_400_000, tables: {} });
  };

  test("one request says which pages there are and the numbers on them; no list is read for it", async () => {
    summary = {
      ...NOTHING,
      subjects: 3, creatures: 1, tickers: 2, pocketMoneyAccounts: 1, pendingWithdrawals: 2, pendingRedemptions: 1, openTasks: 4,
      // Due today, and not again before next week.
      repeatingTasks: [{ recurrence: "daily" }, { recurrence: "weekly", last_completed: new Date(realNow()).toISOString() }],
      members: [{ id: "m", name: "Mia", birth_date: `2015${new Date().toLocaleDateString("sv").slice(4)}` }],
    };
    await show(createElement(App, { view: "home" }));
    expect(await until(() => text().includes("/todos(5)"))).toBe(true);
    for (const entry of ["/schedule", "/stonks", "/pocket-money(2)", "/rewards(1)", "/birthdays(1)"]) expect(text()).toContain(entry);
    expect(text()).not.toContain("/vehicles");
    expect(count("/api/nav-summary")).toBe(1);
    const lists = /todos|birthdays|people|subjects|schedules|creatures|tickers|vehicles|media-players|pocket-money|redemptions/;
    expect(requests.filter((path) => lists.test(path))).toEqual([]);
  });

  test("a page appears with its first content, and a count nobody could read hides none", async () => {
    await show(createElement(App, { view: "home" }));
    expect(await until(() => text().includes("/todos") && !text().includes("/schedule"))).toBe(true);
    await connect();
    summary = { ...summary, creatures: 1, schedules: 1, openTasks: 3 };
    await FakeEventSource.last.send("change", { table: "creatures", eventType: "INSERT", new: {}, old: {} });
    expect(await until(() => text().includes("/rewards") && text().includes("/schedule"))).toBe(true);
    summary = { ...summary, creatures: null, schedules: null, openTasks: null };
    await FakeEventSource.last.send("change", { table: "subjects", eventType: "UPDATE", new: {}, old: {} });
    expect(await until(() => count("/api/nav-summary") === 3)).toBe(true);
    await dom.wait(50);
    for (const entry of ["/schedule", "/rewards", "/todos(3)"]) expect(text()).toContain(entry);
  });

  test("a timetable that has never been read is shown, as while it loads", async () => {
    summary = { ...NOTHING, subjects: null };
    await show(createElement(App, { view: "home" }));
    await until(() => count("/api/nav-summary") === 1);
    await dom.wait(100);
    expect(text()).toContain("/schedule");
  });

  test("the first request failing as a whole hides no timetable, and is made again soon", async () => {
    summary = { ...NOTHING, subjects: 3, vehicles: 1 };
    broken = true;
    await show(createElement(App, { view: "home" }));
    // The live updates themselves are fine: the poll alone would come after five minutes.
    await connect();
    await until(() => count("/api/nav-summary") >= 1);
    await dom.wait(100);
    expect(text()).toContain("/schedule");
    broken = false;
    expect(await until(() => text().includes("/vehicles"), 12_000)).toBe(true);
    expect(text()).toContain("/schedule");
    // Read: from here on it is as rare as ever.
    const asked = count("/api/nav-summary");
    await dom.wait(6_000);
    expect(count("/api/nav-summary")).toBe(asked);
  });

  test("something saved here shows in the navigation without the change feed too", async () => {
    await show(createElement(App, { view: "home" }));
    await until(() => count("/api/nav-summary") === 1);
    summary = { ...summary, openTasks: 7 };
    await act(async () => dom.document.querySelector("button")!.click());
    expect(await until(() => text().includes("/todos(7)"))).toBe(true);
    // With the feed, the change announces itself: not asked for twice.
    await connect();
    await dom.wait(50);
    requests = [];
    await act(async () => dom.document.querySelector("button")!.click());
    await dom.wait(100);
    expect(count("/api/nav-summary")).toBe(0);
  });

  test("a page opened again after two minutes shows what is there, and asks only without a running feed", async () => {
    await show(createElement(App, { view: "notes" }));
    await until(() => count("/rest/v1/notes") === 1);
    await connect();
    await show(createElement(App, { view: "home" }));
    later += 120_000;
    await FakeEventSource.last.send("ping");
    await show(createElement(App, { view: "notes" }));
    await dom.wait(100);
    expect(count("/rest/v1/notes")).toBe(1);

    // The server has lost its database connection: nothing arrives, so everything older than a minute is asked for.
    await FakeEventSource.last.send("down");
    await show(createElement(App, { view: "home" }));
    await show(createElement(App, { view: "notes" }));
    expect(await until(() => count("/rest/v1/notes") === 2)).toBe(true);
  });

  /** Whether this screen takes the feed for running: a save is not followed by a read, nor are notes 102 s old. */
  const reliesOnFeed = async () => {
    await show(createElement(App, { view: "home" }));
    await dom.wait(50);
    requests = [];
    await act(async () => dom.document.querySelector("button")!.click());
    await dom.wait(100);
    const afterSave = count("/api/nav-summary");
    later += 102_000;
    await FakeEventSource.last.send("ping");
    await show(createElement(App, { view: "notes" }));
    await dom.wait(100);
    expect(count("/rest/v1/notes"), "a save and an old list go by the same rule").toBe(afterSave);
    return afterSave === 0;
  };

  test("a stream on a server that hears nothing is not relied on, however long it is open, until the server says it is back", async () => {
    await show(createElement(App, { view: "notes" }));
    await until(() => count("/rest/v1/notes") === 1);
    await FakeEventSource.last.open();
    await FakeEventSource.last.send("down");
    // Past the moment at which the page stops waiting for `recent`.
    await dom.wait(2_500);
    expect(await reliesOnFeed()).toBe(false);
    await FakeEventSource.last.send("resync");
    await dom.wait(400);
    expect(await reliesOnFeed()).toBe(true);
  });

  test("an open stream alone does not show that the server hears the changes: not the first, not a later one", async () => {
    await show(createElement(App, { view: "notes" }));
    await until(() => count("/rest/v1/notes") === 1);
    // The server is still connecting to its database: neither `down` nor `recent`.
    await FakeEventSource.last.open();
    await dom.wait(2_500);
    expect(await reliesOnFeed()).toBe(false);
    await FakeEventSource.last.send("resync");
    await dom.wait(400);
    expect(await reliesOnFeed()).toBe(true);

    await act(async () => FakeEventSource.last.onerror?.());
    await FakeEventSource.last.open();
    await dom.wait(400);
    expect(await reliesOnFeed()).toBe(false);
    await FakeEventSource.last.send("recent", { coversMs: 100, tables: {} });
    expect(await reliesOnFeed()).toBe(true);
  });

  test("a change made while the page was not open is there when it opens", async () => {
    await show(createElement(App, { view: "notes" }));
    await until(() => count("/rest/v1/notes") === 1);
    await connect();
    await show(createElement(App, { view: "home" }));
    notes = [{ id: "n" }];
    await FakeEventSource.last.send("change", { table: "notes", eventType: "INSERT", new: { id: "n" }, old: {} });
    await dom.wait(400);
    await show(createElement(App, { view: "notes" }));
    expect(await until(() => text().includes("notes:1"))).toBe(true);
  });

  test("a phone that slept does not rely on a stream that only looks open", async () => {
    await show(createElement(App, { view: "notes" }));
    await until(() => count("/rest/v1/notes") === 1);
    await connect();
    await show(createElement(App, { view: "home" }));
    // Two minutes without one of the server's pings.
    later += 120_000;
    expect(useRealtimeStatusStore.getState().status).toBe("connected");
    notes = [{ id: "n" }];
    await show(createElement(App, { view: "notes" }));
    expect(await until(() => text().includes("notes:1"))).toBe(true);
  });
});

test.describe("GET /api/nav-summary", () => {
  installRouteDbStub();
  /** What the database answers for a table: a count, or null for an error. */
  let tables: Record<string, number | null>;
  let asked: string[];
  const get = async (cookie?: string) => {
    const { GET } = require("../src/app/api/nav-summary/route") as typeof import("../src/app/api/nav-summary/route");
    return GET(new NextRequest("http://localhost/api/nav-summary", { headers: cookie ? { cookie } : {} }));
  };
  test.beforeEach(() => {
    tables = {};
    asked = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const table = url.pathname.split("/").pop()!;
      if (table !== "device_sessions") asked.push(url.pathname + url.search);
      if (tables[table] === null) return new Response('{"message":"broken"}', { status: 500, headers: { "content-type": "application/json" } });
      if (tables[table] !== undefined) return new Response(null, { status: 200, headers: { "content-range": `*/${tables[table]}` } });
      return routeDbAnswer(input, init) ?? new Response("[]", { status: 200 });
    }) as typeof fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("needs a session, and reads that session's family only", async () => {
    expect((await get()).status).toBe(401);
    expect(asked).toEqual([]);
    tables = { tickers: 2 };
    const answer = await get(stubCookie);
    expect(answer.status).toBe(200);
    expect(((await answer.json()) as NavSummary).tickers).toBe(2);
    expect(asked).toHaveLength(12);
    for (const query of asked) expect(query).toContain(`family_id=eq.${STUB_FAMILY}`);
  });

  test("a table that cannot be read is unknown, not empty, and the others are still answered", async () => {
    tables = { tickers: null, vehicles: 1 };
    const body = (await (await get(stubCookie)).json()) as NavSummary;
    expect(body.tickers).toBeNull();
    expect(body.birthdays).toEqual([]);
    expect(body.vehicles).toBe(1);
  });
});
