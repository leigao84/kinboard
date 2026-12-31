import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { NextRequest } from "next/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { GET as idleTextsRoute } from "../src/app/api/idle-texts/route";
import { nowPlayingFit } from "../src/lib/now-playing-fit";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { MediaPlayerReading } from "../src/plugins/media/types";
import type { Family } from "../src/types/database";

/*
  What plays, on the idle screen: which player is the large card, what each may
  show, how long a paused one stays when the screen is used in between, and the
  volume in the buttons' place. Rendered in jsdom with the server's answers
  stubbed; the long timers are caught and fired by hand. What a finger wakes and
  where the card stands is in idle-music-ui.spec.ts.
*/

const FAMILY = "fam-idle-music";
const PAUSED_MS = 300_000;
const VOLUME_MS = 6_000;

test.describe("the players on the idle screen", () => {
  let dom: DomRender;
  let client: QueryClient;
  let states: MediaPlayerReading[];
  let sent: Record<string, unknown>[];
  let refuse: boolean;
  let ahead: number;
  let timers: { ms: number; live: boolean; fn: () => void }[];
  let Idle: () => React.ReactNode;
  let width: number;
  const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now };

  const reading = (id: string, more: Partial<MediaPlayerReading> = {}): MediaPlayerReading => ({
    id, name: id, driver: "music_assistant", status: "playing", title: `Song ${id}`, artist: "Duo", volume: 0.35, muted: false,
    capabilities: ["transport", "next", "previous", "volume", "mute", "favorite"], targets: [], ...more,
  });

  test.beforeEach(async () => {
    states = [reading("a")];
    sent = [];
    refuse = false;
    width = 474;
    ahead = 0;
    timers = [];
    Date.now = () => real.now() + ahead;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      const url = String(input);
      if (url.includes("/command")) {
        const command = JSON.parse(String(init?.body));
        sent.push(command);
        if (refuse) return json({ error: "unavailable" }, 502);
        return json(command.kind === "favoritePlaying" ? { ok: true, favorite: command.on, song: { title: "Seewind", artist: "Duo" } } : { ok: true });
      }
      if (url.startsWith("/api/media-players/states")) return json({ players: states });
      if (url.startsWith("/api/media-players")) {
        return json({
          players: ["a", "b", "c"].map((id, position) => ({ id, nickname: `Player ${id}`, driver: "music_assistant", family_id: FAMILY, position, config: {} })),
        });
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms !== undefined && ms > 5_000 && ms <= PAUSED_MS) {
        const timer = { ms, live: true, fn };
        timers.push(timer);
        return timer as unknown as ReturnType<typeof setTimeout>;
      }
      return real.setTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((timer: unknown) => {
      if (timer && typeof timer === "object" && "live" in timer) timer.live = false;
      else real.clearTimeout(timer as Parameters<typeof clearTimeout>[0]);
    }) as typeof clearTimeout;
    // Without its own five-minute clean-up, which it sets or not depending on what loaded it first.
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { NowPlaying, useIdleMusic } = require("../src/components/media/now-playing") as typeof import("../src/components/media/now-playing");
    Idle = function Idle() {
      return createElement(NowPlaying, { music: useIdleMusic(), width, height: 600, em: width === 474 ? 20 : 16 });
    };
    await comesOn();
  });

  test.afterEach(async () => {
    await goesOff();
    await dom.wait(10);
    dom.close();
    client.clear();
    Object.assign(globalThis, { fetch: real.fetch, setTimeout: real.setTimeout, clearTimeout: real.clearTimeout });
    Date.now = real.now;
    useFamilyStore.setState({ family: null });
  });

  const comesOn = async () => {
    await dom.render(
      createElement(QueryClientProvider, { client },
        createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(Idle))),
    );
    await dom.wait(60);
  };
  const goesOff = () => dom.render(null);
  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 3_000; waited += 25) await dom.wait(25);
    expect(ready()).toBe(true);
  };
  const reads = async (...next: MediaPlayerReading[]) => {
    states = next;
    await act(async () => void (await client.refetchQueries({ queryKey: ["media-states"] })));
    await dom.wait(20);
  };
  const sections = () => [...dom.document.querySelectorAll("section")];
  const names = () => sections().map((s) => s.getAttribute("aria-label"));
  const button = (label: string, within: ParentNode = dom.document) => within.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const tap = (label: string, within?: ParentNode) =>
    act(async () => void button(label, within)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, detail: 1 })));
  /** The waits of about this length: a timer set again counts from the beginning of the wait, not from now. */
  const live = (ms: number) => timers.filter((x) => x.live && x.ms > ms - 5_000 && x.ms <= ms);
  const fire = (ms: number) => act(async () => live(ms).forEach((x) => ((x.live = false), x.fn())));
  const text = () => dom.document.body.textContent ?? "";

  test("the player started last is the large card, also after the screen was used", async () => {
    await reads(reading("a"), reading("b", { status: "idle" }));
    await reads(reading("a"), reading("b"));
    expect(names()).toEqual(["Player b", "Player a"]);
    expect(sections().map((s) => s.dataset.testid)).toEqual(["now-playing-large", "now-playing-row"]);
    await goesOff();
    await comesOn();
    expect(names()).toEqual(["Player b", "Player a"]);
  });

  test("speakers that only play along come after the players", async () => {
    const group = { leader: "c", members: ["c", "b"] };
    await reads(reading("c"));
    await reads(reading("c", { group }), reading("b", { group, capabilities: ["volume"] }));
    expect(names()).toEqual(["Player c", "Player b"]);
    expect(button(en.media.playPause, sections()[1])).toBeNull();
  });

  test("a paused player stays five minutes in all, however often the screen is used", async () => {
    await reads(reading("a", { status: "paused" }));
    await goesOff();
    ahead = 200_000;
    await comesOn();
    expect(names()).toEqual(["Player a"]);
    // The rest, not five more. Not a minute: the runner's own time limit is one, and would be fired too.
    await fire(PAUSED_MS - 200_000);
    expect(names()).toEqual([]);
  });

  test("a paused player is gone when the screen comes on after more than five minutes", async () => {
    await reads(reading("a", { status: "paused" }));
    await goesOff();
    ahead = 301_000;
    await comesOn();
    expect(names()).toEqual([]);
  });

  test("while the screen stays idle it goes when the five minutes are over", async () => {
    await reads(reading("a", { status: "paused" }));
    await fire(PAUSED_MS);
    expect(names()).toEqual([]);
  });

  test("a stop counts like a pause, but a player that cannot go on leaves at once", async () => {
    await reads(reading("a", { status: "idle" }), reading("b"));
    await reads(reading("a", { status: "idle" }), reading("b", { status: "idle", capabilities: ["volume", "mute"] }));
    expect(names()).toEqual(["Player a"]);
    await fire(PAUSED_MS);
    expect(names()).toEqual([]);
  });

  test("only what the player can do is there; one that knows no pause gets a stop", async () => {
    await reads(reading("a", { capabilities: ["stop", "mute"] }));
    for (const label of [en.media.playPause, en.media.next, en.media.previous, en.media.addFavorite]) expect(button(label), label).toBeNull();
    await tap(en.media.stop);
    await tap(en.media.mute);
    await until(() => sent.length === 2);
    expect(sent).toEqual([{ kind: "stop" }, { kind: "setMuted", muted: true }]);
  });

  test("the volume takes the buttons' place, leaves by itself, and no card moves meanwhile", async () => {
    await reads(reading("a"), reading("b", { status: "idle" }));
    await tap(en.media.volumeOf.replace("{name}", "Player a"));
    expect(dom.document.querySelector("[role=slider]")).not.toBeNull();
    expect(button(en.media.next)).toBeNull();
    await reads(reading("a"), reading("b"));
    expect(names()).toEqual(["Player a", "Player b"]);
    // A key is a touch as well: it counts from there again.
    const first = live(VOLUME_MS);
    await act(async () => void dom.document.querySelector("[role=slider]")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    await until(() => sent.length === 1);
    expect(sent[0]).toEqual({ kind: "setVolume", volume: 0.36 });
    expect(first.every((x) => !x.live)).toBe(true);
    await fire(VOLUME_MS);
    expect(dom.document.querySelector("[role=slider]")).toBeNull();
    expect(names()).toEqual(["Player b", "Player a"]);
  });

  test("a card paused here stays where it is, so that a second tap goes on with the same player", async () => {
    await reads(reading("a"), reading("b", { status: "idle" }));
    await reads(reading("a"), reading("b"));
    await tap(en.media.playPause, sections()[0]);
    await until(() => sent.length === 1);
    await reads(reading("a"), reading("b", { status: "paused" }));
    expect(names()).toEqual(["Player b", "Player a"]);
    await tap(en.media.playPause, sections()[0]);
    await until(() => sent.length === 2);
    await reads(reading("a"), reading("b"));
    expect(names()).toEqual(["Player b", "Player a"]);
    // The other one started later than all of them is large again, as ever.
    await reads(reading("a"), reading("b"), reading("c"));
    expect(names()[0]).toBe("Player c");
  });

  test("a player paused elsewhere makes room for one that plays", async () => {
    await reads(reading("a"), reading("b", { status: "idle" }));
    await reads(reading("a"), reading("b"));
    await reads(reading("a"), reading("b", { status: "paused" }));
    expect(names()).toEqual(["Player a", "Player b"]);
  });

  test("the focus stays on the card when the volume leaves by itself", async () => {
    await tap(en.media.volumeOf.replace("{name}", "Player a"));
    await act(async () => dom.document.querySelector<HTMLElement>("[role=slider]")!.focus());
    await fire(VOLUME_MS);
    expect(dom.document.activeElement?.getAttribute("aria-label")).toBe(en.media.volumeOf.replace("{name}", "Player a"));
  });

  test("what went wrong and which song was saved is said on the card, for a moment", async () => {
    refuse = true;
    await tap(en.media.next);
    await until(() => text().includes(en.media.commandFailed));
    expect(button(en.media.next)!.disabled).toBe(false);
    refuse = false;
    await tap(en.media.addFavorite);
    await until(() => text().includes("Seewind"));
    expect(text()).not.toContain(en.media.commandFailed);
    await fire(VOLUME_MS);
    expect(text()).not.toContain("Seewind");
  });

  test("a cover comes from our server or not at all", async () => {
    await reads(reading("a", { artworkUrl: "https://station.example/logo.png" }), reading("b", { artworkUrl: "//station.example/logo.png" }));
    expect(dom.document.querySelectorAll("img")).toHaveLength(0);
    await reads(reading("a", { artworkUrl: "/ma/cover" }));
    expect(dom.document.querySelector("img")!.getAttribute("src")).toMatch(/^\/api\/media-players\/a\/artwork\?/);
  });

  test("a cover that did not load is asked for again, and the next song's at once", async () => {
    await reads(reading("a", { artworkUrl: "/ma/station" }));
    const broken = () => act(async () => void dom.document.querySelector("img")!.dispatchEvent(new dom.window.Event("error")));
    for (const wait of [10_000, 60_000, 300_000]) {
      await broken();
      expect(dom.document.querySelector("img")).toBeNull();
      await act(async () => timers.filter((x) => x.live && x.ms === wait).forEach((x) => ((x.live = false), x.fn())));
      expect(dom.document.querySelectorAll("img")).toHaveLength(1);
    }
    await broken();
    expect(timers.filter((x) => x.live && x.ms === 300_000)).toHaveLength(0);
    await reads(reading("a", { artworkUrl: "/ma/next" }));
    expect(dom.document.querySelector("img")).not.toBeNull();
  });

  /** The screen comes up anew with a box this wide. */
  const at = async (px: number, ...next: MediaPlayerReading[]) => {
    width = px;
    await goesOff();
    states = next;
    client.clear();
    await comesOn();
  };

  test("a row has back and next too where its name keeps room, and none for a station", async () => {
    await at(518, reading("a"), reading("b"));
    const row = () => dom.document.querySelector('[data-testid="now-playing-row"]')!;
    await tap(en.media.next, row());
    await until(() => sent.length === 1);
    expect(sent).toEqual([{ kind: "next" }]);
    expect(button(en.media.previous, row())).not.toBeNull();
    const station = { capabilities: ["transport", "volume"] } satisfies Partial<MediaPlayerReading>;
    await at(518, reading("a", station), reading("b", station));
    expect(button(en.media.next, row())).toBeNull();
    await at(328, reading("a"), reading("b"));
    expect(button(en.media.next, row())).toBeNull();
    expect(button(en.media.playPause, row())).not.toBeNull();
  });

  test("with room beside the buttons the volume is always there, and does not leave", async () => {
    await at(518, reading("a"));
    const slider = () => dom.document.querySelector<HTMLElement>("[role=slider]");
    expect(slider()).not.toBeNull();
    for (const label of [en.media.addFavorite, en.media.previous, en.media.playPause, en.media.next, en.media.mute]) expect(button(label), label).not.toBeNull();
    expect(live(VOLUME_MS)).toHaveLength(0);
    await act(async () => {
      slider()!.focus();
      slider()!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    await until(() => sent.length === 1);
    expect(sent).toEqual([{ kind: "setVolume", volume: 0.36 }]);
    expect(live(VOLUME_MS)).toHaveLength(0);
    await at(328, reading("a"));
    expect(slider()).toBeNull();
  });
});

test.describe("what fits a box", () => {
  const fit = (count: number, width: number, height: number, em = 20) => nowPlayingFit({ count, width, height, em });

  test("as drawn: buttons of 64 and 76, a cover of 128, the second player as a row", () => {
    expect(fit(2, 474, 600)).toMatchObject({ large: true, shown: 2, touch: 64, play: 76, cover: 128 });
  });
  test("those left out are counted, not cut", () => {
    expect(fit(6, 474, 560)).toMatchObject({ large: true, shown: 2 });
    expect(fit(6, 474, 330)).toMatchObject({ large: true, shown: 1 });
  });
  test("a low box shows rows, and no box makes a button too small for a finger", () => {
    expect(fit(2, 474, 166)).toMatchObject({ large: false, shown: 1 });
    for (const width of [230, 300, 328, 474, 700]) {
      for (const height of [120, 166, 250, 400, 900]) {
        for (const em of [16, 20, 28]) expect(fit(3, width, height, em).touch, `${width}x${height}`).toBeGreaterThanOrEqual(48);
      }
    }
  });
});

test.describe("the idle screen's words", () => {
  const ask = (query: string) => idleTextsRoute(new NextRequest(`http://localhost/api/idle-texts${query}`));

  // What it answers for one we have is in idle-music-ui.spec.ts.
  test("a language we do not have is refused", async () => {
    expect((await ask("?locale=xx")).status).toBe(400);
    expect((await ask("")).status).toBe(400);
  });

  test("are kept for a screen that starts while the server is away", async () => {
    const dom = await domRender();
    const realFetch = globalThis.fetch;
    const fresh = () => {
      delete require.cache[require.resolve("../src/i18n/idle-texts")];
      return (require("../src/i18n/idle-texts") as typeof import("../src/i18n/idle-texts")).idleTexts("de");
    };
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify({ a: "b" }))) as typeof fetch;
      const online = fresh();
      const stop = online.need();
      await dom.wait(30);
      expect(online.get()).toEqual({ a: "b" });
      stop();
      globalThis.fetch = (async () => {
        throw new TypeError("offline");
      }) as typeof fetch;
      const offline = fresh();
      offline.need();
      await dom.wait(30);
      expect(offline.get()).toEqual({ a: "b" });
    } finally {
      globalThis.fetch = realFetch;
      dom.close();
    }
  });
});
