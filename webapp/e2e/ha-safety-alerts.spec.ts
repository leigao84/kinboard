import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, useEffect, useState, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import en from "../messages/en.json";
import { useFamilyStore } from "../src/stores/family-store";
import { HA_TOKEN_REJECTED } from "../src/lib/ha-connection";
import { SAFETY_ALERT_CLASSES, isBurglarAlert, isSafetyAlert, safetyAlertsOn, toneFor } from "../src/lib/ha/domains";
import { screensaverAllowed } from "../src/lib/screensaver-gate";
import {
  ALL_CLEAR_MS,
  NO_TRACKER,
  dismissAllClear,
  observeSafety,
  shownAllClear,
  type SafetyObservation,
  type SafetyTracker,
} from "../src/lib/ha/safety-all-clear";
import { format as formatDate } from "date-fns";
import { SETTINGS_KEYS } from "../src/lib/settings-keys";
import { isSafetyBannerSkipPath } from "../src/lib/constants";
import { domRender, type DomRender } from "./helpers/dom-render";
import { detailSheetAtOnce } from "./helpers/on-demand";
import type { CatalogueItem, Family, Room } from "../src/types/database";
import type { HAEntity } from "../src/types/home-assistant";
import { settingRows } from "./helpers/setting-rows";

/*
  The live safety banner: every smoke, leak, gas and CO binary sensor Home
  Assistant reports as `on` puts a line at the top of every screen, wakes the
  screen from the screensaver, and goes away by itself when the sensor clears.
  It rides in the family's one poll (`["ha-states", familyId]`), never a poll
  of its own, and the family can switch it off (`ha_safety_alerts`, on when
  missing).

  The rules are pure and driven directly; the hook and the banner render for
  real in jsdom over stubbed endpoints, so every claim is checked by what is on
  screen and by the requests that go out.
*/

const FAMILY = "fam-ha-safety";
const SRC = join(__dirname, "..", "src");
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8");
const safety = en.homeAutomation.safety;

const state = (id: string, value: string, attributes: Record<string, unknown> = {}, lastChanged = "2026-12-08T10:00:00Z"): HAEntity => ({
  entity_id: id,
  domain: id.split(".")[0],
  name: (attributes.friendly_name as string | undefined) ?? id,
  state: value,
  attributes: { friendly_name: id, ...attributes },
  last_changed: lastChanged,
});

const room = (id: string, name: string): Room => ({
  id,
  name,
  position: 0,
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

test.describe("which sensors raise the banner", () => {
  test("one list of four classes, which the tile's alert tone and the banner read too", () => {
    expect([...SAFETY_ALERT_CLASSES]).toEqual(["smoke", "moisture", "gas", "carbon_monoxide"]);
    // The banner reads the list; it does not keep a copy.
    const banner = read("components", "home-assistant", "safety-banner.tsx");
    expect(banner).not.toMatch(/"(smoke|moisture|gas|carbon_monoxide)"/);
    expect(read("hooks", "use-safety-alerts.ts")).toMatch(/deviceClass: AlertKind;/);
    const domains = read("lib", "ha", "domains.ts");
    expect(domains).toMatch(/\[\.\.\.SAFETY_ALERT_CLASSES, "safety", "problem"\]/);
    // The tone keeps its two extra classes.
    for (const dc of ["safety", "problem", ...SAFETY_ALERT_CLASSES]) {
      expect(toneFor({ entity_id: "binary_sensor.x", state: "on", attributes: { device_class: dc } }), dc).toBe("alert");
    }
  });

  for (const dc of ["smoke", "moisture", "gas", "carbon_monoxide"]) {
    test(`a ${dc} sensor that is on is an alert`, () => {
      expect(isSafetyAlert({ entity_id: "binary_sensor.x", state: "on", attributes: { device_class: dc } })).toBe(true);
    });
  }

  test("off, unavailable and unknown are not; nor is a door, a problem or a sensor.*", () => {
    for (const s of ["off", "unavailable", "unknown", ""]) {
      expect(isSafetyAlert({ entity_id: "binary_sensor.x", state: s, attributes: { device_class: "smoke" } }), s).toBe(false);
    }
    expect(isSafetyAlert({ entity_id: "binary_sensor.x", state: "on", attributes: { device_class: "door" } })).toBe(false);
    expect(isSafetyAlert({ entity_id: "binary_sensor.x", state: "on", attributes: { device_class: "problem" } })).toBe(false);
    expect(isSafetyAlert({ entity_id: "binary_sensor.x", state: "on", attributes: {} })).toBe(false);
    expect(isSafetyAlert({ entity_id: "sensor.x", state: "on", attributes: { device_class: "gas" } })).toBe(false);
  });

  test("a burglar alarm is an alert once it is triggered, not while it is armed, counting down or unread", () => {
    expect(isBurglarAlert({ entity_id: "alarm_control_panel.house", state: "triggered" })).toBe(true);
    for (const s of ["disarmed", "armed_away", "arming", "pending", "unavailable", "unknown"]) {
      expect(isBurglarAlert({ entity_id: "alarm_control_panel.house", state: s }), s).toBe(false);
    }
    expect(isBurglarAlert({ entity_id: "sensor.house", state: "triggered" })).toBe(false);
  });

  test("the setting: missing is on, only false is off", () => {
    expect(SETTINGS_KEYS.haSafetyAlerts).toBe("ha_safety_alerts");
    expect(SETTINGS_KEYS.haBurglarAlerts).toBe("ha_burglar_alerts");
    expect(safetyAlertsOn(undefined)).toBe(true);
    expect(safetyAlertsOn(null)).toBe(true);
    expect(safetyAlertsOn(true)).toBe(true);
    expect(safetyAlertsOn(false)).toBe(false);
  });
});

const IDLE = { isIdle: true, skipPath: false, handheld: false, ringingTimer: false, takeoverMessage: false, pendingAssistantActions: 0 };

test.describe("the screensaver", () => {
  const idle = IDLE;

  test("a live alert keeps it off, the way a ringing timer does", () => {
    expect(screensaverAllowed(idle)).toBe(true);
    expect(screensaverAllowed({ ...idle, safetyAlert: false })).toBe(true);
    expect(screensaverAllowed({ ...idle, safetyAlert: true })).toBe(false);
  });

  test("the provider passes the alerts in, and puts the banner above every page", () => {
    const providers = read("app", "providers.tsx");
    expect(providers).toMatch(/safetyAlert: [^,\n]*safety[^,\n]*alerts\.length > 0/);
    expect(providers).toContain("<SafetyBanner");
    // Everywhere but joining and setting up: not tied to where the screensaver is skipped.
    expect(providers).toMatch(/useSafetyAlerts\(\{ enabled: !isSafetyBannerSkipPath\(pathname\), feedAllClear: true \}\)/);
    expect(providers).toMatch(/isSafetyBannerSkipPath\(pathname\) \? null : <SafetyBanner \/>/);
    expect(providers).not.toMatch(/isScreensaverSkipPath\(pathname\) \? null : <SafetyBanner/);
  });
});

test.describe("all clear: the rules", () => {
  const T0 = Date.parse("2026-12-08T03:00:00Z");
  const smoke = { entityId: "binary_sensor.kitchen_smoke", name: "Smoke alarm", deviceClass: "smoke" as const, room: "Kitchen", since: "2026-12-08T02:58:00Z" };
  const leak = { entityId: "binary_sensor.washer_leak", name: "Washer leak", deviceClass: "moisture" as const, since: "2026-12-08T02:59:00Z" };
  type Reading = { state: string; last_changed?: string };
  const see = (t: SafetyTracker, o: Partial<SafetyObservation> & { states?: Record<string, Reading> }): SafetyTracker =>
    observeSafety(t, {
      alerts: o.alerts ?? [],
      confirmed: o.confirmed ?? true,
      stateOf: (id) => o.states?.[id],
      now: o.now ?? T0,
    });
  const off = (at: string): Reading => ({ state: "off", last_changed: at });

  test("the last alert clearing on a confirmed poll gives an all clear for two minutes, stamped with when it stopped", () => {
    expect(ALL_CLEAR_MS).toBe(120_000);
    let t = see(NO_TRACKER, { alerts: [smoke] });
    expect(t.allClear).toBeNull();
    t = see(t, { alerts: [], states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") }, now: T0 + 1000 });
    expect(t.allClear).toEqual({
      sensors: [{ entityId: smoke.entityId, name: "Smoke alarm", deviceClass: "smoke", room: "Kitchen", at: "2026-12-08T03:12:00Z" }],
      until: T0 + 1000 + 120_000,
    });
    expect(shownAllClear(t, T0 + 1000 + 119_999)).not.toBeNull();
    expect(shownAllClear(t, T0 + 1000 + 120_000)).toBeNull();
  });

  test("a sensor off without a time of its own stopped when the poll saw it", () => {
    let t = see(NO_TRACKER, { alerts: [leak] });
    t = see(t, { alerts: [], states: { [leak.entityId]: { state: "off" } }, now: T0 + 5000 });
    expect(t.allClear?.sensors[0].at).toBe(new Date(T0 + 5000).toISOString());
  });

  test("stale never becomes all clear: a failed poll keeps the alert, and switching off or disconnecting ends it silently", () => {
    let t = see(NO_TRACKER, { alerts: [smoke] });
    // A failed poll or a refused token: the alerts are the last ones known, not confirmed.
    t = see(t, { alerts: [smoke], confirmed: false });
    expect(t.allClear).toBeNull();
    // An unconfirmed empty answer (the switch turned off, Home Assistant disconnected).
    t = see(t, { alerts: [], confirmed: false, states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(t.allClear).toBeNull();
    // And the next confirmed poll has nothing to clear.
    t = see(t, { alerts: [], states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(t.allClear).toBeNull();
  });

  test("a sensor that went unavailable, unknown or missing is not cleared, and nothing says all clear", () => {
    for (const reading of [{ state: "unavailable" }, { state: "unknown" }, undefined]) {
      let t = see(NO_TRACKER, { alerts: [smoke] });
      t = see(t, { alerts: [], states: reading ? { [smoke.entityId]: reading } : {} });
      expect(t.allClear, JSON.stringify(reading)).toBeNull();
    }
    // One cleared properly, the other vanished: still no all clear.
    let t = see(NO_TRACKER, { alerts: [leak, smoke] });
    t = see(t, { alerts: [smoke], states: { [leak.entityId]: { state: "unavailable" }, [smoke.entityId]: { state: "on" } } });
    t = see(t, { alerts: [], states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(t.allClear).toBeNull();
  });

  test("every sensor that cleared during the alarm is in it, in the order they stopped", () => {
    let t = see(NO_TRACKER, { alerts: [leak, smoke] });
    t = see(t, { alerts: [smoke], states: { [leak.entityId]: off("2026-12-08T03:05:00Z") } });
    expect(t.allClear, "one still going: no all clear yet").toBeNull();
    t = see(t, { alerts: [], states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(t.allClear?.sensors.map((s) => [s.entityId, s.at])).toEqual([
      [leak.entityId, "2026-12-08T03:05:00Z"],
      [smoke.entityId, "2026-12-08T03:12:00Z"],
    ]);
  });

  test("a sensor that goes off again during the alarm counts once, by its last stop", () => {
    let t = see(NO_TRACKER, { alerts: [leak, smoke] });
    t = see(t, { alerts: [smoke], states: { [leak.entityId]: off("2026-12-08T03:05:00Z") } });
    t = see(t, { alerts: [leak, smoke] });
    t = see(t, { alerts: [], states: { [leak.entityId]: off("2026-12-08T03:20:00Z"), [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(t.allClear?.sensors.map((s) => s.at)).toEqual(["2026-12-08T03:12:00Z", "2026-12-08T03:20:00Z"]);
  });

  test("a new alert during the all clear takes over, and its own clearing names only it", () => {
    let t = see(NO_TRACKER, { alerts: [smoke] });
    t = see(t, { alerts: [], states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(t.allClear).not.toBeNull();
    t = see(t, { alerts: [leak], now: T0 + 30_000 });
    expect(t.allClear).toBeNull();
    t = see(t, { alerts: [], states: { [leak.entityId]: off("2026-12-08T03:14:00Z") }, now: T0 + 60_000 });
    expect(t.allClear?.sensors.map((s) => s.entityId)).toEqual([leak.entityId]);
  });

  test("the same answer seen twice (two readers) changes nothing the second time", () => {
    let t = see(NO_TRACKER, { alerts: [smoke] });
    const states = { [smoke.entityId]: off("2026-12-08T03:12:00Z") };
    t = see(t, { alerts: [], states, now: T0 + 1000 });
    const again = see(t, { alerts: [], states, now: T0 + 1500 });
    expect(again).toBe(t);
    const live = see(NO_TRACKER, { alerts: [smoke] });
    expect(see(live, { alerts: [smoke] })).toBe(live);
    expect(see(NO_TRACKER, { alerts: [] })).toBe(NO_TRACKER);
  });

  test("a tap dismisses it at once", () => {
    let t = see(NO_TRACKER, { alerts: [smoke] });
    t = see(t, { alerts: [], states: { [smoke.entityId]: off("2026-12-08T03:12:00Z") } });
    expect(shownAllClear(dismissAllClear(t), T0)).toBeNull();
  });

  test("the screensaver stays away while it shows", () => {
    expect(screensaverAllowed({ ...IDLE, safetyAllClear: true })).toBe(false);
    expect(screensaverAllowed({ ...IDLE, safetyAllClear: false })).toBe(true);
    const providers = read("app", "providers.tsx");
    expect(providers).toMatch(/safetyAllClear: !!allClear/);
    // The provider's reader is the only one that feeds the all clear.
    const feeders = [read("app", "providers.tsx"), read("components", "home-assistant", "safety-banner.tsx")].map(
      (src) => (src.match(/feedAllClear: true/g) ?? []).length,
    );
    expect(feeders).toEqual([1, 0]);
  });
});

test.describe("where the banner shows", () => {
  test("everywhere but joining and setting up, their sub-pages included", () => {
    for (const path of ["/join", "/join/abc", "/setup", "/setup/people"]) expect(isSafetyBannerSkipPath(path), path).toBe(true);
    // Settings, games and the shopping app skip the screensaver; a smoke alarm is not hidden there.
    for (const path of ["/", "/settings", "/settings/catalogue", "/games", "/games/memory", "/einkaufen", "/calendar", "/joiner", "/setups"]) {
      expect(isSafetyBannerSkipPath(path), path).toBe(false);
    }
  });
});

test.describe("useSafetyAlerts and the banner", () => {
  let dom: DomRender;
  let client: QueryClient;
  let mounted = false;
  let familyStates: number;
  let requests: string[];
  let states: HAEntity[];
  let statesStatus: number;
  let statesCode: string | undefined;
  /** The ha_safety_alerts row; undefined = none saved. */
  let safetySetting: unknown;
  /** The ha_burglar_alerts row, the same. */
  let burglarSetting: unknown;
  let catalogue: CatalogueItem[];
  let haConnected: boolean;
  const realFetch = globalThis.fetch;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = {
    locale: "en",
    messages: en,
    timeZone: "UTC",
    now: new Date("2026-12-08T10:05:00Z"),
  };

  const SMOKE = state("binary_sensor.kitchen_smoke", "on", { device_class: "smoke", friendly_name: "Kitchen detector" }, "2026-12-08T10:02:00Z");
  const LEAK = state("binary_sensor.washer_leak", "on", { device_class: "moisture", friendly_name: "Washer leak" }, "2026-12-08T10:00:00Z");
  const DOOR = state("binary_sensor.front_door", "on", { device_class: "door", friendly_name: "Front door" });
  const LAMP = state("light.kitchen", "on", { supported_color_modes: ["onoff"] });

  test.beforeEach(() => {
    familyStates = 0;
    requests = [];
    states = [SMOKE, LEAK, DOOR, LAMP];
    statesStatus = 200;
    statesCode = undefined;
    safetySetting = undefined;
    burglarSetting = undefined;
    haConnected = true;
    catalogue = [
      row("c-lamp", "Kitchen lamp", { entity_id: "light.kitchen", room_id: "r-kitchen" }),
      // The smoke detector is in the catalogue, under its own name and room.
      row("c-smoke", "Smoke alarm", { entity_id: "binary_sensor.kitchen_smoke", room_id: "r-kitchen" }),
    ];
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      requests.push(url);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (url.startsWith("/api/settings")) {
        if ((init?.method ?? "GET").toUpperCase() === "DELETE") {
          haConnected = false;
          return json({ success: true });
        }
        return json({ value: haConnected ? { url: "http://ha.local:8123", access_token: "••••" } : null });
      }
      if (url.startsWith("/api/rooms")) return json({ rooms: [room("r-kitchen", "Kitchen")] });
      if (url.startsWith("/api/catalogue")) return json({ items: catalogue });
      if (url.startsWith("/api/vehicles")) return json({ vehicles: [] });
      if (url.includes("/api/session/token")) {
        return json({ token: "family-token", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
      }
      // useSetting reads straight from PostgREST.
      if (url.includes("/rest/v1/settings")) {
        return json(settingRows(url, (key) => (key === "ha_safety_alerts" ? safetySetting : key === "ha_burglar_alerts" ? burglarSetting : undefined)));
      }
      if (url.startsWith("/api/homeassistant/family-states")) {
        familyStates++;
        return statesStatus === 200
          ? json({ entities: states, fetchedAt: "2026-12-08T10:05:00.000Z" })
          : json({ error: "Failed to connect to Home Assistant", ...(statesCode && { code: statesCode }) }, statesStatus);
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
  });

  test.afterEach(async () => {
    if (mounted) {
      await dom.render(null);
      await dom.wait(10);
      dom.close();
      client.clear();
      environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
      mounted = false;
    }
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  type Mod = {
    hook: typeof import("../src/hooks/use-safety-alerts");
    banner: typeof import("../src/components/home-assistant/safety-banner");
    fab: typeof import("../src/components/floating-lights-fab");
    rooms: typeof import("../src/hooks/use-ha-rooms");
    ha: typeof import("../src/hooks/use-home-assistant");
  };

  async function mount(build: (m: Mod) => ReturnType<typeof createElement>[]) {
    dom = await domRender();
    mounted = true;
    environmentManager.setIsServer(() => false);
    // Radix decides at load time whether layout effects run; loaded again with a document present.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    detailSheetAtOnce();
    const m: Mod = {
      hook: require("../src/hooks/use-safety-alerts"),
      banner: require("../src/components/home-assistant/safety-banner"),
      fab: require("../src/components/floating-lights-fab"),
      rooms: require("../src/hooks/use-ha-rooms"),
      ha: require("../src/hooks/use-home-assistant"),
    };
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await dom.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(NextIntlClientProvider, intlProps as ComponentProps<typeof NextIntlClientProvider>, ...build(m)),
      ),
    );
    await dom.wait(50);
  }

  const probe = (m: Mod) =>
    createElement(
      function Probe() {
        const r = m.hook.useSafetyAlerts();
        return createElement("pre", { "data-probe": "alerts" }, JSON.stringify(r));
      },
      { key: "probe" },
    );
  let expireAllClearNow: (now: number) => void = () => {};
  const probeAllClear = (m: Mod) => {
    expireAllClearNow = m.hook.expireSafetyAllClear;
    return createElement(
      function ProbeAllClear() {
        const r = m.hook.useSafetyAllClear();
        return createElement("pre", { "data-probe": "all-clear" }, JSON.stringify(r.allClear));
      },
      { key: "probe-all-clear" },
    );
  };
  const seen = (): { alerts: Array<Record<string, string>>; stale: boolean } | null => {
    const el = dom.document.querySelector('[data-probe="alerts"]');
    return el ? JSON.parse(el.textContent ?? "null") : null;
  };
  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 2_000; waited += 25) await dom.wait(25);
  };
  const refetch = () => act(async () => void (await client.refetchQueries({ queryKey: ["ha-states", FAMILY] })));
  const banner = () => dom.document.querySelector('[data-testid="safety-banner"]');
  const click = (el: Element) => act(async () => void (el as HTMLElement).click());

  test("two alerts, in the order they went on, named by the catalogue when it can", async () => {
    await mount((m) => [probe(m)]);
    await until(() => (seen()?.alerts.length ?? 0) === 2);
    expect(seen()).toEqual({
      alerts: [
        { entityId: "binary_sensor.washer_leak", name: "Washer leak", deviceClass: "moisture", since: "2026-12-08T10:00:00Z" },
        { entityId: "binary_sensor.kitchen_smoke", name: "Smoke alarm", deviceClass: "smoke", room: "Kitchen", since: "2026-12-08T10:02:00Z" },
      ],
      stale: false,
    });
  });

  test("one clears: one is left; a failed poll keeps them, unconfirmed; an empty answer clears them", async () => {
    await mount((m) => [probe(m)]);
    await until(() => (seen()?.alerts.length ?? 0) === 2);

    states = [SMOKE, { ...LEAK, state: "off" }, DOOR];
    await refetch();
    await until(() => seen()?.alerts.length === 1);
    expect(seen()?.alerts.map((a) => a.entityId)).toEqual(["binary_sensor.kitchen_smoke"]);
    expect(seen()?.stale).toBe(false);

    statesStatus = 500;
    await refetch();
    await until(() => seen()?.stale === true);
    expect(seen()?.alerts.map((a) => a.entityId)).toEqual(["binary_sensor.kitchen_smoke"]);
    expect(seen()?.stale).toBe(true);

    statesStatus = 200;
    states = [];
    await refetch();
    await until(() => seen()?.alerts.length === 0);
    expect(seen()).toEqual({ alerts: [], stale: false });
  });

  test("a refused token keeps the alerts and says they are not confirmed", async () => {
    await mount((m) => [probe(m)]);
    await until(() => (seen()?.alerts.length ?? 0) === 2);
    statesStatus = 502;
    statesCode = HA_TOKEN_REJECTED;
    await refetch();
    await until(() => seen()?.stale === true);
    expect(seen()?.alerts).toHaveLength(2);
  });

  test("disconnecting Home Assistant during an alert clears it, and the screensaver may come back", async () => {
    let disconnect: (() => Promise<unknown>) | null = null;
    await mount((m) => [
      createElement(
        function Probe() {
          const r = m.hook.useSafetyAlerts();
          const d = m.ha.useDisconnectHomeAssistant();
          disconnect = () => d.mutateAsync();
          const gate = screensaverAllowed({ ...IDLE, safetyAlert: r.alerts.length > 0 });
          return createElement("pre", { "data-probe": "alerts" }, JSON.stringify({ ...r, gate }));
        },
        { key: "probe" },
      ),
    ]);
    await until(() => (seen()?.alerts.length ?? 0) === 2);
    expect((seen() as unknown as { gate: boolean }).gate).toBe(false);
    await act(async () => void (await disconnect!()));
    await until(() => seen()?.alerts.length === 0);
    expect(seen()?.alerts).toEqual([]);
    expect((seen() as unknown as { gate: boolean }).gate).toBe(true);
    // Nothing cached is left for another reader to raise it again.
    expect(client.getQueryData(["ha-states", FAMILY])).toBeUndefined();
  });

  test("the banner: what went off and where, how long ago, no close button, and a tap opens the sensor", async () => {
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" })]);
    // The catalogue's own names and rooms come with a second request.
    await until(() => (banner()?.textContent ?? "").includes("Smoke alarm"));
    const el = banner()!;
    expect(el.getAttribute("role")).toBe("alert");
    const lines = Array.from(el.querySelectorAll<HTMLButtonElement>("[data-safety-line]"));
    expect(lines).toHaveLength(2);
    expect(lines[0].textContent).toContain(safety.kind.moisture);
    expect(lines[0].textContent).toContain("Washer leak");
    expect(lines[1].textContent).toContain(safety.kind.smoke);
    expect(lines[1].textContent).toContain("Smoke alarm");
    expect(lines[1].textContent).toContain("Kitchen");
    // Went on three minutes before "now".
    expect(lines[1].textContent).toMatch(/3 minutes ago/);
    expect(el.textContent).not.toContain(safety.stale);
    // Nothing closes it but the sensor clearing.
    const buttons = Array.from(el.querySelectorAll("button")).filter((b) => !b.hasAttribute("data-safety-line"));
    expect(buttons).toEqual([]);
    expect(el.querySelector('[aria-label*="lose" i], [aria-label*="ismiss" i]')).toBeNull();

    await click(lines[1]);
    await until(() => dom.document.querySelectorAll('[role="dialog"]').length > 0);
    const sheet = dom.document.querySelector('[role="dialog"]');
    expect(sheet, "the detail sheet").not.toBeNull();
    expect(sheet!.textContent).toContain("Smoke alarm");
    expect(sheet!.textContent).toContain("Kitchen");
  });

  test("not confirmed: the banner says Home Assistant isn't reachable", async () => {
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" })]);
    await until(() => banner() !== null);
    statesStatus = 500;
    await refetch();
    await until(() => (banner()?.textContent ?? "").includes(safety.stale));
    expect(banner()!.textContent).toContain(safety.stale);
    expect(banner()!.querySelectorAll("[data-safety-line]")).toHaveLength(2);
  });

  test.describe("nobody is watching the detectors", () => {
    const QUIET = { ...SMOKE, state: "off" };
    const strip = () => dom.document.querySelector('[data-testid="safety-unwatched"]');
    const pill = () => dom.document.querySelector('[data-testid="safety-unwatched-screensaver"]');
    const both = (m: Mod) => [
      createElement(m.banner.SafetyBanner, { key: "banner" }),
      createElement(m.banner.SafetyUnwatchedOnScreensaver, { key: "saver" }),
    ];
    const realNow = Date.now;
    /** The clock moves on without the wait. */
    const later = (ms: number) => {
      Date.now = () => realNow() + ms;
    };
    test.afterEach(() => {
      Date.now = realNow;
    });

    test("Home Assistant away for minutes with nothing going off: a quiet line, on the page and over the screensaver, until a reading comes", async () => {
      states = [QUIET, LAMP];
      await mount(both);
      await until(() => familyStates > 0);
      statesStatus = 502;
      await refetch();
      await dom.wait(50);
      expect(strip(), "a restart of Home Assistant is not worth a line").toBeNull();

      // One more reading, then four minutes without.
      statesStatus = 200;
      await refetch();
      statesStatus = 502;
      later(4 * 60_000);
      await refetch();
      await until(() => strip() !== null);
      expect(strip()?.textContent).toContain("Smoke, gas and water detectors aren't being watched");
      expect(strip()?.textContent).toContain("isn't reachable");
      expect(pill()?.textContent).toContain("Detectors not being watched");
      expect(banner(), "not the red alarm").toBeNull();

      statesStatus = 200;
      await refetch();
      await until(() => strip() === null);
      expect(strip()).toBeNull();
      expect(pill()).toBeNull();
    });

    test("a refused token says so, although the poll has stopped", async () => {
      states = [QUIET];
      await mount(both);
      await until(() => familyStates > 0);
      statesStatus = 502;
      statesCode = HA_TOKEN_REJECTED;
      later(4 * 60_000);
      await refetch();
      await until(() => strip() !== null);
      expect(strip()?.textContent).toContain("refused the saved token");
    });

    test("the reason stays while Home Assistant is asked again with nothing read yet", async () => {
      statesStatus = 502;
      statesCode = HA_TOKEN_REJECTED;
      useFamilyStore.setState({ family: { id: "fam-reason", name: "Test" } as Family });
      await mount(() => []);
      const watch = require("../src/lib/ha/safety-watch") as typeof import("../src/lib/ha/safety-watch");
      watch.recordSafetyReading("fam-reason", realNow() - 3_600_000, true);
      const b = require("../src/components/home-assistant/safety-banner") as Mod["banner"];
      later(4 * 60_000);
      await dom.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(NextIntlClientProvider, intlProps as ComponentProps<typeof NextIntlClientProvider>, createElement(b.SafetyBanner)),
        ),
      );
      await until(() => strip() !== null);
      expect(strip()?.textContent).toContain("refused the saved token");
      // The next request hangs: what is said must not change meanwhile.
      const answer = globalThis.fetch;
      let release = () => {};
      let asked = 0;
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        if (String(input).startsWith("/api/homeassistant/family-states")) {
          asked++;
          await new Promise<void>((done) => (release = done));
        }
        return answer(input, init);
      }) as typeof fetch;
      await act(async () => void client.refetchQueries({ queryKey: ["ha-states", "fam-reason"] }));
      await until(() => asked > 0);
      await dom.wait(50);
      expect(asked).toBe(1);
      expect(strip()?.textContent).toContain("refused the saved token");
      release();
      await dom.wait(50);
    });

    test("a burglar alarm that nobody reads is named, alone or beside the detectors", async () => {
      const PANEL = state("alarm_control_panel.house", "armed_away", { friendly_name: "House alarm" });
      states = [PANEL, DOOR];
      await mount(both);
      await until(() => familyStates > 0);
      statesStatus = 502;
      later(4 * 60_000);
      await refetch();
      await until(() => strip() !== null);
      expect(strip()?.textContent).toContain("The burglar alarm isn't being watched");
      expect(pill()?.textContent).toContain("Burglar alarm not being watched");
      statesStatus = 200;
      states = [PANEL, QUIET];
      await refetch();
      await until(() => strip() === null);
      statesStatus = 502;
      later(8 * 60_000);
      await refetch();
      await until(() => strip() !== null);
      expect(strip()?.textContent).toContain("detectors and the burglar alarm aren't being watched");
    });

    test("a household without such a detector is told nothing", async () => {
      states = [DOOR, LAMP];
      await mount(both);
      await until(() => familyStates > 0);
      statesStatus = 502;
      later(4 * 60_000);
      await refetch();
      await dom.wait(100);
      expect(strip()).toBeNull();
    });

    test("no server at all: said on a wall screen, not on a phone out of the house", async () => {
      states = [QUIET];
      await mount(both);
      await until(() => familyStates > 0);
      const answer = globalThis.fetch;
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        if (String(input).startsWith("/api/homeassistant/family-states")) throw new TypeError("Failed to fetch");
        return answer(input, init);
      }) as typeof fetch;
      later(4 * 60_000);
      await refetch();
      await dom.wait(100);
      expect(strip()).toBeNull();
      await act(async () => useFamilyStore.setState({ device: { id: "d", is_kiosk: true } as never }));
      await until(() => strip() !== null);
      expect(strip()).not.toBeNull();
      await act(async () => useFamilyStore.setState({ device: null }));
    });

    test("a screen that reloads during the outage goes by the reading it remembers", async () => {
      statesStatus = 502;
      await mount(() => []);
      const watch = require("../src/lib/ha/safety-watch") as typeof import("../src/lib/ha/safety-watch");
      watch.recordSafetyReading(FAMILY, realNow() - 3_600_000, true);
      expect(watch.readSafetyReading(FAMILY)).not.toBeNull();
      const b = require("../src/components/home-assistant/safety-banner") as Mod["banner"];
      later(4 * 60_000);
      await dom.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(NextIntlClientProvider, intlProps as ComponentProps<typeof NextIntlClientProvider>, createElement(b.SafetyBanner)),
        ),
      );
      await until(() => strip() !== null);
      expect(strip()?.textContent).toContain("isn't reachable");
      // Detectors taken out of Home Assistant: nothing left to remember.
      watch.recordSafetyReading(FAMILY, realNow(), false);
      expect(watch.readSafetyReading(FAMILY)).toBeNull();
    });
  });

  test.describe("a burglar alarm", () => {
    const PANEL = state("alarm_control_panel.house", "triggered", { friendly_name: "House alarm" }, "2026-12-08T10:03:00Z");
    const allClear = () => dom.document.querySelector('[data-testid="safety-all-clear"]');
    const both = (m: Mod) => [
      createElement(m.banner.SafetyBanner, { key: "banner" }),
      createElement(function Feed() {
        m.hook.useSafetyAlerts({ feedAllClear: true });
        return null;
      }, { key: "feed" }),
      probe(m),
    ];

    test("set off: the red banner says so in its own words, and all clear once it is disarmed", async () => {
      states = [PANEL, LAMP];
      await mount(both);
      await until(() => banner() !== null);
      expect(banner()?.textContent).toContain("Burglar alarm — House alarm");
      states = [{ ...PANEL, state: "disarmed", last_changed: "2026-12-08T10:04:00Z" }, LAMP];
      await refetch();
      await until(() => allClear() !== null);
      expect(banner()).toBeNull();
      expect(allClear()?.textContent).toContain("Burglar alarm (House alarm) stopped");
    });

    test("a siren that ran out and armed itself again takes the banner down without an all clear", async () => {
      states = [PANEL];
      await mount(both);
      await until(() => banner() !== null);
      states = [{ ...PANEL, state: "armed_away" }];
      await refetch();
      await until(() => banner() === null);
      expect(banner()).toBeNull();
      expect(allClear()).toBeNull();
    });

    test("each switch is its own: detectors off leaves the burglar alarm, and the other way round", async () => {
      states = [PANEL, SMOKE];
      safetySetting = false;
      await mount(both);
      await until(() => (seen()?.alerts.length ?? 0) > 0);
      expect(seen()?.alerts.map((a) => a.deviceClass)).toEqual(["burglar"]);
      safetySetting = undefined;
      burglarSetting = false;
      await act(async () => void (await client.invalidateQueries({ queryKey: ["settings"] })));
      await until(() => seen()?.alerts[0]?.deviceClass === "smoke");
      expect(seen()?.alerts.map((a) => a.deviceClass)).toEqual(["smoke"]);
    });
  });

  test("nothing on: no banner", async () => {
    states = [{ ...SMOKE, state: "off" }, DOOR, LAMP];
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), probe(m)]);
    await until(() => familyStates > 0 && seen() !== null);
    await dom.wait(100);
    expect(banner()).toBeNull();
  });

  test("both switched off: no banner, and the family's poll is not asked", async () => {
    safetySetting = false;
    burglarSetting = false;
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), probe(m)]);
    await dom.wait(300);
    expect(banner()).toBeNull();
    expect(seen()).toEqual({ alerts: [], stale: false });
    expect(familyStates).toBe(0);
  });

  test("without Home Assistant connected, the safety switch is not even read", async () => {
    haConnected = false;
    await mount((m) => [probe(m)]);
    await until(() => requests.some((u) => u.startsWith("/api/settings")));
    await dom.wait(300);
    expect(requests.filter((u) => u.includes(SETTINGS_KEYS.haSafetyAlerts))).toEqual([]);
    expect(familyStates).toBe(0);
  });

  test("with Home Assistant connected, the safety switch is read once", async () => {
    await mount((m) => [probe(m)]);
    await until(() => (seen()?.alerts.length ?? 0) === 2);
    expect(requests.filter((u) => u.includes(SETTINGS_KEYS.haSafetyAlerts))).toHaveLength(1);
  });

  test("settings that cannot be read (the route's 500) keep the alerts, not confirmed, never all clear", async () => {
    await mount((m) => [probe(m)]);
    await until(() => (seen()?.alerts.length ?? 0) === 2);
    statesStatus = 500;
    await refetch();
    await until(() => seen()?.stale === true);
    expect(seen()?.alerts).toHaveLength(2);
    expect(seen()?.stale).toBe(true);
  });

  test("the banner sits above dialogs and sheets (z-50) while it has a line", async () => {
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" })]);
    await until(() => banner() !== null);
    const z = /(?:^|\s)z-\[(\d+)\](?:\s|$)/.exec(banner()!.className);
    expect(z, banner()!.className).not.toBeNull();
    expect(Number(z![1])).toBeGreaterThan(50);
    expect(Number(z![1]), "under the assistant prompt (90) and the screensaver (100)").toBeLessThan(90);
  });

  test("not asked where it is not wanted (enabled: false)", async () => {
    await mount((m) => [
      createElement(
        function Off() {
          return createElement("pre", null, JSON.stringify(m.hook.useSafetyAlerts({ enabled: false })));
        },
        { key: "off" },
      ),
    ]);
    await dom.wait(300);
    expect(familyStates).toBe(0);
  });

  test("the banner, the room screen's reader and the Home menu share one request", async () => {
    await mount((m) => [
      createElement(m.banner.SafetyBanner, { key: "banner" }),
      createElement(m.fab.FloatingLightsFab, { key: "fab" }),
      createElement(
        function RoomScreen() {
          const r = m.rooms.useHaRooms();
          return createElement("pre", null, String(r.stateByEntity.size));
        },
        { key: "rooms" },
      ),
    ]);
    await until(() => banner() !== null);
    await dom.wait(300);
    expect(familyStates).toBe(1);
    expect(requests.filter((u) => u.startsWith("/api/homeassistant/") && !u.startsWith("/api/homeassistant/family-states"))).toEqual([]);
  });

  const allClear = () => dom.document.querySelector('[data-testid="safety-all-clear"]');
  /** The provider's reader: the one that feeds the all clear. */
  const feeder = (m: Mod) =>
    createElement(
      function Feeder() {
        m.hook.useSafetyAlerts({ feedAllClear: true });
        return null;
      },
      { key: "feeder" },
    );
  const lineOf = (el: Element) => ({
    time: el.querySelector("[data-all-clear-time]")?.textContent,
    text: el.querySelector("[data-all-clear-text]")?.textContent,
  });
  const OFF_AT = "2026-12-08T10:04:00Z";
  const hhmm = (iso: string) => formatDate(new Date(iso), "HH:mm");

  test("all clear: the last alert stopping puts a calm strip in the banner's place, and a tap takes it away", async () => {
    states = [SMOKE, DOOR];
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), feeder(m)]);
    await until(() => banner() !== null);
    states = [{ ...SMOKE, state: "off", last_changed: OFF_AT }, DOOR];
    await refetch();
    await until(() => allClear() !== null);
    expect(banner(), "the red banner is gone").toBeNull();
    const strip = allClear()!;
    expect(strip.getAttribute("role")).toBe("status");
    expect(strip.textContent).toContain(safety.allClear.title);
    expect(lineOf(strip.querySelector("[data-all-clear-line]")!)).toEqual({ time: hhmm(OFF_AT), text: `${safety.kind.smoke} in Kitchen stopped` });
    expect(strip.className).not.toMatch(/destructive/);
    expect(strip.className).toMatch(/z-\[60\]/);
    expect(dom.document.documentElement.style.getPropertyValue("--safety-banner-h")).not.toBe("");
    await click(strip.querySelector("button")!);
    await until(() => allClear() === null);
    expect(allClear()).toBeNull();
    expect(dom.document.documentElement.style.getPropertyValue("--safety-banner-h")).toBe("");
  });

  test("all clear: a detector without a room is named; three or more are counted", async () => {
    const GAS = state("binary_sensor.boiler_gas", "on", { device_class: "gas", friendly_name: "Boiler gas" }, "2026-12-08T10:03:00Z");
    states = [SMOKE, LEAK];
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), feeder(m)]);
    await until(() => (banner()?.querySelectorAll("[data-safety-line]").length ?? 0) === 2);
    states = [{ ...SMOKE, state: "off", last_changed: OFF_AT }, { ...LEAK, state: "off", last_changed: "2026-12-08T10:03:00Z" }];
    await refetch();
    await until(() => allClear() !== null);
    // The time first, so a narrow screen never cuts it off; "Washer leak" already says leak.
    const lines = Array.from(allClear()!.querySelectorAll("[data-all-clear-line]")).map(lineOf);
    expect(lines).toEqual([
      { time: hhmm("2026-12-08T10:03:00Z"), text: "Washer leak stopped" },
      { time: hhmm(OFF_AT), text: `${safety.kind.smoke} in Kitchen stopped` },
    ]);

    states = [SMOKE, LEAK, GAS];
    await refetch();
    await until(() => banner() !== null);
    expect(allClear(), "a new alert takes over").toBeNull();
    states = [{ ...SMOKE, state: "off", last_changed: OFF_AT }, { ...LEAK, state: "off" }, { ...GAS, state: "off", last_changed: "2026-12-08T10:04:30Z" }];
    await refetch();
    await until(() => allClear() !== null);
    expect(allClear()!.querySelectorAll("[data-all-clear-line]")).toHaveLength(0);
    expect(lineOf(allClear()!.querySelector("[data-all-clear-count]")!)).toEqual({ time: hhmm("2026-12-08T10:04:30Z"), text: "3 alarms stopped" });
  });

  test("all clear: never out of a failed poll, nor out of a sensor that went unavailable", async () => {
    states = [SMOKE];
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), feeder(m)]);
    await until(() => banner() !== null);
    statesStatus = 500;
    await refetch();
    await until(() => (banner()?.textContent ?? "").includes(safety.stale));
    expect(allClear()).toBeNull();
    statesStatus = 200;
    states = [{ ...SMOKE, state: "unavailable" }];
    await refetch();
    await until(() => banner() === null);
    await dom.wait(100);
    expect(allClear()).toBeNull();
  });

  test("all clear: it goes by itself after two minutes", async () => {
    states = [SMOKE];
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), feeder(m), probeAllClear(m)]);
    await until(() => banner() !== null);
    states = [{ ...SMOKE, state: "off", last_changed: OFF_AT }];
    await refetch();
    await until(() => allClear() !== null);
    const until_ = JSON.parse(dom.document.querySelector('[data-probe="all-clear"]')!.textContent!).until as number;
    expect(until_ - Date.now()).toBeGreaterThan(110_000);
    expect(until_ - Date.now()).toBeLessThanOrEqual(120_000);
    // Two minutes on: the hook's own timer would fire; run it now.
    await act(async () => void (await expireAllClearNow(until_)));
    await until(() => allClear() === null);
    expect(allClear()).toBeNull();
  });

  test("all clear: past its time it is not shown, even before its timer fires", async () => {
    states = [SMOKE];
    await mount((m) => [createElement(m.banner.SafetyBanner, { key: "banner" }), feeder(m)]);
    await until(() => banner() !== null);
    states = [{ ...SMOKE, state: "off", last_changed: OFF_AT }];
    await refetch();
    await until(() => allClear() !== null);
    const realNow = Date.now;
    const later = realNow() + 121_000;
    Date.now = () => later;
    try {
      // Any re-render (here the next poll) reads the clock; the 2-minute timer has not fired.
      await refetch();
      await until(() => allClear() === null);
      expect(allClear()).toBeNull();
    } finally {
      Date.now = realNow;
    }
  });

  test("all clear: a reader that does not feed it cannot end it (enabled: false, or the banner alone)", async () => {
    states = [SMOKE];
    let m0: Mod | null = null;
    await mount((m) => (m0 = m) && [
      createElement(m.banner.SafetyBanner, { key: "banner" }),
      feeder(m),
      // Arrives while the alarm is live, like a screen mounted mid-alarm.
      createElement(
        function Later() {
          const [shown, setShown] = useState(false);
          useEffect(() => {
            const id = setTimeout(() => setShown(true), 400);
            return () => clearTimeout(id);
          }, []);
          return shown ? createElement(Off) : null;
        },
        { key: "later" },
      ),
    ]);
    function Off() {
      m0!.hook.useSafetyAlerts({ enabled: false });
      return null;
    }
    await until(() => banner() !== null);
    await dom.wait(600);
    states = [{ ...SMOKE, state: "off", last_changed: OFF_AT }];
    await refetch();
    await until(() => allClear() !== null);
    expect(allClear()).not.toBeNull();
  });
});
