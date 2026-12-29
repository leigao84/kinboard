import { test, expect } from "@playwright/test";
import { act, createElement, Fragment, type ComponentProps, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import en from "../messages/en.json";
import de from "../messages/de.json";
import fr from "../messages/fr.json";
import zh from "../messages/zh.json";
import { roomSummary } from "../src/lib/ha/room-summary";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import type { Family } from "../src/types/database";
import type { HAEntity } from "../src/types/home-assistant";

/*
  The room heading: what is on and open in a room, in one line under its
  name, and "All off" for its lights.

  roomSummary is pure and read directly. The heading is rendered for real in
  jsdom with the page's own wiring — useEntityAction against a stubbed
  services endpoint, and real tiles beside it — so "All off" is checked by
  what the household sees: one call, and both lamps off at once.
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

const LOCALES = { en, de, fr, zh };

const kitchen: HAEntity[] = [
  entity("light.ceiling", "on"),
  entity("light.counter", "on"),
  entity("light.hood", "off"),
  entity("sensor.kitchen_temp", "21.46", { device_class: "temperature", unit_of_measurement: "°C" }),
  entity("binary_sensor.kitchen_window", "on", { device_class: "window" }),
  entity("binary_sensor.kitchen_motion", "on", { device_class: "motion" }),
];

test.describe("roomSummary", () => {
  test("a room with two lamps on, a thermometer, an open window and someone moving", () => {
    expect(roomSummary(kitchen, "de")).toEqual({
      lightsOn: ["light.ceiling", "light.counter"],
      temperature: "21,5°C",
      openCount: 1,
      motion: true,
      switchesOn: [],
    });
  });

  test("an unreachable lamp is not on, and a room with nothing going on says nothing", () => {
    const quiet = [
      entity("light.a", "unavailable"),
      entity("light.b", "off"),
      entity("binary_sensor.door", "off", { device_class: "door" }),
      entity("binary_sensor.hall", "off", { device_class: "occupancy" }),
    ];
    expect(roomSummary(quiet, "en")).toEqual({
      lightsOn: [],
      temperature: null,
      openCount: 0,
      motion: false,
      switchesOn: [],
    });
  });

  test("the first thermometer with a reading counts; one without a reading is skipped", () => {
    const room = [
      entity("sensor.dead", "unavailable", { device_class: "temperature", unit_of_measurement: "°C" }),
      entity("sensor.humidity", "55", { device_class: "humidity", unit_of_measurement: "%" }),
      entity("sensor.live", "19", { device_class: "temperature", unit_of_measurement: "°C" }),
    ];
    expect(roomSummary(room, "en").temperature).toBe("19.0°C");
  });

  test("open counts doors, windows, garage doors and openings — not a smoke alarm, not a closed one", () => {
    const room = [
      entity("binary_sensor.door", "on", { device_class: "door" }),
      entity("binary_sensor.garage", "on", { device_class: "garage_door" }),
      entity("binary_sensor.hatch", "on", { device_class: "opening" }),
      entity("binary_sensor.smoke", "on", { device_class: "smoke" }),
      entity("cover.garage", "closed", { device_class: "garage" }),
    ];
    expect(roomSummary(room, "en").openCount).toBe(3);
  });

  test("an open cover counts only when it is a door, garage door, gate or window — a raised blind is not open", () => {
    // Blinds, shades, awnings and curtains stand "open" most of the day; a
    // heading that counted them would say "4 open" about a room with every
    // door shut (spec §6.5: open doors and windows).
    for (const device_class of ["blind", "shade", "awning", "curtain", "shutter", undefined]) {
      const room = [entity("cover.c", "open", device_class ? { device_class } : {})];
      expect(roomSummary(room, "en").openCount, String(device_class)).toBe(0);
    }
    for (const device_class of ["door", "garage", "gate", "window"]) {
      const room = [entity("cover.c", "open", { device_class })];
      expect(roomSummary(room, "en").openCount, device_class).toBe(1);
    }
  });

  test("a switch is in All off only when the family ticked it, and only while it is on", () => {
    // Switches are often plugs on a freezer or a router (spec §6.5): never by default.
    const room = [
      entity("switch.kettle", "on"),
      entity("switch.freezer", "on"),
      entity("switch.fan", "off"),
      entity("switch.heater", "unavailable"),
      entity("light.lamp", "on"),
    ];
    const ticked = new Set(["switch.kettle", "switch.fan", "switch.heater"]);
    expect(roomSummary(room, "en", ticked).switchesOn).toEqual(["switch.kettle"]);
    expect(roomSummary(room, "en", ticked).lightsOn).toEqual(["light.lamp"]);
    // Nothing ticked: no switch at all, however many are on.
    expect(roomSummary(room, "en").switchesOn).toEqual([]);
    // A tick on something that is not a switch does not put it in.
    expect(roomSummary([entity("input_boolean.x", "on")], "en", new Set(["input_boolean.x"])).switchesOn).toEqual([]);
  });

  test("presence and occupancy count as motion", () => {
    expect(roomSummary([entity("binary_sensor.p", "on", { device_class: "presence" })], "en").motion).toBe(true);
    expect(roomSummary([entity("binary_sensor.o", "on", { device_class: "occupancy" })], "en").motion).toBe(true);
  });
});

test.describe("Room heading", () => {
  let dom: DomRender;
  let client: QueryClient;
  let calls: Array<Record<string, unknown>>;
  /** What each service call asked for, without the family the runner stamps on it. */
  const sent = () => calls.map(({ family_id: _family, ...call }) => call);
  let serviceStatus: number;
  /** Domains whose calls Home Assistant refuses, on top of `serviceStatus`. */
  let refused: Set<string>;
  let failures: string[];
  /** Each failure toast's sonner id; toasts sharing one replace each other, so they are one on screen. */
  let failureIds: unknown[];
  let Harness: (props: { states: HAEntity[]; ticked?: ReadonlySet<string> }) => ReactNode;
  const realFetch = globalThis.fetch;
  const realError = toast.error;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };

  test.beforeEach(async () => {
    calls = [];
    serviceStatus = 200;
    refused = new Set();
    failures = [];
    failureIds = [];
    useFamilyStore.setState({ family: { id: "fam-room-heading", name: "Test" } as Family });
    (toast as { error: unknown }).error = (message: unknown, options?: { id?: unknown }) => {
      failures.push(String(message));
      failureIds.push(options?.id);
      return 0;
    };
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/homeassistant/services")) {
        const call = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push(call);
        return serviceStatus === 200 && !refused.has(String(call.domain))
          ? json({ success: true })
          : json({ error: "Service call failed" }, serviceStatus === 200 ? 500 : serviceStatus);
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    dom = await domRender();
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const { useEntityAction } = require("../src/hooks/use-entity-action") as typeof import("../src/hooks/use-entity-action");
    const { RoomStatus } = require("../src/components/home-assistant/room-status") as typeof import("../src/components/home-assistant/room-status");
    const { EntityTile } = require("../src/components/home-assistant/entity-tile") as typeof import("../src/components/home-assistant/entity-tile");
    // The page's wiring: the hook over the poll, the heading reading what the
    // tiles show (guesses included), the tiles beside it.
    Harness = function Harness({ states, ticked }) {
      const action = useEntityAction(new Map(states.map((e) => [e.entity_id, e])));
      const shown = states.map((e) => {
        const s = action.displayState(e.entity_id);
        return s === undefined || s === e.state ? e : { ...e, state: s };
      });
      return createElement(
        Fragment,
        null,
        createElement(RoomStatus, {
          entities: shown,
          intlLocale: "en",
          roomName: "Kitchen",
          runMany: action.runMany,
          allOffSwitches: ticked,
        }),
        ...states.map((e) =>
          createElement(EntityTile, {
            key: e.entity_id,
            entityId: e.entity_id,
            entity: e,
            displayState: action.displayState(e.entity_id),
            unconfirmed: action.unconfirmed(e.entity_id),
            name: e.entity_id,
            size: "regular",
            loading: false,
            onOpen: () => {},
            run: action.run,
          }),
        ),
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

  const mount = (states: HAEntity[], ticked?: ReadonlySet<string>) =>
    dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          intlProps as ComponentProps<typeof NextIntlClientProvider>,
          createElement(Harness, { states, ticked }),
        ),
      ),
    );
  const r = en.homeAutomation.room;
  const status = () => dom.document.querySelector<HTMLElement>("[data-room-status]");
  const allOffButton = () =>
    Array.from(dom.document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === r.allOff,
    );
  const toneOf = (id: string) =>
    Array.from(dom.document.querySelectorAll<HTMLElement>("[data-tile]")).find(
      (t) => t.getAttribute("aria-label") === id || t.textContent?.includes(id),
    )?.getAttribute("data-tone");

  test("says what is on and open, in the screen's words", async () => {
    await mount(kitchen);
    const text = status()?.textContent ?? "";
    expect(text).toContain("2 lights on");
    expect(text).toContain("21.5°C");
    expect(text).toContain("1 open");
    expect(text).toContain(r.motion);
    expect(allOffButton(), "All off with lamps on").toBeDefined();
  });

  test("All off says what it turns off: its own words first (WCAG 2.5.3), then the lights, the switches and the room", async () => {
    const label = () => allOffButton()!.getAttribute("aria-label")!;
    await mount(kitchen);
    expect(allOffButton()!.textContent!.trim()).toBe(r.allOff);
    expect(label()).toBe("All off: turns off 2 lights in Kitchen");
    await mount(
      [entity("light.ceiling", "on"), entity("switch.kettle", "on"), entity("switch.fan", "on")],
      new Set(["switch.kettle", "switch.fan"]),
    );
    expect(label()).toBe("All off: turns off 1 light and 2 switches in Kitchen");
    await mount([entity("switch.kettle", "on")], new Set(["switch.kettle"]));
    expect(label()).toBe("All off: turns off 1 switch in Kitchen");
  });

  test("the All off label exists in every language, starts with the button's words and names the room", () => {
    for (const [locale, messages] of Object.entries(LOCALES)) {
      const room = messages.homeAutomation.room;
      expect(room.allOffLabel.startsWith(room.allOff), locale).toBe(true);
      for (const arg of ["{room}", "lights, plural", "switches, plural", "what, select"]) {
        expect(room.allOffLabel, `${locale}: ${arg}`).toContain(arg);
      }
    }
  });

  test("no lamp on: no All off, and no lights chip", async () => {
    await mount([entity("light.hood", "off"), entity("light.dead", "unavailable")]);
    expect(allOffButton()).toBeUndefined();
    expect(status()?.textContent ?? "").not.toContain("light");
  });

  test("All off sends one call with both lamps and both tiles go off at once", async () => {
    await mount(kitchen);
    expect(toneOf("light.ceiling")).toBe("active");
    expect(toneOf("light.counter")).toBe("active");
    await act(async () => allOffButton()!.click());
    await dom.wait(20);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      domain: "light",
      service: "turn_off",
      entity_id: ["light.ceiling", "light.counter"],
    });
    expect(toneOf("light.ceiling")).toBe("idle");
    expect(toneOf("light.counter")).toBe("idle");
    expect(allOffButton(), "nothing left to turn off").toBeUndefined();
  });

  test("a refused All off puts both lamps back and says so once", async () => {
    serviceStatus = 500;
    await mount(kitchen);
    await act(async () => allOffButton()!.click());
    await dom.wait(20);
    expect(calls).toHaveLength(1);
    expect(toneOf("light.ceiling")).toBe("active");
    expect(toneOf("light.counter")).toBe("active");
    expect(failures).toEqual([en.homeAutomation.controlFailed]);
  });

  test("a room with only a ticked switch on shows All off, and it sends exactly one switch.turn_off with that switch", async () => {
    await mount([entity("switch.kettle", "on"), entity("light.hood", "off")], new Set(["switch.kettle"]));
    expect(allOffButton(), "All off for the ticked switch").toBeDefined();
    await act(async () => allOffButton()!.click());
    await dom.wait(20);
    expect(sent()).toEqual([{ domain: "switch", service: "turn_off", entity_id: ["switch.kettle"] }]);
    expect(toneOf("switch.kettle")).toBe("idle");
    expect(allOffButton(), "nothing left to turn off").toBeUndefined();
  });

  test("an unticked switch is never sent, and a ticked one that is off or unreachable is not either", async () => {
    await mount(
      [
        entity("light.ceiling", "on"),
        entity("switch.kettle", "on"),
        entity("switch.freezer", "on"),
        entity("switch.fan", "off"),
        entity("switch.heater", "unavailable"),
      ],
      new Set(["switch.kettle", "switch.fan", "switch.heater"]),
    );
    await act(async () => allOffButton()!.click());
    await dom.wait(20);
    expect(calls).toHaveLength(2);
    expect(sent()).toContainEqual({ domain: "light", service: "turn_off", entity_id: ["light.ceiling"] });
    expect(sent()).toContainEqual({ domain: "switch", service: "turn_off", entity_id: ["switch.kettle"] });
    expect(JSON.stringify(calls)).not.toContain("switch.freezer");
    // The freezer's plug stays on.
    expect(toneOf("switch.freezer")).toBe("active");
  });

  test("lamps and a ticked switch, only the switch refused: only the switch tile goes back", async () => {
    refused = new Set(["switch"]);
    await mount([entity("light.ceiling", "on"), entity("light.counter", "on"), entity("switch.kettle", "on")], new Set(["switch.kettle"]));
    await act(async () => allOffButton()!.click());
    await dom.wait(20);
    expect(calls).toHaveLength(2);
    expect(toneOf("light.ceiling")).toBe("idle");
    expect(toneOf("light.counter")).toBe("idle");
    expect(toneOf("switch.kettle")).toBe("active");
    expect(failures).toEqual([en.homeAutomation.controlFailed]);
  });

  test("both calls refused: every tile goes back, and the household sees one toast, not two", async () => {
    serviceStatus = 500;
    await mount([entity("light.ceiling", "on"), entity("switch.kettle", "on")], new Set(["switch.kettle"]));
    await act(async () => allOffButton()!.click());
    await dom.wait(20);
    expect(calls).toHaveLength(2);
    expect(toneOf("light.ceiling")).toBe("active");
    expect(toneOf("switch.kettle")).toBe("active");
    expect(failures).toHaveLength(2);
    // Sonner shows one toast per id: both carry the same one, so the second replaces the first.
    expect(failureIds.every((id) => typeof id === "string" && id.length > 0), String(failureIds)).toBe(true);
    expect(new Set(failureIds).size).toBe(1);
  });

  test("an unticked switch on its own gives no All off", async () => {
    await mount([entity("switch.freezer", "on")]);
    expect(allOffButton()).toBeUndefined();
  });
});
