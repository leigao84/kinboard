import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";

/*
  The media card under somebody's finger: a tap shows at once, nothing is
  greyed out until the speaker answers, a muted speaker can be turned up, and
  the card keeps its place through a pause and between two songs.

  The widget is rendered for real in jsdom; the server's answers are stubbed,
  and the long timers are caught and fired by hand.
*/

const FAMILY = "fam-media-card";
const IDLE_MS = 10_000;
const PAUSED_MS = 300_000;
const SETTLE_MS = 3_000;
const CAUGHT = [IDLE_MS, PAUSED_MS, SETTLE_MS];

test.describe("the media card's controls", () => {
  let dom: DomRender;
  let client: QueryClient;
  let state: Record<string, unknown>;
  let sent: Record<string, unknown>[];
  let refuse: (command: Record<string, unknown>) => boolean;
  let hold: Promise<void> | null;
  let timers: { ms: number; live: boolean; fn: () => void }[];
  let Widget: () => ReactNode;
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;

  test.beforeEach(async () => {
    state = {
      id: "radio", name: "Radio", driver: "music_assistant", status: "playing", title: "Morgenlicht",
      volume: 0.35, muted: false, capabilities: ["transport", "next", "volume", "mute"], targets: [],
    };
    sent = [];
    refuse = () => false;
    hold = null;
    timers = [];
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      const url = String(input);
      if (url.includes("/command")) {
        const command = JSON.parse(String(init?.body));
        sent.push(command);
        await hold;
        return refuse(command) ? json({ error: "unavailable" }, 502) : json({ ok: true });
      }
      if (url.startsWith("/api/media-players/states")) return json({ players: [state] });
      if (url.startsWith("/api/media-players"))
        return json({ players: [{ id: "radio", nickname: "Radio", driver: "music_assistant", family_id: FAMILY, position: 0, config: {} }] });
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms !== undefined && CAUGHT.includes(ms)) {
        const timer = { ms, live: true, fn };
        timers.push(timer);
        return timer as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((timer: unknown) => {
      if (timer && typeof timer === "object" && "live" in timer) timer.live = false;
      else realClearTimeout(timer as Parameters<typeof clearTimeout>[0]);
    }) as typeof clearTimeout;

    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    ({ MediaPlayerWidget: Widget } =
      require("../src/components/widgets/media-player-widget") as typeof import("../src/components/widgets/media-player-widget"));
    await dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
          createElement(Widget),
        ),
      ),
    );
    await until(() => !!button(en.media.playPause));
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client.clear();
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    useFamilyStore.setState({ family: null });
  });

  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 3_000; waited += 25) await dom.wait(25);
    expect(ready()).toBe(true);
  };
  const button = (label: string) => dom.document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const slider = () => dom.document.querySelector<HTMLElement>('[role="slider"]')!;
  const tap = (label: string) => act(async () => button(label)!.click());
  const reads = async (change: Record<string, unknown>) => {
    state = { ...state, ...change };
    await act(async () => void (await client.refetchQueries({ queryKey: ["media-states"] })));
    await dom.wait(20);
  };
  const fire = (ms: number) =>
    act(async () => timers.filter((x) => x.ms === ms && x.live).forEach((x) => ((x.live = false), x.fn())));
  const louder = () =>
    act(async () => {
      slider().focus();
      slider().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });

  test("a muted speaker can be turned up, which ends the mute first", async () => {
    await reads({ muted: true });
    expect(slider().getAttribute("data-disabled")).toBeNull();
    await louder();
    await until(() => sent.length === 2);
    expect(sent[0]).toEqual({ kind: "setMuted", muted: false });
    expect(sent[1].kind).toBe("setVolume");
    expect(button(en.media.mute)).not.toBeNull();
  });

  test("a speaker that refuses to end the mute still gets the new volume", async () => {
    refuse = (command) => command.kind === "setMuted";
    await reads({ muted: true });
    await louder();
    await until(() => sent.length === 2);
    expect(sent[1].kind).toBe("setVolume");
    expect(dom.document.body.textContent).not.toContain(en.media.commandFailed);
  });

  test("a tap shows at once and leaves the other controls alone", async () => {
    let answer = () => {};
    hold = new Promise<void>((resolve) => (answer = resolve));
    await tap(en.media.mute);
    expect(button(en.media.unmute)).not.toBeNull();
    expect(dom.document.querySelectorAll("button:disabled, [data-disabled]")).toHaveLength(0);
    // A second tap on the same switch would undo the first: it is dropped until the answer is there.
    await tap(en.media.unmute);
    expect(sent).toEqual([{ kind: "setMuted", muted: true }]);
    await tap(en.media.next);
    await tap(en.media.next);
    expect(sent.filter((command) => command.kind === "next")).toHaveLength(2);
    await act(async () => answer());
  });

  test("a command that fails goes back to what the speaker says", async () => {
    refuse = () => true;
    await tap(en.media.mute);
    await until(() => (dom.document.body.textContent ?? "").includes(en.media.commandFailed));
    expect(button(en.media.mute)).not.toBeNull();
  });

  test("what the speaker reports counts again after a moment", async () => {
    await tap(en.media.mute);
    await until(() => timers.some((x) => x.ms === SETTLE_MS && x.live));
    expect(button(en.media.unmute)).not.toBeNull();
    await fire(SETTLE_MS);
    expect(button(en.media.mute)).not.toBeNull();
  });

  test("the card stays through a pause and between two songs, then goes", async () => {
    await reads({ status: "idle" });
    expect(button(en.media.playPause)).not.toBeNull();
    await reads({ status: "playing" });
    expect(timers.filter((x) => x.ms === IDLE_MS && x.live)).toHaveLength(0);
    await reads({ status: "paused" });
    expect(button(en.media.playPause)).not.toBeNull();
    await fire(PAUSED_MS);
    expect(button(en.media.playPause)).toBeNull();
  });

  test("a speaker that is switched off goes at once", async () => {
    await reads({ status: "off" });
    await dom.wait(20);
    expect(button(en.media.playPause)).toBeNull();
  });
});
