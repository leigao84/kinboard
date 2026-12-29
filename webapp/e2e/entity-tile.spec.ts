import { test, expect } from "@playwright/test";
import { act, createElement, Fragment, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { COVER_FEATURE, MEDIA_PLAYER_FEATURE, VALVE_FEATURE } from "../src/lib/ha-features";
import { useFamilyStore } from "../src/stores/family-store";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";
import { emptyDatabaseAnswer } from "./helpers/empty-database";
import type { HAEntity, HAServiceCall } from "../src/types/home-assistant";

/*
  EntityTile: one tile for every device on the room screen. Rendered for real
  in jsdom; `run` is the page's useEntityAction runner, stubbed here so each
  control's service call can be read off directly.

  What it must get right: the tone and the value line follow the domain table
  (a lit lamp is "active" and says how bright; an unreachable one is
  "unknown" and says nothing that looks like a value), a cover offers only the
  buttons its feature bits allow, a lock offers the one action its state calls
  for, a scene keeps the household's tap-twice setting, and the tile body and
  its control never answer each other's taps.
*/

const entity = (
  id: string,
  state: string,
  attributes: Record<string, unknown> = {},
): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: id,
  state,
  attributes: { friendly_name: id, ...attributes },
  last_changed: "2026-12-07T10:00:00Z",
});

type Tiles = typeof import("../src/components/home-assistant/entity-tile");

test.describe("EntityTile", () => {
  let dom: DomRender;
  let client: QueryClient;
  let tiles: Tiles;
  let calls: HAServiceCall[];
  let opened: number;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };

  const run = async (
    _entityId: string,
    _expected: string | null,
    call: HAServiceCall,
  ): Promise<boolean> => {
    calls.push(call);
    return true;
  };

  test.beforeEach(async () => {
    calls = [];
    opened = 0;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    tiles = require("../src/components/home-assistant/entity-tile") as Tiles;
  });

  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
    client.clear();
  });

  const wrap = (node: ReactNode) =>
    dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          intlProps as ComponentProps<typeof NextIntlClientProvider>,
          node,
        ),
      ),
    );

  const mount = (
    e: HAEntity | undefined,
    id: string,
    extra: Partial<ComponentProps<Tiles["EntityTile"]>> = {},
  ) =>
    wrap(
      createElement(tiles.EntityTile, {
        entityId: id,
        entity: e,
        // What useEntityAction.displayState answers: no reading is undefined.
        displayState: e && !["unavailable", "unknown", ""].includes(e.state) ? e.state : undefined,
        unconfirmed: false,
        name: `Name of ${id}`,
        size: "regular",
        loading: false,
        onOpen: () => {
          opened += 1;
        },
        run,
        ...extra,
      }),
    );

  const tile = () => dom.document.querySelector<HTMLElement>("[data-tile]")!;
  /** Every control on the tile: everything pressable except the tile's own open button. */
  const controls = () =>
    Array.from(tile().querySelectorAll<HTMLElement>("button, [role='switch'], select")).filter(
      (el) => !el.hasAttribute("data-tile-open"),
    );
  const button = (text: string) =>
    controls().find((el) => el.textContent?.trim() === text) as HTMLButtonElement | undefined;
  const click = (el: HTMLElement) => act(async () => el.click());
  const labelled = (label: string) =>
    controls().find((el) => el.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
  const tl = en.homeAutomation.tile;
  /** A stepper's − and +, named with the device: "Lower Name of climate.hall". */
  const sd = en.homeAutomation.entityDetail;
  const lower = (id: string) => sd.stepDownAria.replace("{label}", `Name of ${id}`);
  const raise = (id: string) => sd.stepUpAria.replace("{label}", `Name of ${id}`);

  test("a lit lamp: switch on, active tone, its brightness on the value line", async () => {
    await mount(entity("light.desk", "on", { brightness: 153 }), "light.desk");
    const sw = tile().querySelector<HTMLElement>("[role='switch']")!;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.hasAttribute("disabled")).toBe(false);
    expect(tile().getAttribute("data-tone")).toBe("active");
    expect(tile().textContent).toContain("60%");
  });

  test("an unreachable lamp: switch disabled, unknown tone, nothing that looks like a value", async () => {
    await mount(entity("light.desk", "unavailable", { brightness: 153 }), "light.desk");
    const sw = tile().querySelector<HTMLElement>("[role='switch']")!;
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(tile().getAttribute("data-tone")).toBe("unknown");
    expect(tile().textContent).toContain(en.homeAutomation.unavailable);
    expect(tile().textContent).not.toMatch(/\d+%/);
  });

  test("a lamp the poll has not answered for yet shows a placeholder, not \"Not reachable\"", async () => {
    await mount(undefined, "light.desk", { loading: true });
    expect(tile().getAttribute("aria-busy")).toBe("true");
    expect(tile().textContent).not.toContain(en.homeAutomation.unavailable);
  });

  test("a cover that can only be positioned offers no buttons, and says where it is", async () => {
    await mount(
      entity("cover.blind", "open", {
        supported_features: COVER_FEATURE.SET_POSITION,
        current_position: 40,
      }),
      "cover.blind",
    );
    expect(controls()).toHaveLength(0);
    expect(tile().textContent).toContain("40%");
  });

  test("a cover with open, close and stop offers all three, and Stop stops it", async () => {
    await mount(
      entity("cover.blind", "opening", {
        supported_features: COVER_FEATURE.OPEN | COVER_FEATURE.CLOSE | COVER_FEATURE.STOP,
        current_position: 40,
      }),
      "cover.blind",
    );
    // Stop is a square 44 px icon button, named by its aria-label: Open and
    // Close keep the row's width for their words.
    expect(controls().map((el) => el.textContent?.trim() || el.getAttribute("aria-label"))).toEqual([
      en.homeAutomation.open,
      en.homeAutomation.entityDetail.stopButton,
      en.homeAutomation.close,
    ]);
    const stop = labelled(en.homeAutomation.entityDetail.stopButton)!;
    expect(stop.textContent?.trim()).toBe("");
    expect(stop.className).toContain("shrink-0");
    await click(stop);
    expect(calls).toEqual([{ domain: "cover", service: "stop_cover", entity_id: "cover.blind" }]);
    expect(opened).toBe(0);
  });

  test("a cover that cannot stop offers no Stop", async () => {
    await mount(
      entity("cover.garage", "closed", { supported_features: COVER_FEATURE.OPEN | COVER_FEATURE.CLOSE }),
      "cover.garage",
    );
    expect(controls().map((el) => el.textContent?.trim())).toEqual([
      en.homeAutomation.open,
      en.homeAutomation.close,
    ]);
  });

  test("a locked lock offers Unlock, and Unlock goes through the runner as lock.unlock", async () => {
    await mount(entity("lock.front", "locked"), "lock.front");
    expect(button(en.homeAutomation.lock)).toBeUndefined();
    await click(button(en.homeAutomation.unlock)!);
    expect(calls).toEqual([{ domain: "lock", service: "unlock", entity_id: "lock.front" }]);
  });

  test("a lock command nothing confirmed says so beside the reading, uncut, and can be tried again", async () => {
    await mount(entity("lock.front", "unlocked"), "lock.front", { unconfirmed: true });
    const words = `${en.homeAutomation.lockState.unlocked} · ${en.homeAutomation.notConfirmed}`;
    const line = Array.from(tile().querySelectorAll("p")).find((p) => p.textContent === words)!;
    expect(line, words).toBeTruthy();
    expect(line.className).not.toContain("truncate");
    expect(button(en.homeAutomation.lock)!.disabled).toBe(false);
  });

  test("Locking… is never cut short", async () => {
    await mount(entity("lock.front", "locking"), "lock.front");
    const line = Array.from(tile().querySelectorAll("p")).find((p) => p.textContent === en.homeAutomation.lockState.locking)!;
    expect(line.className).not.toContain("truncate");
  });

  test("an unlocked lock offers Lock", async () => {
    await mount(entity("lock.front", "unlocked"), "lock.front");
    expect(button(en.homeAutomation.unlock)).toBeUndefined();
    await click(button(en.homeAutomation.lock)!);
    expect(calls).toEqual([{ domain: "lock", service: "lock", entity_id: "lock.front" }]);
  });

  test("a scene arms on the first tap and runs on the second", async () => {
    await mount(entity("scene.evening", "2026-12-07T09:00:00Z"), "scene.evening");
    const activate = en.homeAutomation.entityDetail.activateButton;
    await click(button(activate)!);
    expect(calls).toHaveLength(0);
    expect(button(en.homeAutomation.tapAgain)).toBeDefined();
    await click(button(en.homeAutomation.tapAgain)!);
    expect(calls).toEqual([{ domain: "scene", service: "turn_on", entity_id: "scene.evening" }]);
  });

  test("with tap-twice switched off, one tap runs the scene", async () => {
    await mount(entity("scene.evening", "2026-12-07T09:00:00Z"), "scene.evening", { runTapTwice: false });
    await click(button(en.homeAutomation.entityDetail.activateButton)!);
    expect(calls).toEqual([{ domain: "scene", service: "turn_on", entity_id: "scene.evening" }]);
  });

  test("tapping the tile opens it; tapping its control does not", async () => {
    await mount(entity("light.desk", "off"), "light.desk");
    const open = tile().querySelector<HTMLElement>("[data-tile-open]")!;
    expect(open.tagName).toBe("BUTTON");
    expect(open.getAttribute("aria-label")).toBe("Name of light.desk");
    await click(open);
    expect(opened).toBe(1);
    expect(calls).toHaveLength(0);
    await click(tile().querySelector<HTMLElement>("[role='switch']")!);
    expect(opened).toBe(1);
    expect(calls).toEqual([{ domain: "light", service: "turn_on", entity_id: "light.desk" }]);
  });

  test("every control has a name and a 44 px target", async () => {
    const all = [
      entity("light.desk", "on"),
      entity("lock.front", "locked"),
      entity("lock.back", "jammed"),
      entity("cover.blind", "open", { supported_features: 15 }),
      entity("scene.evening", "2026-12-07T09:00:00Z"),
      entity("climate.hall", "heat", { temperature: 20 }),
      entity("media_player.radio", "playing", { supported_features: MEDIA_PLAYER_FEATURE.PAUSE }),
      entity("button.doorbell", "unknown"),
      entity("number.boost", "4", { mode: "box", min: 0, max: 10, step: 2 }),
      entity("select.mode", "eco", { options: ["eco", "boost"] }),
      entity("valve.garden", "closed", { supported_features: VALVE_FEATURE.OPEN | VALVE_FEATURE.CLOSE }),
      entity("siren.hall", "off"),
    ];
    for (const e of all) {
      await mount(e, e.entity_id);
      const list = controls();
      expect(list.length, e.entity_id).toBeGreaterThan(0);
      for (const el of list) {
        const name = el.getAttribute("aria-label") || el.textContent?.trim();
        expect(name, `${e.entity_id} control`).toBeTruthy();
        const target = el.closest<HTMLElement>("[class*='min-h-11']");
        expect(target && tile().contains(target) && target !== tile(), `${e.entity_id} ${name}`).toBe(true);
      }
    }
  });

  test("a thermostat at its maximum: Warmer is disabled, Cooler sends half a degree less", async () => {
    await mount(
      entity("climate.hall", "heat", { temperature: 21, target_temp_step: 0.5, max_temp: 21, min_temp: 7 }),
      "climate.hall",
    );
    expect(labelled(raise("climate.hall"))!.disabled).toBe(true);
    expect(tile().textContent).toContain("21°");
    await click(labelled(lower("climate.hall"))!);
    expect(calls).toEqual([
      { domain: "climate", service: "set_temperature", entity_id: "climate.hall", service_data: { temperature: 20.5 } },
    ]);
    expect(opened).toBe(0);
  });

  test("a thermostat and a number say each figure once: the stepper has the target, the line the reading", async () => {
    await mount(
      entity("climate.hall", "heat", { current_temperature: 20.5, temperature: 21, target_temp_step: 0.5 }),
      "climate.hall",
    );
    const text = tile().textContent ?? "";
    // "Room" says which figure the line is, beside the stepper's target.
    expect(text).toContain(`Heat · ${tl.roomTemperature.replace("{value}", "20.5°")}`);
    expect(text).not.toContain("→");
    expect(text.split("21°").length - 1).toBe(1);

    await mount(
      entity("number.boost", "40", { mode: "box", min: 0, max: 120, step: 10, unit_of_measurement: "min" }),
      "number.boost",
    );
    expect((tile().textContent ?? "").split("40 min").length - 1).toBe(1);
  });

  test("a range thermostat keeps the range on its line, having no stepper to show it", async () => {
    await mount(
      entity("climate.hall", "heat_cool", { current_temperature: 20.5, temperature: null, target_temp_low: 19, target_temp_high: 24 }),
      "climate.hall",
    );
    expect(tile().textContent ?? "").toContain("20.5°");
  });

  test("a thermostat steps from what it was last sent, not from the stale reading", async () => {
    await mount(entity("climate.hall", "heat", { temperature: 20 }), "climate.hall");
    await click(labelled(raise("climate.hall"))!);
    await click(labelled(raise("climate.hall"))!);
    expect(calls.map((c) => c.service_data)).toEqual([{ temperature: 20.5 }, { temperature: 21 }]);
  });

  test("a Fahrenheit thermostat without a step moves one degree", async () => {
    await mount(entity("climate.den", "heat", { temperature: 68, unit_of_measurement: "°F" }), "climate.den");
    await click(labelled(raise("climate.den"))!);
    expect(calls[0].service_data).toEqual({ temperature: 69 });
  });

  test("a Celsius thermostat without a step moves half a degree", async () => {
    await mount(entity("climate.den", "heat", { temperature: 20 }), "climate.den");
    await click(labelled(lower("climate.den"))!);
    expect(calls[0].service_data).toEqual({ temperature: 19.5 });
  });

  test("a range thermostat has no ± on the tile", async () => {
    await mount(
      entity("climate.hall", "heat_cool", { temperature: null, target_temp_low: 19, target_temp_high: 24 }),
      "climate.hall",
    );
    expect(labelled(raise("climate.hall"))).toBeUndefined();
    expect(labelled(lower("climate.hall"))).toBeUndefined();
    expect(controls()).toHaveLength(0);
  });

  test("a playing player offers Pause, which sends media_play_pause", async () => {
    await mount(
      entity("media_player.radio", "playing", { supported_features: MEDIA_PLAYER_FEATURE.PAUSE }),
      "media_player.radio",
    );
    expect(labelled(tl.play)).toBeUndefined();
    await click(labelled(tl.pause)!);
    expect(calls).toEqual([{ domain: "media_player", service: "media_play_pause", entity_id: "media_player.radio" }]);
  });

  test("a paused player offers Play", async () => {
    await mount(
      entity("media_player.radio", "paused", { supported_features: MEDIA_PLAYER_FEATURE.PLAY }),
      "media_player.radio",
    );
    expect(labelled(tl.pause)).toBeUndefined();
    await click(labelled(tl.play)!);
    expect(calls).toEqual([{ domain: "media_player", service: "media_play_pause", entity_id: "media_player.radio" }]);
  });

  test("a scene not in the poll at all has its run button disabled", async () => {
    await mount(undefined, "scene.evening");
    expect(controls().length).toBeGreaterThan(0);
    expect(controls().every((el) => el.hasAttribute("disabled"))).toBe(true);
  });

  test("a playing player that cannot pause offers nothing; a paused one that cannot play offers nothing", async () => {
    await mount(
      entity("media_player.radio", "playing", { supported_features: MEDIA_PLAYER_FEATURE.PLAY }),
      "media_player.radio",
    );
    expect(controls()).toHaveLength(0);
    await mount(
      entity("media_player.radio", "paused", { supported_features: MEDIA_PLAYER_FEATURE.PAUSE }),
      "media_player.radio",
    );
    expect(controls()).toHaveLength(0);
  });

  test("an idle player that can play offers Play", async () => {
    await mount(
      entity("media_player.radio", "idle", { supported_features: MEDIA_PLAYER_FEATURE.PLAY }),
      "media_player.radio",
    );
    expect(labelled(tl.play)).toBeDefined();
  });

  test("a thermostat with a step of 0 falls back to half a degree", async () => {
    await mount(entity("climate.den", "heat", { temperature: 20, target_temp_step: 0 }), "climate.den");
    await click(labelled(raise("climate.den"))!);
    expect(calls[0].service_data).toEqual({ temperature: 20.5 });
  });

  test("the thermostat's target is written the board's way", async () => {
    await mount(entity("climate.den", "heat", { temperature: 20.5 }), "climate.den");
    expect(tile().textContent).toContain("20.5°");
  });

  test("a number with no value yet: Decrease is disabled and the value is an em dash", async () => {
    await mount(entity("number.boost", "unknown", { mode: "box", min: 0, max: 10, step: 2 }), "number.boost", {
      displayState: undefined,
    });
    const tiles2 = tile().querySelector("[data-tile-controls]")!;
    expect(tiles2.textContent).toContain("—");
    expect(tiles2.textContent).not.toContain("–");
    expect(labelled(lower("number.boost"))!.disabled).toBe(true);
  });

  test("a valve whose features are not known yet shows Open and Close, disabled", async () => {
    await mount(entity("valve.garden", "unavailable"), "valve.garden");
    expect(controls().map((el) => el.textContent?.trim())).toEqual([en.homeAutomation.open, en.homeAutomation.close]);
    expect(controls().every((el) => el.hasAttribute("disabled"))).toBe(true);
  });

  test("a button carries a labelled Press, like a scene's Activate", async () => {
    await mount(entity("button.doorbell", "unknown"), "button.doorbell");
    expect(button(tl.press)).toBeDefined();
  });

  test("a button press goes through the runner as button.press", async () => {
    await mount(entity("input_button.bell", "unknown"), "input_button.bell");
    await click(button(tl.press)!);
    expect(calls).toEqual([{ domain: "input_button", service: "press", entity_id: "input_button.bell" }]);
  });

  test("a stepper number at its maximum: Increase is disabled, Decrease sends one step less", async () => {
    await mount(entity("number.boost", "10", { mode: "box", min: 0, max: 10, step: 2 }), "number.boost");
    expect(labelled(raise("number.boost"))!.disabled).toBe(true);
    await click(labelled(lower("number.boost"))!);
    expect(calls).toEqual([
      { domain: "number", service: "set_value", entity_id: "number.boost", service_data: { value: 8 } },
    ]);
  });

  test("a slider number stays in the sheet", async () => {
    await mount(entity("input_number.vol", "4", { mode: "slider", min: 0, max: 10 }), "input_number.vol");
    expect(controls()).toHaveLength(0);
  });

  test("a list: choosing an option sends select_option with it", async () => {
    await mount(entity("input_select.mode", "eco", { options: ["eco", "boost", "away"] }), "input_select.mode");
    const select = labelled(tl.choose) as unknown as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("eco");
    await act(async () => {
      select.value = "boost";
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    expect(calls).toEqual([
      { domain: "input_select", service: "select_option", entity_id: "input_select.mode", service_data: { option: "boost" } },
    ]);
    expect(opened).toBe(0);
  });

  test("a list says its choice once: in the dropdown, not again on the line above it", async () => {
    await mount(entity("input_select.mode", "Movie", { options: ["Movie", "Music"] }), "input_select.mode");
    const select = labelled(tl.choose) as unknown as HTMLSelectElement;
    expect(select.value).toBe("Movie");
    const outside = (tile().textContent ?? "").replace(select.textContent ?? "", "");
    expect(outside).not.toContain("Movie");
  });

  test("a valve opens and closes by its feature bits", async () => {
    await mount(
      entity("valve.garden", "closed", { supported_features: VALVE_FEATURE.OPEN | VALVE_FEATURE.CLOSE }),
      "valve.garden",
    );
    await click(button(en.homeAutomation.open)!);
    expect(calls).toEqual([{ domain: "valve", service: "open_valve", entity_id: "valve.garden" }]);
  });

  test("a siren toggles on the tile", async () => {
    await mount(entity("siren.hall", "off"), "siren.hall");
    await click(tile().querySelector<HTMLElement>("[role='switch']")!);
    expect(calls).toEqual([{ domain: "siren", service: "turn_on", entity_id: "siren.hall" }]);
  });

  test("an automation has nothing on the tile to switch it off by accident", async () => {
    await mount(entity("automation.night", "on"), "automation.night");
    expect(controls()).toHaveLength(0);
  });

  test("an unreachable device has every control disabled", async () => {
    const all = [
      entity("climate.hall", "unavailable", { temperature: 20 }),
      entity("media_player.radio", "unavailable", { supported_features: MEDIA_PLAYER_FEATURE.PAUSE }),
      entity("button.doorbell", "unavailable"),
      entity("number.boost", "unavailable", { mode: "box", min: 0, max: 10, step: 2 }),
      entity("select.mode", "unavailable", { options: ["eco", "boost"] }),
      entity("valve.garden", "unavailable", { supported_features: VALVE_FEATURE.OPEN | VALVE_FEATURE.CLOSE }),
      entity("siren.hall", "unavailable"),
      // R1's resting `unknown` is drivable; `unavailable` never is.
      entity("scene.evening", "unavailable"),
    ];
    for (const e of all) {
      await mount(e, e.entity_id);
      const list = controls();
      expect(list.length, e.entity_id).toBeGreaterThan(0);
      for (const el of list) expect(el.hasAttribute("disabled"), `${e.entity_id} ${el.outerHTML.slice(0, 80)}`).toBe(true);
    }
  });

  test("with Home Assistant out of reach every new control is disabled too", async () => {
    await mount(entity("select.mode", "eco", { options: ["eco"] }), "select.mode", { disabled: true });
    expect(controls().every((el) => el.hasAttribute("disabled"))).toBe(true);
  });

  test("a cover whose features are not known yet shows Open and Close, disabled", async () => {
    await mount(entity("cover.blind", "unavailable"), "cover.blind");
    expect(controls().map((el) => el.textContent?.trim())).toEqual([en.homeAutomation.open, en.homeAutomation.close]);
    expect(controls().every((el) => el.hasAttribute("disabled"))).toBe(true);
    await mount(undefined, "cover.blind", { loading: true });
    expect(controls().map((el) => el.textContent?.trim())).toEqual([en.homeAutomation.open, en.homeAutomation.close]);
    expect(controls().every((el) => el.hasAttribute("disabled"))).toBe(true);
  });

  test("a tap between or below the controls reaches the tile: wrappers ignore the pointer, controls take it", async () => {
    const all = [
      entity("light.desk", "on"),
      entity("cover.blind", "open", { supported_features: 15 }),
      entity("climate.hall", "heat", { temperature: 20 }),
      entity("select.mode", "eco", { options: ["eco", "boost"] }),
    ];
    for (const e of all) {
      await mount(e, e.entity_id);
      const wrappers = Array.from(tile().querySelectorAll<HTMLElement>("[data-tile-controls]"));
      expect(wrappers.length, e.entity_id).toBeGreaterThan(0);
      for (const w of wrappers) {
        expect(w.className, e.entity_id).toContain("pointer-events-none");
        expect(w.className, e.entity_id).not.toContain("pointer-events-auto");
      }
      for (const el of controls()) {
        const live = el.closest<HTMLElement>(".pointer-events-auto");
        const wrapper = el.closest<HTMLElement>("[data-tile-controls]");
        expect(live && wrapper && wrapper.contains(live) && live !== wrapper, `${e.entity_id} control`).toBe(true);
      }
    }
  });

  test("buttons in a group keep a 44 px floor instead of shrinking away", async () => {
    await mount(entity("cover.blind", "open", { supported_features: 15 }), "cover.blind");
    for (const el of controls()) {
      expect(el.className).toContain("min-w-11");
      expect(el.className).not.toContain("min-w-0");
    }
  });

  test("a compact tile carries the same controls", async () => {
    await mount(entity("lock.front", "locked"), "lock.front", { size: "compact" });
    expect(button(en.homeAutomation.unlock)).toBeDefined();
    expect(tile().getAttribute("data-size")).toBe("compact");
  });

  test("a photo replaces the icon circle", async () => {
    await mount(entity("light.desk", "on"), "light.desk", { imageUrl: "/files/desk.jpg" });
    expect(tile().querySelector("img")?.getAttribute("src")).toBe("/files/desk.jpg");
    expect(tile().querySelector("[data-tile-icon]")).toBeNull();
  });

  test("a ValueTile shows its label and value in its tone", async () => {
    const { Zap } = require("lucide-react") as typeof import("lucide-react");
    await wrap(
      createElement(tiles.ValueTile, {
        icon: Zap,
        label: "Solar now",
        value: "2.4 kW",
        tone: "active",
        size: "regular",
      }),
    );
    expect(tile().getAttribute("data-tone")).toBe("active");
    expect(tile().textContent).toContain("Solar now");
    expect(tile().textContent).toContain("2.4 kW");
    expect(tile().querySelector("button")).toBeNull();
  });
});

/*
  The §6 gate, with the real runner rather than the stub: a button's meaning
  is unknown to the panel, so the tile's Press asks first, and a Cancel sends
  nothing at all.
*/
test.describe("EntityTile with the real runner", () => {
  let dom: DomRender;
  let client: QueryClient;
  let posted: HAServiceCall[];
  const realFetch = globalThis.fetch;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };

  test.beforeEach(async () => {
    posted = [];
    useFamilyStore.setState({ family: { id: "fam-entity-tile", name: "Test" } as Family });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/homeassistant/services")) {
        posted.push(JSON.parse(String(init?.body)) as HAServiceCall);
        return json({ success: true });
      }
      return emptyDatabaseAnswer(input) ?? json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client.clear();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  const host = async (subject: HAEntity) => {
    const { EntityTile } = require("../src/components/home-assistant/entity-tile") as Tiles;
    const { useEntityAction } = require("../src/hooks/use-entity-action") as typeof import("../src/hooks/use-entity-action");
    const states = new Map([[subject.entity_id, subject]]);
    function Host() {
      const action = useEntityAction(states);
      return createElement(
        Fragment,
        null,
        createElement(EntityTile, {
          entityId: subject.entity_id,
          entity: subject,
          displayState: action.displayState(subject.entity_id),
          unconfirmed: action.unconfirmed(subject.entity_id),
          name: "Subject",
          size: "regular",
          loading: false,
          onOpen: () => {},
          run: action.run,
        }),
        action.dialog,
      );
    }
    await dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          intlProps as ComponentProps<typeof NextIntlClientProvider>,
          createElement(Host),
        ),
      ),
    );
  };
  const tileButton = (text: string) =>
    Array.from(dom.document.querySelectorAll<HTMLButtonElement>("[data-tile] button")).find(
      (b) => b.textContent?.trim() === text,
    );
  const dialogButton = (text: string) =>
    Array.from(dom.document.querySelectorAll('[role="alertdialog"] button')).find(
      (b) => b.textContent?.trim() === text,
    ) as HTMLButtonElement | undefined;
  const waitFor = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 2_000; waited += 25) await dom.wait(25);
  };

  test("a water valve opens from the tile without a question", async () => {
    await host(entity("valve.garden", "closed", { device_class: "water", supported_features: 3 }));
    await act(async () => tileButton(en.homeAutomation.open)!.click());
    await waitFor(() => posted.length > 0);
    expect(dom.document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ domain: "valve", service: "open_valve", entity_id: "valve.garden" });
  });

  test("a gas valve asks from the tile, and Cancel sends nothing", async () => {
    await host(entity("valve.boiler", "closed", { device_class: "gas", supported_features: 3 }));
    await act(async () => tileButton(en.homeAutomation.open)!.click());
    await waitFor(() => dialogButton(en.common.cancel) !== undefined);
    expect(dialogButton(en.common.cancel), "the confirmation is up").toBeDefined();
    await act(async () => dialogButton(en.common.cancel)!.click());
    await dom.wait(50);
    expect(posted).toEqual([]);
  });

  test("a button asks first, and Cancel sends nothing", async () => {
    await host(entity("button.garage", "unknown"));
    const press = Array.from(dom.document.querySelectorAll<HTMLButtonElement>("[data-tile] button")).find(
      (b) => b.textContent?.trim() === en.homeAutomation.tile.press,
    )!;
    expect(press, "the tile has a Press control").toBeDefined();
    await act(async () => press.click());
    for (let waited = 0; !dialogButton(en.common.cancel) && waited < 2_000; waited += 25) await dom.wait(25);
    expect(dialogButton(en.common.cancel), "the confirmation is up").toBeDefined();
    expect(posted).toEqual([]);
    await act(async () => dialogButton(en.common.cancel)!.click());
    await dom.wait(50);
    expect(posted).toEqual([]);
  });
});
