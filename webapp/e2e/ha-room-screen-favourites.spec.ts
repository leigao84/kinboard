import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import en from "../messages/en.json";
import de from "../messages/de.json";
import fr from "../messages/fr.json";
import zh from "../messages/zh.json";
import { favouritesOf, scenesOf, allOffSwitchesOf } from "../src/lib/ha/room-rows";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { CatalogueItem, Family } from "../src/types/database";
import type { HAEntity } from "../src/types/home-assistant";

/*
  The top of the room screen: the family's favourites as tiles, then every
  scene and script as a small run chip — both above the rooms, both gone when
  there is nothing to put in them.

  The selection is pure and read directly. The two rows are rendered for real
  in jsdom with the page's own wiring — useEntityAction over a stubbed
  services endpoint, the same EntityTile the rooms use, the run chip sharing
  the tile's run control — so a tap is checked by the call that goes out.
*/

const row = (over: Partial<CatalogueItem> & { id: string }): CatalogueItem =>
  ({
    family_id: "fam-room-rows",
    kind: "ha_entity",
    entity_id: null,
    name: over.id,
    room: null,
    room_id: null,
    image_url: null,
    position: 0,
    favourite: false,
    favourite_position: null,
    all_off: false,
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    ...over,
  }) as CatalogueItem;

const entity = (id: string, state: string, attributes: Record<string, unknown> = {}): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: id,
  state,
  attributes: { friendly_name: id, ...attributes },
  last_changed: "2026-12-07T10:00:00Z",
});

test.describe("what goes in the rows", () => {
  test("favourites, by the family's own order; a favourite without a place goes last, then by name", () => {
    const items = [
      row({ id: "a", name: "Hall lamp", favourite: true, favourite_position: 2 }),
      row({ id: "b", name: "Kettle", favourite: false, favourite_position: null }),
      row({ id: "c", name: "Sofa", favourite: true, favourite_position: 0 }),
      row({ id: "d", name: "Zebra", favourite: true, favourite_position: null }),
      row({ id: "e", name: "Bike", favourite: true, favourite_position: null }),
    ];
    expect(favouritesOf(items).map((i) => i.id)).toEqual(["c", "a", "e", "d"]);
    expect(favouritesOf([row({ id: "x" })])).toEqual([]);
  });

  test("scenes and scripts from every room, in the rooms' order and then their own, each entity once", () => {
    const rooms = [{ id: "r-hall" }, { id: "r-kitchen" }];
    const items = [
      row({ id: "1", entity_id: "scene.cooking", room_id: "r-kitchen", position: 1 }),
      row({ id: "2", entity_id: "script.goodnight", room_id: "r-hall", position: 3 }),
      row({ id: "3", entity_id: "light.hall", room_id: "r-hall", position: 0 }),
      row({ id: "4", entity_id: "scene.evening", room_id: "r-hall", position: 1 }),
      row({ id: "5", entity_id: "script.loose", room_id: null, position: 0 }),
      row({ id: "6", entity_id: "scene.cooking", room_id: "r-hall", position: 9, name: "again" }),
      row({ id: "7", kind: "builtin", entity_id: null }),
      row({ id: "8", entity_id: "button.chime", room_id: "r-hall", position: 2 }),
    ];
    expect(scenesOf(items, rooms).map((i) => i.entity_id)).toEqual([
      "scene.evening",
      "script.goodnight",
      "scene.cooking",
      "script.loose",
    ]);
    expect(scenesOf([row({ id: "l", entity_id: "light.x" })], rooms)).toEqual([]);
  });

  test("All off takes the switches the family ticked, and nothing else that carries a tick", () => {
    const items = [
      row({ id: "1", entity_id: "switch.kettle", all_off: true }),
      row({ id: "2", entity_id: "switch.freezer", all_off: false }),
      row({ id: "3", entity_id: "light.lamp", all_off: true }),
    ];
    expect([...allOffSwitchesOf(items)]).toEqual(["switch.kettle"]);
  });
});

test.describe("the favourites and scenes rows", () => {
  let dom: DomRender;
  let client: QueryClient;
  let calls: Array<Record<string, unknown>>;
  /** What each service call asked for, without the family the runner stamps on it. */
  const sent = () => calls.map(({ family_id: _family, ...call }) => call);
  let Harness: (props: { items: CatalogueItem[]; states: HAEntity[]; tapTwice?: boolean }) => ReactNode;
  const realFetch = globalThis.fetch;
  const realError = toast.error;

  test.beforeEach(async () => {
    calls = [];
    useFamilyStore.setState({ family: { id: "fam-room-rows", name: "Test" } as Family });
    (toast as { error: unknown }).error = () => 0;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/homeassistant/services")) {
        calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ success: true });
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { useEntityAction } = require("../src/hooks/use-entity-action") as typeof import("../src/hooks/use-entity-action");
    const { EntityTile, RunChip } = require("../src/components/home-assistant/entity-tile") as typeof import("../src/components/home-assistant/entity-tile");
    const { FavouritesRow, ScenesRow } = require("../src/components/home-assistant/room-shortcuts") as typeof import("../src/components/home-assistant/room-shortcuts");
    // The page's wiring, minus the rooms: favourites as tiles, scenes as chips.
    Harness = function Harness({ items, states, tapTwice = true }) {
      const byId = new Map(states.map((e) => [e.entity_id, e]));
      const action = useEntityAction(byId);
      return createElement(
        "div",
        null,
        createElement(FavouritesRow, {
          items: favouritesOf(items),
          renderTile: (item: CatalogueItem) =>
            createElement(EntityTile, {
              key: item.id,
              entityId: item.entity_id!,
              entity: byId.get(item.entity_id!),
              displayState: action.displayState(item.entity_id!),
              unconfirmed: action.unconfirmed(item.entity_id!),
              name: item.name,
              size: "regular",
              loading: false,
              onOpen: () => {},
              run: action.run,
              runTapTwice: tapTwice,
            }),
        }),
        createElement(ScenesRow, {
          items: scenesOf(items, []),
          renderChip: (item: CatalogueItem & { entity_id: string }) =>
            createElement(RunChip, {
              key: item.id,
              entityId: item.entity_id,
              entity: byId.get(item.entity_id),
              displayState: action.displayState(item.entity_id),
              name: item.name,
              loading: false,
              run: action.run,
              runTapTwice: tapTwice,
            }),
        }),
        action.dialog,
      );
    };
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client.clear();
    globalThis.fetch = realFetch;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };
  const mount = (items: CatalogueItem[], states: HAEntity[], tapTwice?: boolean) =>
    dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          intlProps as ComponentProps<typeof NextIntlClientProvider>,
          createElement(Harness, { items, states, tapTwice }),
        ),
      ),
    );

  const section = (kind: "favourites" | "scenes") =>
    dom.document.querySelector<HTMLElement>(`[data-ha-row="${kind}"]`);
  const tileNames = (scope: Element) =>
    Array.from(scope.querySelectorAll("[data-tile]")).map((t) => t.querySelector("p")?.textContent);
  const chip = (text: string) =>
    Array.from(dom.document.querySelectorAll<HTMLButtonElement>("[data-run-chip]")).find((b) =>
      b.textContent?.includes(text),
    );

  const ITEMS = [
    row({ id: "f1", name: "Sofa lamp", entity_id: "light.sofa", favourite: true, favourite_position: 1 }),
    row({ id: "f2", name: "Front door", entity_id: "lock.front", favourite: true, favourite_position: 0 }),
    row({ id: "f3", name: "Old plug", entity_id: "switch.gone", favourite: true, favourite_position: 2 }),
    row({ id: "s1", name: "Evening", entity_id: "scene.evening" }),
    row({ id: "s2", name: "Goodnight", entity_id: "script.goodnight" }),
    row({ id: "x1", name: "Hall", entity_id: "light.hall" }),
  ];
  const STATES = [
    entity("light.sofa", "on"),
    entity("lock.front", "locked"),
    entity("scene.evening", "unknown"),
    entity("script.goodnight", "off"),
    entity("light.hall", "off"),
  ];

  test("favourites are tiles, headed in the household's words, in the family's order", async () => {
    await mount(ITEMS, STATES);
    const fav = section("favourites");
    expect(fav, "favourites row").not.toBeNull();
    expect(fav!.querySelector("h2")?.textContent).toBe(en.homeAutomation.favourites);
    expect(tileNames(fav!)).toEqual(["Front door", "Sofa lamp", "Old plug"]);
    // The same tile as in the rooms, control and all: the lamp's switch is there.
    expect(fav!.querySelector('[role="switch"][aria-label="Sofa lamp"]')).not.toBeNull();
  });

  test("a favourite Home Assistant no longer reports is still there, saying Not reachable", async () => {
    await mount(ITEMS, STATES);
    const gone = Array.from(section("favourites")!.querySelectorAll("[data-tile]")).find((t) =>
      t.textContent?.includes("Old plug"),
    );
    expect(gone?.textContent).toContain(en.homeAutomation.unavailable);
    expect(gone?.getAttribute("data-tone")).toBe("unknown");
  });

  test("no favourites, no scenes: neither row is drawn", async () => {
    await mount([row({ id: "x1", name: "Hall", entity_id: "light.hall" })], STATES);
    expect(section("favourites")).toBeNull();
    expect(section("scenes")).toBeNull();
  });

  test("scenes and scripts are run chips, headed in the household's words; nothing else is", async () => {
    await mount(ITEMS, STATES);
    const scenes = section("scenes");
    expect(scenes).not.toBeNull();
    expect(scenes!.querySelector("h2")?.textContent).toBe(en.homeAutomation.scenes);
    const chips = Array.from(scenes!.querySelectorAll<HTMLButtonElement>("[data-run-chip]"));
    expect(chips.map((c) => c.textContent?.trim())).toEqual(["Evening", "Goodnight"]);
    // A fingertip tall, like every other control on the screen.
    for (const c of chips) expect(c.className).toMatch(/\bmin-h-11\b/);
  });

  test("a chip asks for a second tap, as the tile does, and then runs its scene once", async () => {
    await mount(ITEMS, STATES);
    await act(async () => chip("Evening")!.click());
    await dom.wait(10);
    expect(calls).toEqual([]);
    const armed = chip(en.homeAutomation.tapAgain);
    expect(armed, "armed").toBeDefined();
    // Armed, it still says which scene: the name stays in its accessible name,
    // which begins with the words on screen (WCAG 2.5.3).
    expect(armed!.getAttribute("aria-label")).toBe("Tap again: Evening");
    expect(armed!.getAttribute("aria-label")!.startsWith(armed!.textContent!.trim())).toBe(true);
    await act(async () => chip(en.homeAutomation.tapAgain)!.click());
    await dom.wait(20);
    expect(sent()).toEqual([{ domain: "scene", service: "turn_on", entity_id: "scene.evening" }]);
  });

  test("with the second tap switched off, one tap runs the script", async () => {
    await mount(ITEMS, STATES, false);
    await act(async () => chip("Goodnight")!.click());
    await dom.wait(20);
    expect(sent()).toEqual([{ domain: "script", service: "turn_on", entity_id: "script.goodnight" }]);
  });

  test("a chip for a scene Home Assistant does not report cannot be pressed", async () => {
    await mount([row({ id: "s9", name: "Lost scene", entity_id: "scene.lost" })], STATES);
    expect(chip("Lost scene")?.disabled).toBe(true);
  });

  test("a long name on a tile breaks at a syllable, with the mid-word break kept only as the fallback", async () => {
    await mount(ITEMS, STATES);
    const names = Array.from(section("favourites")!.querySelectorAll("[data-tile]")).map((t) => t.querySelector("p")!);
    expect(names.length).toBe(3);
    for (const p of names) {
      expect(p.className, p.textContent ?? "").toMatch(/\bhyphens-auto\b/);
      expect(p.className, p.textContent ?? "").toMatch(/\bbreak-words\b/);
    }
    const { PlainTile } = require("../src/components/home-assistant/entity-tile") as typeof import("../src/components/home-assistant/entity-tile");
    await dom.render(createElement(PlainTile, { name: "Lastenfahrradanhänger", size: "regular" }));
    const plain = dom.document.querySelector("p.font-medium");
    expect(plain?.className).toMatch(/\bhyphens-auto\b/);
    expect(plain?.className).toMatch(/\bbreak-words\b/);
  });

  test("an idle chip is named by its scene alone", async () => {
    await mount(ITEMS, STATES);
    expect(chip("Evening")!.getAttribute("aria-label")).toBeNull();
  });

  test("both headings, and the armed chip's name, exist in every language", () => {
    for (const [locale, messages] of Object.entries({ en, de, fr, zh })) {
      const named = messages.homeAutomation.tapAgainNamed;
      expect(named.startsWith(messages.homeAutomation.tapAgain), locale).toBe(true);
      expect(named, locale).toContain("{name}");
      expect(typeof messages.homeAutomation.favourites, locale).toBe("string");
      expect(typeof messages.homeAutomation.scenes, locale).toBe("string");
    }
  });
});

test.describe("the room screen's wiring", () => {
  const src = readFileSync(join(__dirname, "..", "src", "app", "home-automation", "page.tsx"), "utf8");
  // The rows themselves come from the hook the Home menu reads as well.
  const hook = readFileSync(join(__dirname, "..", "src", "hooks", "use-ha-rooms.ts"), "utf8");

  test("the favourites and scenes rows come before the rooms, from the catalogue, through the page's runner", () => {
    expect(src).toMatch(/from "@\/components\/home-assistant\/room-shortcuts"/);
    expect(src).toMatch(/const ha = useHaRooms\(\);/);
    expect(src).toMatch(/\{[^}]*\bfavourites, scenes, allOffSwitches\b[^}]*\} = ha;/);
    expect(hook).toMatch(/favouritesOf\(catalogue\.data\)/);
    expect(hook).toMatch(/scenesOf\(catalogue\.data, /);
    const favAt = src.indexOf("<FavouritesRow");
    const scenesAt = src.indexOf("<ScenesRow");
    const roomsAt = src.indexOf("<div className={ROOM_GRID}>");
    expect(favAt).toBeGreaterThan(0);
    expect(scenesAt).toBeGreaterThan(favAt);
    expect(roomsAt).toBeGreaterThan(scenesAt);
    // Favourites are the rooms' own tiles; chips run through the same `run`.
    expect(src).toMatch(/<FavouritesRow items=\{favourites\} renderTile=\{renderTile\}/);
    expect(src).toMatch(/<RunChip[\s\S]*?run=\{run\}[\s\S]*?runTapTwice=\{runTapTwice\}/);
  });

  test("each room heading hears which switches the family ticked into All off", () => {
    expect(hook).toMatch(/allOffSwitchesOf\(catalogue\.data\)/);
    expect(src).toMatch(/allOffSwitches=\{allOffSwitches\}/);
  });
});
