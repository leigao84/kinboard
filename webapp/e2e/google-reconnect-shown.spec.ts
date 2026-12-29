import { test, expect } from "@playwright/test";
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { useFamilyStore } from "../src/stores/family-store";
import { SETTINGS_KEYS } from "../src/lib/settings-keys";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";

/*
  The server notes a lost Google connection when the calendar list or a saved
  event runs into it. The screen had read the status before that, and went on
  saying "Connected" above an empty list.
*/

const FAMILY = "fam-google-reconnect";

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
  change(key: string) {
    return act(async () =>
      this.listeners.get("change")?.({
        data: JSON.stringify({ table: "settings", eventType: "UPDATE", new: { family_id: FAMILY, key }, old: {} }),
      }),
    );
  }
}

test.describe("a lost Google connection shows on the open screen", () => {
  let dom: DomRender;
  let client: QueryClient;
  let needsReauth: boolean;
  let listWorks: boolean;
  let reads: { status: number; list: number };
  const realFetch = globalThis.fetch;
  const g = globalThis as { EventSource?: unknown };
  const realSource = g.EventSource;

  test.beforeEach(async () => {
    needsReauth = false;
    listWorks = true;
    reads = { status: 0, list: 0 };
    g.EventSource = FakeEventSource;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    globalThis.fetch = (async (input: string) => {
      const url = new URL(String(input), "http://x");
      if (url.pathname === "/api/google/calendars") {
        reads.list++;
        if (listWorks) return Response.json({ calendars: [] });
        needsReauth = true; // stored by the route before it answers
        return Response.json({ error: "Google Calendar not connected" }, { status: 401 });
      }
      if (url.searchParams.get("key") === SETTINGS_KEYS.googleCalendar) {
        reads.status++;
        return Response.json({ value: { access_token: "set", needs_reauth: needsReauth } });
      }
      return Response.json({ value: null });
    }) as typeof fetch;
    dom = await domRender();
    environmentManager.setIsServer(() => false);
    // The app's own staleTime: nothing reads the status again by itself.
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  });
  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    globalThis.fetch = realFetch;
    g.EventSource = realSource;
    useFamilyStore.setState({ family: null });
  });

  const text = () => dom.document.body.textContent;
  const until = async (ready: () => boolean, ms = 3_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 25) await dom.wait(25);
  };

  async function mount(live: boolean) {
    const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
    const { useGoogleCalendarStatus, useGoogleCalendars } =
      require("../src/hooks/use-google-calendar") as typeof import("../src/hooks/use-google-calendar");
    // As Settings → Google Calendar: the list waits for the status.
    function Screen() {
      useRealtime({ enabled: live });
      const { data: status } = useGoogleCalendarStatus();
      useGoogleCalendars(!!status?.access_token);
      if (!status) return "loading";
      return status.needs_reauth ? "reconnect" : "connected";
    }
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Screen)));
    await until(() => reads.list > 0);
    await dom.wait(50);
  }

  test("the calendar list finds it: the status is read once more, without live updates", async () => {
    listWorks = false;
    await mount(false);
    await until(() => text() === "reconnect");
    expect(text()).toBe("reconnect");
    await dom.wait(200);
    expect(reads).toEqual({ status: 2, list: 1 });
  });

  test("something else finds it, such as a saved event: the live update brings it", async () => {
    await mount(true);
    expect(text()).toBe("connected");
    needsReauth = true;
    const before = { ...reads };
    await FakeEventSource.last.change(SETTINGS_KEYS.cameras);
    await dom.wait(300);
    expect(reads).toEqual(before);
    await FakeEventSource.last.change(SETTINGS_KEYS.googleCalendar);
    await until(() => text() === "reconnect");
    expect(text()).toBe("reconnect");
    expect(reads.list).toBe(before.list);
  });
});
