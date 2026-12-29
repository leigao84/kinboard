import { test, expect } from "@playwright/test";
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { useFamilyStore } from "../src/stores/family-store";
import { useRealtimeStatusStore } from "../src/stores/realtime-status-store";
import type { HaLiveDelta, HaLivePosition } from "../src/lib/ha/live/messages";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";
import type { HAEntity } from "../src/types/home-assistant";

/**
 * A screen while the server listens to Home Assistant (#907): what changed
 * arrives on the family's stream and is laid over the reading it has, the
 * poll slows down, and nothing is lost between the two.
 */

const FAMILY = "fam-ha-live";
/** A connection of its own for every test, as after every start. */
let LINK = "";
let links = 0;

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
  send(type: string, data: unknown) {
    return act(async () => this.listeners.get(type)?.({ data: JSON.stringify(data) }));
  }
}

const entity = (id: string, state: string): HAEntity => ({
  entity_id: id, domain: id.split(".")[0], name: id, state, attributes: {}, last_changed: "2026-12-29T10:00:00+00:00",
});
const delta = (seq: number, entities: HAEntity[], over: Partial<HaLiveDelta> = {}): HaLiveDelta => ({
  link: LINK, seq, entities, removed: [], at: "2026-12-29T10:00:01Z", ...over,
});

test.describe("Home Assistant's changes on the family's stream", () => {
  let dom: DomRender;
  let client: QueryClient;
  let polls: number;
  let house: HAEntity[];
  let position: HaLivePosition | undefined;
  /** Holds an answer back until it is called. */
  let gate: Promise<void> | null;
  let intervals: number[];
  const realFetch = globalThis.fetch;
  const realSetInterval = globalThis.setInterval;
  const g = globalThis as { EventSource?: unknown };
  const realSource = g.EventSource;

  test.beforeEach(async () => {
    LINK = `link-${++links}`;
    polls = 0;
    house = [entity("light.a", "off"), entity("light.b", "off")];
    position = { link: LINK, seq: 0 };
    gate = null;
    intervals = [];
    g.EventSource = FakeEventSource;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    useRealtimeStatusStore.setState({ status: "connecting", haLive: false });
    globalThis.fetch = (async (input: string) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (!url.startsWith("/api/homeassistant/family-states")) {
        return json({ value: { url: "http://ha.local:8123", access_token: "••••" } });
      }
      polls++;
      const body = { entities: house, fetchedAt: "2026-12-29T10:00:00Z", live: position };
      if (gate) await gate;
      return json(body);
    }) as typeof fetch;
    dom = await domRender();
    environmentManager.setIsServer(() => false);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    client.clear();
    environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
    globalThis.fetch = realFetch;
    globalThis.setInterval = realSetInterval;
    g.EventSource = realSource;
    useFamilyStore.setState({ family: null });
    useRealtimeStatusStore.setState({ status: "connecting", haLive: false });
  });

  const until = async (ready: () => boolean, ms = 3_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 25) await dom.wait(25);
    expect(ready()).toBe(true);
  };
  const shown = () => dom.document.querySelector("pre")?.textContent;

  async function mount() {
    const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
    const { useEntities } = require("../src/hooks/use-ha-states") as typeof import("../src/hooks/use-ha-states");
    function Screen() {
      useRealtime();
      const { entities } = useEntities(["light.a", "light.b", "light.c"]);
      return createElement("pre", null, entities.map((e) => `${e.entity_id}=${e.state}`).join(" "));
    }
    await dom.render(createElement(QueryClientProvider, { client }, createElement(Screen)));
    await until(() => polls > 0);
  }
  async function connect(seq = 0) {
    await act(async () => FakeEventSource.last.onopen?.());
    await FakeEventSource.last.send("recent", { coversMs: 1e9, tables: {} });
    await FakeEventSource.last.send("ha_live", { up: true, link: LINK, seq });
  }

  test("a change is on the screen without a request", async () => {
    await mount();
    await until(() => shown() === "light.a=off light.b=off");
    await connect();
    await dom.wait(400);
    const before = polls;
    await FakeEventSource.last.send("ha", delta(1, [entity("light.a", "on"), entity("light.c", "on")]));
    await until(() => shown() === "light.a=on light.b=off light.c=on");
    await FakeEventSource.last.send("ha", delta(2, [], { removed: ["light.b"] }));
    await until(() => shown() === "light.a=on light.c=on");
    await dom.wait(400);
    expect(polls).toBe(before);
  });

  test("a change that overtakes a reading still on its way is not lost under it", async () => {
    let open = () => {};
    gate = new Promise((r) => (open = r));
    await mount();
    await connect();
    await FakeEventSource.last.send("ha", delta(1, [entity("light.a", "on")]));
    open();
    await until(() => shown() === "light.a=on light.b=off");
  });

  test("a missing message is noticed and everything is read again", async () => {
    await mount();
    await until(() => shown() === "light.a=off light.b=off");
    await connect();
    await FakeEventSource.last.send("ha", delta(1, [entity("light.a", "on")]));
    const before = polls;
    house = [entity("light.a", "on"), entity("light.b", "on"), entity("light.c", "on")];
    position = { link: LINK, seq: 3 };
    await FakeEventSource.last.send("ha", delta(3, [entity("light.c", "on")]));
    await until(() => shown() === "light.a=on light.b=on light.c=on");
    expect(polls).toBe(before + 1);
  });

  test("a reading from before the stream was there is made up for", async () => {
    await mount();
    await until(() => shown() === "light.a=off light.b=off");
    house = [entity("light.a", "on"), entity("light.b", "off")];
    position = { link: LINK, seq: 4 };
    await connect(4);
    await until(() => shown() === "light.a=on light.b=off");
  });

  test("the poll slows down while changes arrive, and is back at once when they stop", async () => {
    globalThis.setInterval = ((callback: () => void, ms?: number) => {
      intervals.push(ms ?? 0);
      return realSetInterval(callback, ms);
    }) as typeof setInterval;
    const { HA_STATES_POLL_MS, HA_STATES_LIVE_POLL_MS } = require("../src/hooks/use-ha-states") as typeof import("../src/hooks/use-ha-states");
    await mount();
    await until(() => shown() === "light.a=off light.b=off");
    expect(intervals).toContain(HA_STATES_POLL_MS);
    await connect();
    await dom.wait(400);
    intervals = [];
    await FakeEventSource.last.send("ha", delta(1, [entity("light.a", "on")]));
    await until(() => shown() === "light.a=on light.b=off");
    expect(intervals).toContain(HA_STATES_LIVE_POLL_MS);
    expect(intervals).not.toContain(HA_STATES_POLL_MS);

    intervals = [];
    const before = polls;
    position = undefined;
    await FakeEventSource.last.send("ha_live", { up: false });
    await until(() => polls > before);
    await dom.wait(50);
    expect(intervals).toContain(HA_STATES_POLL_MS);
  });
});
