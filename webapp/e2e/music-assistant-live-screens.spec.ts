import { test, expect } from "@playwright/test";
import { act, createElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { useFamilyStore } from "../src/stores/family-store";
import { useRealtimeStatusStore } from "../src/stores/realtime-status-store";
import type { Family, MediaPlayer } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";

/**
 * A screen while the server listens to Music Assistant: what the stream says
 * takes the place of the last reading, an open queue is read again when it
 * changed, and the reading slows down.
 */

const FAMILY = "fam-music-live";
const PLAYER = { id: "p1", family_id: FAMILY, driver: "music_assistant", nickname: "Küche", config: {} } as unknown as MediaPlayer;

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

test.describe("Music Assistant's changes on the family's stream", () => {
  let dom: DomRender;
  let client: QueryClient;
  let states: number;
  let queues: number;
  let title: string;
  /** Holds an answer back until it is called. */
  let gate: Promise<void> | null;
  let intervals: number[];
  let failing: boolean;
  const realFetch = globalThis.fetch;
  const realSetInterval = globalThis.setInterval;
  const g = globalThis as { EventSource?: unknown };
  const realSource = g.EventSource;

  const player = (song: string) => ({ id: "p1", name: "Küche", driver: "music_assistant", status: "playing", title: song, capabilities: ["queue"] });

  test.beforeEach(async () => {
    states = queues = 0;
    title = "alt";
    gate = null;
    failing = false;
    intervals = [];
    g.EventSource = FakeEventSource;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    useRealtimeStatusStore.setState({ status: "connecting", mediaLive: false });
    globalThis.fetch = (async (input: string) => {
      const url = String(input);
      if (url === "/api/media-players/states") {
        states++;
        if (failing) return new Response(null, { status: 503 });
        const body = { players: [player(title)] };
        if (gate) await gate;
        return Response.json(body);
      }
      if (url.endsWith("/command")) {
        const entry = "Eintrag " + ++queues;
        if (failing) return new Response(null, { status: 502 });
        if (gate) await gate;
        return Response.json({ items: [{ queue_item_id: "q", name: entry, current: true, locked: true }], remaining: 0 });
      }
      return Response.json({ value: null });
    }) as typeof fetch;
    globalThis.setInterval = ((callback: () => void, ms?: number) => {
      intervals.push(ms ?? 0);
      return realSetInterval(callback, ms);
    }) as typeof setInterval;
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
    useRealtimeStatusStore.setState({ status: "connecting", mediaLive: false });
  });

  const until = async (ready: () => boolean, ms = 3_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 25) await dom.wait(25);
    expect(ready()).toBe(true);
  };
  const shown = () => dom.document.querySelector("pre")?.textContent;

  async function mount(withQueue = false) {
    const { useRealtime } = require("../src/hooks/use-realtime") as typeof import("../src/hooks/use-realtime");
    const { useMediaPlayerStates } = require("../src/hooks/use-media-player-state") as typeof import("../src/hooks/use-media-player-state");
    const { useMusicQueue } = require("../src/hooks/use-music-library") as typeof import("../src/hooks/use-music-library");
    const Queue = () => createElement("p", null, useMusicQueue("p1").data?.items.map((entry) => entry.name).join());
    const messages = require("../messages/de.json");
    const list = [PLAYER];
    function Screen() {
      useRealtime();
      const state = useMediaPlayerStates(list, "p1").p1;
      return createElement("div", null, createElement("pre", null, state.title ?? state.status), withQueue && createElement(Queue));
    }
    await dom.render(
      createElement(QueryClientProvider, { client },
        createElement(NextIntlClientProvider, { locale: "de", timeZone: "Europe/Berlin", messages } as Parameters<typeof NextIntlClientProvider>[0], createElement(Screen))),
    );
    await until(() => states > 0);
  }
  async function connect() {
    await act(async () => FakeEventSource.last.onopen?.());
    await FakeEventSource.last.send("recent", { coversMs: 1e9, tables: {} });
    await FakeEventSource.last.send("media_live", { up: true });
  }
  const push = (song: string, changed: string[] = []) =>
    FakeEventSource.last.send("media", { players: [player(song)], queues: changed });

  test("a change is on the screen without a request", async () => {
    await mount();
    await until(() => shown() === "alt");
    await connect();
    await dom.wait(400);
    const before = states;
    await push("neu");
    await until(() => shown() === "neu");
    await dom.wait(400);
    expect(states).toBe(before);
  });

  test("a reading from before a change does not replace it when it arrives later", async () => {
    let open = () => {};
    for (const first of [true, false]) {
      gate = new Promise((r) => (open = r));
      if (first) await mount();
      else await act(async () => void client.invalidateQueries({ queryKey: ["media-states"] }));
      if (first) await connect();
      const song = first ? "neu" : "neuer";
      await push(song);
      await until(() => shown() === song);
      open();
      await dom.wait(200);
      expect(shown()).toBe(song);
    }
    expect(states).toBe(2);
  });

  test("an open queue is read again when it changed, and only then", async () => {
    await mount(true);
    await until(() => queues === 1);
    await connect();
    await dom.wait(100);
    const before = queues;
    await push("neu");
    await push("neu", ["other"]);
    await dom.wait(200);
    expect(queues).toBe(before);
    await push("neu", ["p1"]);
    await until(() => !!dom.document.body.textContent?.includes("Eintrag " + (before + 1)));
  });

  test("a queue that changes while it is first read is read again", async () => {
    let open = () => {};
    for (const change of [() => push("neu", ["p1"]), () => FakeEventSource.last.send("media_live", { up: true })]) {
      gate = new Promise((r) => (open = r));
      const before = queues;
      await mount(true);
      await connect();
      await dom.wait(100);
      const asked = queues;
      expect(asked).toBeGreaterThan(before);
      await change();
      await until(() => queues === asked + 1);
      open();
      await until(() => !!dom.document.body.textContent?.includes("Eintrag " + (asked + 1)));
      await dom.render(null);
      client.clear();
      states = 0;
    }
  });

  test("a reading that failed is not left standing until the slow check", async () => {
    await mount(true);
    await until(() => shown() === "alt" && queues === 1);
    await connect();
    await push("neu");
    await dom.wait(400);
    failing = true;
    intervals = [];
    await act(async () => {
      void client.invalidateQueries({ queryKey: ["media-states"] });
      void client.invalidateQueries({ queryKey: ["media-queue"] });
    });
    await until(() => shown() === "unavailable");
    await dom.wait(100);
    expect(intervals).toContain(20_000);
    expect(intervals).toContain(10_000);
  });

  test("the reading slows down while changes arrive, and is back when they stop or the stream does", async () => {
    // Every rate the players and the queue are asked at.
    const RATES = [3_000, 10_000, 20_000, 60_000];
    const rates = async (during: () => Promise<unknown>) => {
      intervals = [];
      await during();
      await dom.wait(400);
      return [...new Set(intervals.filter((ms) => RATES.includes(ms)))].sort((a, b) => a - b);
    };
    const now = () => rates(() => push("neu", ["p1"]));
    await mount(true);
    await until(() => shown() === "alt");
    expect(await now()).toEqual([3_000, 10_000]);
    await connect();
    await dom.wait(400);
    expect(await now()).toEqual([60_000]);
    await FakeEventSource.last.send("media_live", { up: false });
    await dom.wait(100);
    expect(await now()).toEqual([3_000, 10_000]);
    await FakeEventSource.last.send("media_live", { up: true });
    await dom.wait(100);
    expect(await now()).toEqual([60_000]);
    await act(async () => FakeEventSource.last.onerror?.());
    await dom.wait(100);
    expect(await now()).toEqual([3_000, 10_000]);
  });
});
