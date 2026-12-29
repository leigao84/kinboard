import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { domRender, type DomRender } from "./helpers/dom-render";
import { detailSheetAtOnce, homeAssistantPartsAtOnce } from "./helpers/on-demand";
import type { CatalogueItem, Family, Room, Vehicle } from "../src/types/database";
import type { HAEntity } from "../src/types/home-assistant";
import { settingRows } from "./helpers/setting-rows";

/*
  The Home screen's device menu (the light-bulb button, components/
  floating-lights-fab.tsx): the room screen in miniature. Rendered for real in
  jsdom over stubbed endpoints — the rooms, the catalogue, the Home Assistant
  setting, the family's one poll and the services endpoint — so every claim is
  checked by what is on screen and by the calls that go out.

  What it is now: the favourites first, then a tab for all rooms, one per room
  with devices and "No room"; every device as the room screen's own tile; a
  tap on a tile opens the detail sheet; "All off" is the room screen's; every
  control goes through the one runner (useEntityAction) the room screen uses.
*/

const FAMILY = "fam-ha-menu";
const fab = en.homeAutomation.fab;
const failedWords = en.homeAutomation.controlFailed;

interface Call {
  family_id?: string;
  domain: string;
  service: string;
  entity_id?: string | string[];
  service_data?: Record<string, unknown>;
}

const room = (id: string, name: string, position: number): Room => ({
  id,
  name,
  position,
  family_id: FAMILY,
  icon: null,
  color: null,
  created_at: "",
  updated_at: "",
});

const row = (id: string, name: string, over: Partial<CatalogueItem> = {}): CatalogueItem => ({
  id,
  name,
  kind: "ha_entity",
  entity_id: null,
  builtin_key: null,
  family_id: FAMILY,
  room: null,
  room_id: null,
  position: 0,
  favourite: false,
  favourite_position: null,
  all_off: false,
  image_url: null,
  created_at: "",
  updated_at: "",
  ...over,
});

const state = (id: string, value: string, attributes: Record<string, unknown> = {}): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: id,
  state: value,
  attributes: { friendly_name: id, ...attributes },
  last_changed: "2026-12-07T10:00:00Z",
});

/** A car as GET /api/vehicles sends it; `config` names the entities it reads. */
const car = (id: string, nickname: string, config: Record<string, unknown>, position = 0): Vehicle => ({
  id,
  nickname,
  config: config as Vehicle["config"],
  vendor: "generic-ev",
  family_id: FAMILY,
  color: null,
  image_url: null,
  position,
  created_at: "",
  updated_at: "",
});

/** Model Y at 64 %, charging; its entities ride in the family's one poll. */
const MODEL_Y = car("v-y", "Model Y", { battery_level: "sensor.y_battery", charging_state: "sensor.y_charging" }, 0);
/** A Zoe whose battery Home Assistant does not report: a dash, and nothing said about charging. */
const ZOE = car("v-zoe", "Zoe", { battery_level: "sensor.zoe_battery" }, 1);
/** Plugged in, not charging: the plug entity says so. */
const ID3 = car("v-id3", "ID.3", { battery_level: "sensor.id3_battery", charging_state: "sensor.id3_charging", plugged_in: "binary_sensor.id3_plug" }, 2);
const KONA = car("v-kona", "Kona", { battery_level: "sensor.kona_battery" }, 3);
/** Saved, but nothing picked yet: not a car the line can say anything about. */
const BARE = car("v-bare", "Bare", {}, 4);

const ROOMS = [room("r-kitchen", "Kitchen", 0), room("r-hall", "Hall", 1), room("r-attic", "Attic", 2)];

/*
  As GET /api/catalogue sends it: by position across the whole family, while
  positions count within a room (#855) — so the rooms come interleaved.
*/
const FULL_CATALOGUE: CatalogueItem[] = [
  row("c-ceiling", "Ceiling", { entity_id: "light.kitchen_a", room_id: "r-kitchen", position: 0, favourite: true, favourite_position: 1 }),
  row("c-hall", "Hall lamp", { entity_id: "light.hall", room_id: "r-hall", position: 0 }),
  row("c-counter", "Counter", { entity_id: "light.kitchen_b", room_id: "r-kitchen", position: 1 }),
  row("c-lock", "Front door", { entity_id: "lock.front", room_id: "r-hall", position: 1 }),
  row("c-kettle", "Kettle", { entity_id: "switch.kettle", room_id: "r-kitchen", position: 2, all_off: true }),
  row("c-blind", "Blind", { entity_id: "cover.hall_blind", room_id: "r-hall", position: 2 }),
  row("c-fan", "Fan", { entity_id: "switch.fan", room_id: "r-kitchen", position: 3 }),
  row("c-temp", "Hall temperature", { entity_id: "sensor.hall_temp", room_id: "r-hall", position: 3 }),
  // A favourite Home Assistant no longer reports.
  row("c-ghost", "Ghost lamp", { entity_id: "light.ghost", room_id: "r-kitchen", position: 4, favourite: true, favourite_position: 0 }),
  // Carried over from an old dashboard card: a device with no room.
  row("c-loose", "Loose lamp", { entity_id: "light.loose", position: 0 }),
  // Not a device: nothing to show in a menu of controls.
  row("c-bike", "Bike", { kind: "builtin", builtin_key: "bike", room_id: "r-kitchen", position: 5 }),
];

const STATES: HAEntity[] = [
  state("light.kitchen_a", "on", { supported_color_modes: ["brightness"], brightness: 128 }),
  state("light.kitchen_b", "on", { supported_color_modes: ["brightness"], brightness: 128 }),
  state("light.hall", "off", { supported_color_modes: ["brightness"] }),
  state("light.loose", "on", { supported_color_modes: ["onoff"] }),
  state("switch.kettle", "on"),
  state("switch.fan", "on"),
  state("lock.front", "locked"),
  state("cover.hall_blind", "open", { supported_features: 15, current_position: 100 }),
  state("sensor.hall_temp", "21.5", { unit_of_measurement: "°C", device_class: "temperature" }),
  state("sensor.y_battery", "64.4", { unit_of_measurement: "%", device_class: "battery" }),
  state("sensor.y_charging", "charging"),
  state("sensor.id3_battery", "80", { unit_of_measurement: "%", device_class: "battery" }),
  state("sensor.id3_charging", "complete"),
  state("binary_sensor.id3_plug", "on"),
  state("sensor.kona_battery", "41", { unit_of_measurement: "%", device_class: "battery" }),
];

test.describe("the Home screen's device menu", () => {
  let dom: DomRender;
  let client: QueryClient;
  let mounted = false;
  let calls: Call[];
  let requests: string[];
  let serviceStatus: number;
  let statesStatus: number;
  /** The states route's error code, when it fails: `ha_token_rejected` for a refused token. */
  let statesCode: string | undefined;
  let roomsStatus: number;
  let failures: string[];
  /** Toast ids: sonner shows one toast per id, so two refusals under one id are one toast. */
  let failureIds: Set<string>;
  let settings: Record<string, unknown> | null;
  let catalogue: CatalogueItem[];
  let vehicles: Vehicle[];
  /** What the family's one poll answers. */
  let states: HAEntity[];
  /** The family's enabled_plugins setting; null is none saved (every default-on plugin on). */
  let enabledPlugins: Record<string, boolean> | null;
  const realFetch = globalThis.fetch;
  const realError = toast.error;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
  };

  type HaRooms = ReturnType<typeof import("../src/hooks/use-ha-rooms").useHaRooms>;

  /** The menu, and as many other surfaces reading the hook as `alongside` asks for. */
  async function mount(alongside: Array<(r: HaRooms) => unknown> = []) {
    dom = await domRender();
    mounted = true;
    // Required only now, with a document present: Radix decides at load time
    // whether layout effects run, and without them its portal never mounts,
    // so the menu's sheet would never open. Another spec in this worker may
    // have loaded Radix (or a component on it) without a document already,
    // so those copies are dropped and loaded again here.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    detailSheetAtOnce();
    homeAssistantPartsAtOnce();
    const { FloatingLightsFab } = require("../src/components/floating-lights-fab") as typeof import("../src/components/floating-lights-fab");
    const { useHaRooms } = require("../src/hooks/use-ha-rooms") as typeof import("../src/hooks/use-ha-rooms");
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const others = alongside.map((probe, i) =>
      createElement(
        function Other() {
          const r = useHaRooms();
          return createElement("pre", { "data-probe": String(i) }, JSON.stringify(probe(r) ?? null));
        },
        { key: `other-${i}` },
      ),
    );
    await dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          NextIntlClientProvider,
          intlProps as ComponentProps<typeof NextIntlClientProvider>,
          createElement(FloatingLightsFab, { key: "fab" }),
          ...others,
        ),
      ),
    );
    await dom.wait(50);
  }

  test.beforeEach(() => {
    calls = [];
    requests = [];
    serviceStatus = 200;
    statesStatus = 200;
    statesCode = undefined;
    roomsStatus = 200;
    failures = [];
    failureIds = new Set();
    settings = { url: "http://ha.local:8123", access_token: "••••", tile_run_tap_twice: false };
    catalogue = FULL_CATALOGUE;
    vehicles = [];
    states = STATES;
    enabledPlugins = null;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    (toast as { error: unknown }).error = (message: unknown, options?: { id?: string }) => {
      failures.push(String(message));
      failureIds.add(options?.id ?? `anonymous-${failures.length}`);
      return 0;
    };
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      requests.push(url);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/settings")) return json({ value: settings });
      if (url.startsWith("/api/rooms")) {
        return roomsStatus === 200 ? json({ rooms: ROOMS }) : json({ error: "boom" }, roomsStatus);
      }
      if (url.startsWith("/api/catalogue")) return json({ items: catalogue });
      if (url.startsWith("/api/vehicles")) return json({ vehicles });
      if (url.includes("/api/session/token")) {
        return json({ token: "family-token", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
      }
      // The enabled_plugins setting, read straight from PostgREST (useSetting).
      if (url.includes("/rest/v1/settings")) {
        return json(settingRows(url, (key) => (key === "enabled_plugins" ? enabledPlugins ?? undefined : undefined)));
      }
      // The family's one poll: every entity its screens use.
      if (url.startsWith("/api/homeassistant/family-states")) {
        return statesStatus === 200
          ? json({ entities: states, fetchedAt: "2026-12-07T10:00:05.000Z" })
          : json({ error: "Failed to connect to Home Assistant", ...(statesCode && { code: statesCode }) }, statesStatus);
      }
      if (url.startsWith("/api/homeassistant/services")) {
        calls.push(JSON.parse(String(init?.body)) as Call);
        return serviceStatus === 200
          ? json({ success: true })
          : json({ error: `Service call failed: ${serviceStatus}` }, serviceStatus);
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
  });

  test.afterEach(async () => {
    // Unmounted while the document is still there: Radix's focus scope
    // dispatches one last event a tick after its sheet goes.
    if (mounted) {
      await dom.render(null);
      await dom.wait(10);
      dom.close();
      client.clear();
      mounted = false;
    }
    globalThis.fetch = realFetch;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  const click = (el: Element) => act(async () => void (el as HTMLElement).click());
  /** Lets time pass until `ready` holds, for at most two seconds. */
  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 2_000; waited += 25) await dom.wait(25);
  };
  const trigger = () => dom.document.querySelector<HTMLButtonElement>(`button[aria-label="${fab.fabAria}"]`);
  const panel = () => dom.document.getElementById("lights-control-panel")!;
  const openMenu = async () => {
    await until(() => trigger() !== null);
    expect(trigger(), "the menu's button is shown").not.toBeNull();
    await click(trigger()!);
    // Open, and past the loading line: rooms, catalogue and states are in.
    await until(() => {
      const open = dom.document.getElementById("lights-control-panel");
      return !!open && !!open.querySelector("[data-menu-content]");
    });
    expect(panel().querySelector("[data-menu-content]"), "the menu drew its devices").not.toBeNull();
  };
  const tabs = () => Array.from(panel().querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]'));
  const tabNames = () => tabs().map((b) => b.textContent?.trim());
  const tab = (name: string) => tabs().find((b) => b.textContent?.trim() === name)!;
  const content = () => panel().querySelector("[data-menu-content]")!;
  const tileNames = (root: Element) =>
    Array.from(root.querySelectorAll("[data-tile]")).map(
      (t) => t.querySelector("[data-tile-open]")?.getAttribute("aria-label") ?? t.textContent,
    );
  const sections = () => Array.from(content().querySelectorAll<HTMLElement>("[data-menu-room]"));
  const tileOf = (name: string, root: Element = panel()) =>
    Array.from(root.querySelectorAll<HTMLElement>("[data-tile]")).find(
      (t) => t.querySelector("[data-tile-open]")?.getAttribute("aria-label") === name,
    )!;
  const otherDialogs = () =>
    Array.from(dom.document.querySelectorAll('[role="dialog"]')).filter((d) => d.id !== "lights-control-panel");

  test("an address without a token is not connected, as on the room screen", async () => {
    settings = { url: "http://ha.local:8123" };
    await mount();
    await dom.wait(150);
    expect(trigger()).toBeNull();
  });

  test("with no catalogue row behind a device there is no menu, and old dashboard light cards do not bring it back", async () => {
    catalogue = [row("c-bike", "Bike", { kind: "builtin", builtin_key: "bike" })];
    settings = {
      url: "http://ha.local:8123",
      access_token: "••••",
      dashboards: [{ id: "d1", name: "Old", position: 0, cards: [{ id: "k1", entity_id: "light.legacy", card_type: "light", position: 0 }] }],
    };
    await mount();
    await until(() => requests.some((u) => u.startsWith("/api/catalogue")));
    await dom.wait(200);
    expect(trigger()).toBeNull();
    // Nothing in the catalogue to ask about, and the dashboard's light is not asked for.
    expect(requests.filter((u) => u.startsWith("/api/homeassistant/family-states"))).toEqual([]);
  });

  test("the favourites come first, in the family's order, above the tabs", async () => {
    await mount();
    await openMenu();
    const row = panel().querySelector('[data-ha-row="favourites"]')!;
    expect(row, "the favourites row").not.toBeNull();
    expect(tileNames(row)).toEqual(["Ghost lamp", "Ceiling"]);
    const tablist = panel().querySelector('[role="tablist"]')!;
    expect(row.compareDocumentPosition(tablist) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("the favourites heading and the rooms' headings are one level, under the menu's title", async () => {
    await mount();
    await openMenu();
    const title = panel().querySelector("h2");
    expect(title?.textContent, "the menu's title").toContain(fab.sheetTitle);
    const favourites = panel().querySelector('[data-ha-row="favourites"] h2, [data-ha-row="favourites"] h3');
    expect(favourites?.tagName, "the favourites heading").toBe("H3");
    expect(sections().map((s) => s.querySelector("h2, h3")?.tagName)).toEqual(["H3", "H3", "H3"]);
  });

  test("no favourites, no favourites row", async () => {
    catalogue = FULL_CATALOGUE.map((r) => ({ ...r, favourite: false, favourite_position: null }));
    await mount();
    await openMenu();
    expect(panel().querySelector('[data-ha-row="favourites"]')).toBeNull();
  });

  test("the All tab lists the rooms with devices in their order, each headed, and No room last", async () => {
    await mount();
    await openMenu();
    expect(tabNames()).toEqual([fab.allRoomsTab, "Kitchen", "Hall", en.homeAutomation.unroomed]);
    expect(tab(fab.allRoomsTab).getAttribute("aria-selected")).toBe("true");
    expect(sections().map((s) => s.querySelector("h3")?.textContent)).toEqual([
      "Kitchen",
      "Hall",
      en.homeAutomation.unroomed,
    ]);
    // Each room's tiles in its own order; the bike is not a device.
    expect(tileNames(sections()[0])).toEqual(["Ceiling", "Counter", "Kettle", "Fan", "Ghost lamp"]);
    expect(tileNames(sections()[1])).toEqual(["Hall lamp", "Front door", "Blind", "Hall temperature"]);
    expect(tileNames(sections()[2])).toEqual(["Loose lamp"]);
  });

  test("a room tab lists only that room's tiles", async () => {
    await mount();
    await openMenu();
    await click(tab("Hall"));
    await dom.wait(50);
    expect(tab("Hall").getAttribute("aria-selected")).toBe("true");
    expect(tileNames(content())).toEqual(["Hall lamp", "Front door", "Blind", "Hall temperature"]);
  });

  test("every domain is a tile: a switch, a lock, a cover and a sensor", async () => {
    await mount();
    await openMenu();
    for (const name of ["Kettle", "Front door", "Blind", "Hall temperature"]) {
      const tile = tileOf(name, content());
      expect(tile, name).toBeTruthy();
      expect(tile.getAttribute("data-size"), name).toBe("compact");
    }
    expect(tileOf("Hall temperature", content()).textContent).toContain("21.5");
  });

  test("No room is there only when a device has no room", async () => {
    catalogue = FULL_CATALOGUE.filter((r) => r.id !== "c-loose");
    await mount();
    await openMenu();
    expect(tabNames()).toEqual([fab.allRoomsTab, "Kitchen", "Hall"]);
  });

  test("a family whose devices all have no room opens on No room, with every one of them", async () => {
    catalogue = FULL_CATALOGUE.filter((r) => r.entity_id).map((r) => ({ ...r, room_id: null, favourite: false }));
    await mount();
    await openMenu();
    expect(tab(en.homeAutomation.unroomed).getAttribute("aria-selected")).toBe("true");
    expect(tileNames(content()).length).toBe(10);
  });

  test("a tap on a tile opens its detail sheet, the room as its subtitle", async () => {
    await mount();
    await openMenu();
    await click(tab("Kitchen"));
    await dom.wait(50);
    await click(tileOf("Counter", content()).querySelector("[data-tile-open]")!);
    await until(() => otherDialogs().length > 0);
    const sheet = otherDialogs()[0];
    expect(sheet, "the detail sheet").toBeTruthy();
    expect(sheet.textContent).toContain("Counter");
    expect(sheet.textContent).toContain("Kitchen");
    expect(calls).toEqual([]);
  });

  test("a tile's toggle acts at once and opens nothing", async () => {
    await mount();
    await openMenu();
    await click(tab("Kitchen"));
    await dom.wait(50);
    const toggle = tileOf("Counter", content()).querySelector<HTMLButtonElement>('button[role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await click(toggle);
    await dom.wait(50);
    expect(calls).toEqual([{ family_id: FAMILY, domain: "light", service: "turn_off", entity_id: "light.kitchen_b" }]);
    expect(otherDialogs()).toEqual([]);
    expect(toggle.getAttribute("aria-checked"), "the guess shows at once").toBe("false");
  });

  test("All off in a room: one call for the lit lights and one for the ticked switches that are on", async () => {
    await mount();
    await openMenu();
    await click(tab("Kitchen"));
    await dom.wait(50);
    const allOff = Array.from(content().querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === en.homeAutomation.room.allOff,
    );
    expect(allOff).toHaveLength(1);
    await click(allOff[0]);
    await dom.wait(50);
    // The fan is on but not ticked; the ghost lamp is not reported, so never sent.
    expect(calls).toEqual([
      { family_id: FAMILY, domain: "light", service: "turn_off", entity_id: ["light.kitchen_a", "light.kitchen_b"] },
      { family_id: FAMILY, domain: "switch", service: "turn_off", entity_id: ["switch.kettle"] },
    ]);
    expect(failures).toEqual([]);
  });

  test("a refused All off says so once, and the lamps and the kettle go back to on", async () => {
    serviceStatus = 502;
    await mount();
    await openMenu();
    await click(tab("Kitchen"));
    await dom.wait(50);
    const allOff = Array.from(content().querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === en.homeAutomation.room.allOff,
    )!;
    await click(allOff);
    await dom.wait(100);
    expect(calls).toHaveLength(2);
    // Both calls refused, one toast: the runner raises them under one id.
    expect(new Set(failures)).toEqual(new Set([failedWords]));
    expect(failureIds.size).toBe(1);
    for (const name of ["Ceiling", "Counter", "Kettle"]) {
      const toggle = tileOf(name, content()).querySelector('button[role="switch"]')!;
      expect(toggle.getAttribute("aria-checked"), name).toBe("true");
    }
  });

  test("a device Home Assistant no longer reports says Not reachable and offers no control", async () => {
    await mount();
    await openMenu();
    const ghost = tileOf("Ghost lamp", content());
    expect(ghost.textContent).toContain(en.homeAutomation.unavailable);
    const toggle = ghost.querySelector<HTMLButtonElement>('button[role="switch"]');
    expect(toggle === null || toggle.disabled).toBe(true);
  });

  test("the header links to the room screen, and its cog to the catalogue", async () => {
    await mount();
    await openMenu();
    const open = Array.from(panel().querySelectorAll("a")).find((a) => a.textContent?.trim() === fab.openRoomScreen)!;
    expect(open.getAttribute("href")).toBe("/home-automation");
    const cog = panel().querySelector(`a[aria-label="${fab.settingsAria}"]`)!;
    expect(cog.getAttribute("href")).toBe("/settings/catalogue");
  });

  test("the badge counts the lights on across the catalogue", async () => {
    await mount();
    await openMenu();
    // Ceiling, Counter and the loose lamp; the hall lamp is off, the ghost unknown.
    expect(panel().textContent).toContain("3 lights on");
  });

  test("a failed poll over a reading keeps the tiles and says so", async () => {
    await mount();
    await openMenu();
    statesStatus = 502;
    await act(async () => void (await client.refetchQueries({ queryKey: ["ha-states"] })));
    await until(() => panel().querySelector('[role="alert"]') !== null);
    expect(panel().querySelector('[role="alert"]')?.textContent).toContain(en.homeAutomation.unreachableTitle);
    expect(tileNames(content()).length).toBeGreaterThan(0);
  });

  /** Opens the menu when it can only show a failure: there are no devices to wait for. */
  const openFailedMenu = async () => {
    await until(() => trigger() !== null);
    await click(trigger()!);
    await until(() => !!dom.document.getElementById("lights-control-panel")?.querySelector('[role="alert"]'));
    return panel().querySelector('[role="alert"]')!;
  };

  test("a first poll Home Assistant answers with a refused token says so, with the way to reconnect", async () => {
    statesStatus = 502;
    statesCode = "ha_token_rejected";
    await mount();
    const alert = await openFailedMenu();
    expect(alert.textContent).toContain(en.homeAutomation.tokenRejectedTitle);
    expect(alert.textContent).toContain(en.homeAutomation.tokenRejectedBody);
    expect(alert.textContent).not.toContain(en.homeAutomation.unreachableTitle);
    const link = alert.querySelector("a")!;
    expect(link.textContent).toBe(en.homeAutomation.tokenRejectedAction);
    expect(link.getAttribute("href")).toBe("/settings/homeassistant");
  });

  test("rooms that cannot be read say so, not that Home Assistant is unreachable", async () => {
    roomsStatus = 500;
    await mount();
    const alert = await openFailedMenu();
    expect(alert.textContent).toContain(en.homeAutomation.roomsUnavailable);
    expect(alert.textContent).not.toContain(en.homeAutomation.unreachableTitle);
    expect(Array.from(alert.querySelectorAll("button")).map((b) => b.textContent?.trim())).toEqual([
      en.homeAutomation.unreachableRetry,
    ]);
  });

  test("a first poll that fails for any other reason is unreachable, with Retry", async () => {
    statesStatus = 502;
    await mount();
    const alert = await openFailedMenu();
    expect(alert.textContent).toContain(en.homeAutomation.unreachableTitle);
    expect(Array.from(alert.querySelectorAll("button")).map((b) => b.textContent?.trim())).toEqual([
      en.homeAutomation.unreachableRetry,
    ]);
  });

  test("the menu and a room screen open together share the one poll", async () => {
    await mount([(r) => r.stateByEntity.size]);
    await openMenu();
    await until(() => dom.document.querySelector('[data-probe="0"]')?.textContent === "9");
    expect(dom.document.querySelector('[data-probe="0"]')?.textContent).toBe("9");
    expect(requests.filter((u) => u.startsWith("/api/homeassistant/family-states"))).toHaveLength(1);
    const keys = client.getQueryCache().findAll({ queryKey: ["ha-states"] }).map((q) => JSON.stringify(q.queryKey));
    expect(keys).toEqual([JSON.stringify(["ha-states", FAMILY])]);
  });

  /* The cars line: how each car is doing, one link to /vehicles, above the favourites. */
  const carsLine = () => panel().querySelector<HTMLAnchorElement>("[data-cars-line]");
  const carRows = () =>
    Array.from(carsLine()?.querySelectorAll("[data-car-row]") ?? []).map((r) => r.textContent?.replace(/\s+/g, " ").trim());
  /** Opens the menu and waits for the cars line, which may be all it shows. */
  const openForCars = async () => {
    await until(() => trigger() !== null);
    expect(trigger(), "the menu's button is shown").not.toBeNull();
    await click(trigger()!);
    await until(() => !!dom.document.getElementById("lights-control-panel")?.querySelector("[data-cars-line] [data-car-row]"));
    // The readings are in once the poll has answered.
    await until(() => requests.some((u) => u.startsWith("/api/homeassistant/family-states")));
    await dom.wait(50);
  };

  test("a configured car is one line, its charge and that it charges, linking to /vehicles", async () => {
    vehicles = [MODEL_Y];
    await mount();
    await openForCars();
    await until(() => carRows()[0] === "Model Y · 64% · charging");
    expect(carRows()).toEqual(["Model Y · 64% · charging"]);
    expect(carsLine()!.getAttribute("href")).toBe("/vehicles");
    // Under the header, above the favourites.
    const favourites = panel().querySelector('[data-ha-row="favourites"]')!;
    expect(carsLine()!.compareDocumentPosition(favourites) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("tapping the cars line closes the menu", async () => {
    vehicles = [MODEL_Y];
    await mount();
    await openForCars();
    expect(trigger()!.getAttribute("aria-expanded")).toBe("true");
    await click(carsLine()!);
    await until(() => trigger()?.getAttribute("aria-expanded") === "false");
    expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
  });

  test("a battery Home Assistant does not report is a dash, and nothing is said about charging", async () => {
    vehicles = [ZOE];
    await mount();
    await openForCars();
    expect(carRows()).toEqual(["Zoe · —"]);
  });

  test("plugged in and not charging says plugged in; no charging entity says nothing", async () => {
    vehicles = [ID3, KONA];
    await mount();
    await openForCars();
    await until(() => carRows()[0]?.includes("80") ?? false);
    expect(carRows()).toEqual(["ID.3 · 80% · plugged in", "Kona · 41%"]);
  });

  test("no vehicles, no cars line", async () => {
    await mount();
    await openMenu();
    expect(carsLine()).toBeNull();
  });

  test("a car with nothing picked yet is not a line", async () => {
    vehicles = [BARE];
    await mount();
    await openMenu();
    expect(carsLine()).toBeNull();
  });

  test("with the vehicles plugin off there is no cars line", async () => {
    vehicles = [MODEL_Y];
    enabledPlugins = { vehicles: false };
    await mount();
    await openMenu();
    await until(() => requests.some((u) => u.includes("/rest/v1/settings")));
    await dom.wait(100);
    expect(carsLine()).toBeNull();
  });

  test("a family with a car and no device in the catalogue gets the menu, with only the cars line", async () => {
    catalogue = [row("c-bike", "Bike", { kind: "builtin", builtin_key: "bike" })];
    vehicles = [MODEL_Y];
    await mount();
    await openForCars();
    await until(() => carRows()[0] === "Model Y · 64% · charging");
    expect(carRows()).toEqual(["Model Y · 64% · charging"]);
    expect(panel().querySelector('[role="tablist"]'), "no room tabs").toBeNull();
    expect(panel().querySelector('[data-ha-row="favourites"]'), "no favourites").toBeNull();
    expect(panel().querySelector("[data-menu-content]"), "no rooms").toBeNull();
    expect(panel().querySelector("[data-tile]"), "no tiles").toBeNull();
    // No lights, no lights badge, on the button or in the header.
    expect(panel().textContent).not.toContain("lights on");
    expect(trigger()!.querySelector(".bg-state-light")).toBeNull();
    // No devices, no room screen to open; the cog to add some stays.
    const links = Array.from(panel().querySelectorAll("a"));
    expect(links.some((l) => l.textContent?.trim() === fab.openRoomScreen), "no Open room screen").toBe(false);
    expect(panel().querySelector(`a[aria-label="${fab.settingsAria}"]`)?.getAttribute("href")).toBe("/settings/catalogue");
  });

  test("no device in the catalogue and no configured car: no menu", async () => {
    catalogue = [row("c-bike", "Bike", { kind: "builtin", builtin_key: "bike" })];
    vehicles = [BARE];
    await mount();
    await until(() => requests.some((u) => u.startsWith("/api/vehicles")));
    await dom.wait(200);
    expect(trigger()).toBeNull();
  });

  test("a car, the vehicles plugin off and no devices: no menu", async () => {
    catalogue = [];
    vehicles = [MODEL_Y];
    enabledPlugins = { vehicles: false };
    await mount();
    await until(() => requests.some((u) => u.includes("/rest/v1/settings")));
    await dom.wait(200);
    expect(trigger()).toBeNull();
  });

  test("four cars: three lines and +1", async () => {
    vehicles = [MODEL_Y, ID3, KONA, { ...ZOE, position: 3 }];
    await mount();
    await openForCars();
    expect(carRows()).toHaveLength(3);
    expect(carRows().map((r) => r?.split(" · ")[0])).toEqual(["Model Y", "ID.3", "Kona"]);
    expect(carsLine()!.querySelector("[data-cars-more]")?.textContent?.trim()).toBe("+1");
  });

  test("the menu and its cars line read the one poll", async () => {
    vehicles = [MODEL_Y, ID3];
    await mount([(r) => r.stateByEntity.size]);
    await openForCars();
    await until(() => carRows()[0] === "Model Y · 64% · charging");
    expect(carRows()[0]).toBe("Model Y · 64% · charging");
    expect(requests.filter((u) => u.startsWith("/api/homeassistant/family-states"))).toHaveLength(1);
    const keys = client.getQueryCache().findAll({ queryKey: ["ha-states"] }).map((q) => JSON.stringify(q.queryKey));
    expect(keys).toEqual([JSON.stringify(["ha-states", FAMILY])]);
  });

  /*
    The energy line: what the house is doing right now, one link to /energy,
    above the cars line. It reads the family's one poll, as the cars do.
  */
  const ENERGY_CONFIG = {
    solar_power: "sensor.menu_solar",
    home_consumption: "sensor.menu_house",
    battery_soc: "sensor.menu_soc",
  };
  const ENERGY_STATES: HAEntity[] = [
    state("sensor.menu_solar", "3200", { unit_of_measurement: "W", device_class: "power" }),
    // A kW sensor: read as kW, not as 1.1 W.
    state("sensor.menu_house", "1.1", { unit_of_measurement: "kW", device_class: "power" }),
    state("sensor.menu_soc", "64", { unit_of_measurement: "%", device_class: "battery" }),
  ];
  const withEnergy = (over: Record<string, unknown> = {}) => {
    settings = { ...settings, energy_config: { ...ENERGY_CONFIG, ...over } };
    states = [...STATES, ...ENERGY_STATES];
  };
  const energyLine = () => panel().querySelector<HTMLAnchorElement>("[data-energy-line]");
  const energyText = () => energyLine()?.querySelector("[data-energy-now]")?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  /** Opens the menu and waits for the energy line's figures, which may be all it shows. */
  const openForEnergy = async () => {
    await until(() => trigger() !== null);
    expect(trigger(), "the menu's button is shown").not.toBeNull();
    await click(trigger()!);
    await until(() => !!dom.document.getElementById("lights-control-panel")?.querySelector("[data-energy-line] [data-energy-now]"));
    await until(() => requests.some((u) => u.startsWith("/api/homeassistant/family-states")));
    await dom.wait(50);
  };

  test("energy configured: one line of what the house does right now, linking to /energy, above the cars", async () => {
    withEnergy();
    vehicles = [MODEL_Y];
    await mount();
    await openForEnergy();
    await until(() => energyText() === "Solar 3.2 kW · Home 1.1 kW · Battery 64%");
    expect(energyText()).toBe("Solar 3.2 kW · Home 1.1 kW · Battery 64%");
    expect(energyLine()!.getAttribute("href")).toBe("/energy");
    await until(() => carsLine() !== null);
    expect(energyLine()!.compareDocumentPosition(carsLine()!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "above the cars line").toBeTruthy();
    const favourites = panel().querySelector('[data-ha-row="favourites"]')!;
    expect(energyLine()!.compareDocumentPosition(favourites) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "above the favourites").toBeTruthy();
  });

  test("tapping the energy line closes the menu", async () => {
    withEnergy();
    await mount();
    await openForEnergy();
    await click(energyLine()!);
    await until(() => trigger()?.getAttribute("aria-expanded") === "false");
    expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
  });

  test("a part Home Assistant does not report is left out of the line, not read as 0", async () => {
    withEnergy();
    states = states.map((e) => (e.entity_id === "sensor.menu_solar" ? { ...e, state: "unavailable" } : e));
    await mount();
    await openForEnergy();
    await until(() => energyText() === "Home 1.1 kW · Battery 64%");
    expect(energyText()).toBe("Home 1.1 kW · Battery 64%");
    expect(energyLine()!.textContent).not.toContain("Solar");
    expect(energyLine()!.textContent).not.toMatch(/\b0 W/);
  });

  test("no energy configured, no energy line", async () => {
    await mount();
    await openMenu();
    expect(energyLine()).toBeNull();
  });

  test("with the energy plugin off there is no energy line", async () => {
    withEnergy();
    enabledPlugins = { energy: false };
    await mount();
    await openMenu();
    await until(() => requests.some((u) => u.includes("/rest/v1/settings")));
    await dom.wait(100);
    expect(energyLine()).toBeNull();
  });

  test("a family with energy and no device or car gets the menu, with only the energy line", async () => {
    catalogue = [row("c-bike", "Bike", { kind: "builtin", builtin_key: "bike" })];
    withEnergy();
    await mount();
    await openForEnergy();
    await until(() => energyText() === "Solar 3.2 kW · Home 1.1 kW · Battery 64%");
    expect(energyText()).toBe("Solar 3.2 kW · Home 1.1 kW · Battery 64%");
    expect(carsLine(), "no cars line").toBeNull();
    expect(panel().querySelector('[role="tablist"]'), "no room tabs").toBeNull();
    expect(panel().querySelector("[data-menu-content]"), "no rooms").toBeNull();
    expect(panel().querySelector("[data-tile]"), "no tiles").toBeNull();
    const links = Array.from(panel().querySelectorAll("a"));
    expect(links.some((l) => l.textContent?.trim() === fab.openRoomScreen), "no Open room screen").toBe(false);
  });

  test("energy configured with the plugin off, and no devices or cars: no menu", async () => {
    catalogue = [];
    withEnergy();
    enabledPlugins = { energy: false };
    await mount();
    await until(() => requests.some((u) => u.includes("/rest/v1/settings")));
    await dom.wait(200);
    expect(trigger()).toBeNull();
  });

  test("the menu, its energy line and its cars line read the one poll", async () => {
    withEnergy();
    vehicles = [MODEL_Y];
    await mount([(r) => r.stateByEntity.size]);
    await openForEnergy();
    await until(() => energyText() === "Solar 3.2 kW · Home 1.1 kW · Battery 64%" && carRows()[0] === "Model Y · 64% · charging");
    expect(energyText()).toBe("Solar 3.2 kW · Home 1.1 kW · Battery 64%");
    expect(requests.filter((u) => u.startsWith("/api/homeassistant/family-states"))).toHaveLength(1);
    const keys = client.getQueryCache().findAll({ queryKey: ["ha-states"] }).map((q) => JSON.stringify(q.queryKey));
    expect(keys).toEqual([JSON.stringify(["ha-states", FAMILY])]);
  });
});
