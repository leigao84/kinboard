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
  the card keeps its place when nothing plays.

  The widget is rendered for real in jsdom; the server's answers are stubbed,
  and the long timers are caught and fired by hand.
*/

const FAMILY = "fam-media-card";
const STAYS_MS = 300_000;
const SETTLE_MS = 3_000;
const CAUGHT = [STAYS_MS, SETTLE_MS];

test.describe("the media card's controls", () => {
  let dom: DomRender;
  let client: QueryClient;
  let state: Record<string, unknown>;
  let others: Record<string, unknown>[];
  let sent: Record<string, unknown>[];
  let refuse: (command: Record<string, unknown>) => boolean;
  let hold: Promise<void> | null;
  let slow: Promise<void> | null;
  let timers: { ms: number; live: boolean; fn: () => void }[];
  let Widget: () => ReactNode;
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  test.beforeEach(async () => {
    state = {
      id: "radio", name: "Radio", driver: "music_assistant", status: "playing", title: "Morgenlicht",
      volume: 0.35, muted: false, capabilities: ["transport", "next", "volume", "mute"], targets: [],
    };
    others = [];
    sent = [];
    refuse = () => false;
    hold = null;
    slow = null;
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
        if (command.kind === "recent") return json({ nodes: [] });
        if (command.kind === "library") return json({ nodes: [], more: false });
        return refuse(command) ? json({ error: "unavailable" }, 502) : json({ ok: true });
      }
      if (url.startsWith("/api/media-players/states")) await slow;
      if (url.startsWith("/api/media-players/states")) return json({ players: [state, ...others] });
      if (url.startsWith("/api/media-players"))
        return json({
          players: [state, ...others].map(({ id, name }, position) => ({
            id, nickname: name, driver: "music_assistant", family_id: FAMILY, position, config: {},
          })),
        });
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

    // Without its own five-minute clean-up, which it sets or not depending on what loaded it first.
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
    dom = await domRender();
    Object.defineProperty(globalThis, "localStorage", { value: dom.window.localStorage, configurable: true });
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    // import() is not translated for a unit spec: what a tap opens is handed over here, as if it had been fetched.
    const later = require.resolve("../src/components/media/on-demand");
    const { MusicPicker } = require("../src/components/media/music-picker") as typeof import("../src/components/media/music-picker");
    require.cache[later] = Object.assign(Object.create(module), {
      id: later, filename: later, loaded: true, exports: { MusicPicker, MediaBrowseSheet: () => null, SpeakersDialog: () => null },
    }) as NodeModule;
    ({ MediaPlayerWidget: Widget } =
      require("../src/components/widgets/media-player-widget") as typeof import("../src/components/widgets/media-player-widget"));
    await dom.render(tree());
    await until(() => !!button(en.media.playPause));
  });

  const tree = () =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        NextIntlClientProvider,
        { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
        createElement(Widget),
      ),
    );

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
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

  test("the volume set with the keyboard follows the speaker again afterwards", async () => {
    await louder();
    await until(() => sent.length === 1);
    expect(sent[0]).toEqual({ kind: "setVolume", volume: 0.4 });
    expect(slider().getAttribute("aria-valuenow")).toBe("40");
    // Somebody turns it up at the speaker itself.
    await until(() => timers.some((x) => x.ms === SETTLE_MS && x.live));
    await reads({ volume: 0.7 });
    await fire(SETTLE_MS);
    expect(slider().getAttribute("aria-valuenow")).toBe("70");
    await louder();
    await until(() => sent.length === 2);
    expect(sent[1]).toEqual({ kind: "setVolume", volume: 0.75 });
  });

  test("the position set with the keyboard follows the song again afterwards", async () => {
    await reads({ status: "paused", capabilities: ["transport", "seek"], position: 60, duration: 240 });
    expect(slider().getAttribute("aria-valuenow")).toBe("60");
    await louder();
    await until(() => sent.length === 1);
    expect(sent[0]).toEqual({ kind: "seek", position: 65 });
    await dom.wait(20);
    await reads({ position: 120 });
    expect(slider().getAttribute("aria-valuenow")).toBe("120");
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

  const text = () => dom.document.body.textContent ?? "";
  const named = (label: string) => [...dom.document.querySelectorAll("button")].find((b) => b.textContent === label);
  const shows = async () => {
    await dom.render(tree());
    await dom.wait(50);
  };

  test("when nothing plays any more the card stays as it was for a while, then lower, and can go on", async () => {
    await reads({ status: "paused" });
    // Some radios only know stop, and a pause may turn into one: the five minutes go on.
    await reads({ status: "idle", capabilities: ["transport", "browse", "volume", "mute"] });
    expect(timers.filter((x) => x.ms === STAYS_MS)).toHaveLength(1);
    expect(slider()).not.toBeNull();
    await fire(STAYS_MS);
    expect(slider()).toBeNull();
    expect(text()).toContain(en.media.nothingPlaying);
    expect(text()).toContain("Morgenlicht");
    expect(named(en.media.chooseMusic)).toBeDefined();
    await tap(en.media.playPause);
    await until(() => sent.length === 1);
    expect(sent).toEqual([{ kind: "playPause" }]);
    expect(slider()).not.toBeNull();
  });

  test("a screen that comes up while nothing plays shows the speaker it used last, and the others to choose", async () => {
    others = [{ id: "bar", name: "Bar", driver: "music_assistant", status: "idle", capabilities: ["browse"], targets: [] }];
    await dom.render(null);
    client.clear();
    // The one used last is not the first in the list.
    others.push(state);
    state = others.shift()!;
    others[0] = { ...others[0], status: "idle", capabilities: ["browse"] };
    await shows();
    await until(() => !!named("Bar"));
    expect(named("Radio")!.getAttribute("aria-pressed")).toBe("true");
    expect(button(en.media.playPause)).toBeNull();
    await act(async () => named("Bar")!.click());
    expect(named("Bar")!.getAttribute("aria-pressed")).toBe("true");
    // What starts to play comes first, whatever was chosen while it was quiet.
    others[0] = { ...others[0], status: "playing", capabilities: ["transport"] };
    await reads({});
    expect(text()).toContain("Morgenlicht");
    expect(pressed()).toEqual(["Radio"]);
  });

  const pressed = () => [...dom.document.querySelectorAll('section button[aria-pressed="true"]')].map((b) => b.textContent);
  /** The radio plays, the bar is silent. */
  const beside = async () => {
    others = [{ id: "bar", name: "Bar", driver: "music_assistant", status: "idle", capabilities: ["browse"], targets: [] }];
    await act(async () => void (await client.refetchQueries()));
    await until(() => !!named("Bar"));
    expect(pressed()).toEqual(["Radio"]);
  };

  test("a silent speaker can be chosen while another one plays, and music started there", async () => {
    await beside();
    expect(named("Radio")!.querySelector(`[aria-label="${en.media.queueNow}"]`)).not.toBeNull();
    expect(named("Bar")!.querySelector("svg")).toBeNull();
    await act(async () => named("Bar")!.click());
    expect(pressed()).toEqual(["Bar"]);
    expect(text()).not.toContain("Morgenlicht");
    // The next reading of the one that plays does not take it away again.
    await reads({ title: "Abendlicht" });
    expect(pressed()).toEqual(["Bar"]);

    // While music is being chosen it stays, however long that takes, and it stays once it plays.
    await act(async () => named(en.media.chooseMusic)!.click());
    await until(() => !!dom.document.querySelector('[role="dialog"]'));
    await fire(STAYS_MS);
    others = [{ ...others[0], status: "playing", title: "Hafenlied", capabilities: ["transport", "browse"] }];
    await reads({});
    await act(async () => void dom.document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await until(() => !dom.document.querySelector('[role="dialog"]'));
    await fire(STAYS_MS);
    expect(pressed()).toEqual(["Bar"]);
    expect(text()).toContain("Hafenlied");
    await act(async () => named("Radio")!.click());
    expect(pressed()).toEqual(["Radio"]);
  });

  test("a silent speaker nobody starts gives way to the one that plays after five minutes", async () => {
    await beside();
    await act(async () => named("Bar")!.click());
    expect(pressed()).toEqual(["Bar"]);
    await fire(STAYS_MS);
    expect(pressed()).toEqual(["Radio"]);
    expect(text()).toContain("Morgenlicht");
  });

  test("no speaker is called unreachable before its state has been read", async () => {
    await dom.render(null);
    client.clear();
    let answer = () => {};
    slow = new Promise<void>((resolve) => (answer = resolve));
    await shows();
    await dom.wait(100);
    expect(text()).not.toContain(en.media.unavailable);
    expect(dom.document.querySelector("section")).toBeNull();
    answer();
    await until(() => !!dom.document.querySelector("section"));
  });

  test("a server that cannot be reached is said, and the card stays", async () => {
    await reads({ status: "unavailable", capabilities: [] });
    await dom.wait(20);
    expect(text()).toContain(en.media.unavailable);
    expect(text()).toContain("Radio");
  });

  test("the choice of music stays open while the card grows with the first song", async () => {
    await reads({ status: "idle", capabilities: ["browse"] });
    await fire(STAYS_MS);
    await act(async () => named(en.media.chooseMusic)!.click());
    await until(() => !!dom.document.querySelector('[role="dialog"]'));
    const dialog = dom.document.querySelector('[role="dialog"]');
    await reads({ status: "playing", capabilities: ["transport", "browse", "volume"] });
    expect(dom.document.querySelector('[role="dialog"]')).toBe(dialog);
    await reads({ status: "idle", capabilities: ["browse"] });
    await fire(STAYS_MS);
    expect(dom.document.querySelector('[role="dialog"]')).toBe(dialog);
  });

  test("shuffle and repeat show at once, repeat goes through off, all and one", async () => {
    await reads({ capabilities: ["transport", "shuffle", "repeat"], shuffle: false, repeat: "off" });
    await tap(en.media.shuffle);
    expect(button(en.media.shuffle)!.getAttribute("aria-pressed")).toBe("true");
    for (const mode of ["off", "all", "one"] as const) await tap(en.media.repeatMode[mode]);
    expect(button(en.media.repeatMode.off)).not.toBeNull();
    await until(() => sent.length === 4);
    expect(sent).toEqual([
      { kind: "shuffle", on: true }, { kind: "repeat", mode: "all" }, { kind: "repeat", mode: "one" }, { kind: "repeat", mode: "off" },
    ]);
  });

  test("a speaker that is switched off is low at once and can be switched on", async () => {
    await reads({ status: "off", capabilities: ["power", "volume"] });
    await dom.wait(20);
    expect(slider()).toBeNull();
    expect(button(en.media.playPause)).toBeNull();
    expect(button(en.media.turnOn)).not.toBeNull();
  });
});
