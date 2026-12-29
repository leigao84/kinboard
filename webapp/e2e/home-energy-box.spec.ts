import { test, expect } from "@playwright/test";
import { createElement, type ComponentProps } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import de from "../messages/de.json";
import fr from "../messages/fr.json";
import zh from "../messages/zh.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { useFamilyStore } from "../src/stores/family-store";
import { HOME_WIDGETS } from "../src/lib/layouts/widgets";
import { DEFAULT_WIDGET_ORDER, DEFAULT_WIDGET_VISIBILITY } from "../src/types/widgets";
import { collectUsedEntityIds } from "../src/lib/ha/used-entities";
import { livePowerEntityIds } from "../src/plugins/energy/live-power";
import type { EnergyConfig } from "../src/types/home-assistant";
import { settingRows } from "./helpers/setting-rows";

/*
  Energy on Home (RFC step 7, §6.9): the designed Home's `energy` box, and
  the classic dashboard's card behind the same Settings -> Widgets switch.

  - The box says what the house does right now (the energy page's line),
    today's solar in kWh and the battery's charge, and opens /energy.
  - Not set up, it is the set-up prompt that leads to where it is set up:
    the plugin, Home Assistant, or the energy sensors.
  - Unknown is never 0: a counter or a charge without a reading is "—".
  - It reads the family's one poll; today's solar comes from the live
    statistics path the energy page uses.

  Rendered for real in jsdom over stubbed endpoints. Box sizes and the
  arrangement it drops to need a browser: e2e/home-list-widgets-ui.spec.ts.
*/

const SRC = join(__dirname, "..", "src");
const FAMILY = "11111111-1111-1111-1111-1111111e4e49";

type Entity = { entity_id: string; state: string; attributes: Record<string, unknown> };
const ent = (entity_id: string, state: string, unit?: string): Entity => ({
  entity_id,
  state,
  attributes: unit ? { unit_of_measurement: unit } : {},
});

const FULL: EnergyConfig = {
  solar_power: "sensor.box_solar",
  home_consumption: "sensor.box_house",
  grid_power: "sensor.box_grid",
  battery_soc: "sensor.box_soc",
  solar_energy_today: "sensor.box_solar_total",
};
const FULL_STATES = [
  ent("sensor.box_solar", "3200", "W"),
  ent("sensor.box_house", "1.1", "kW"),
  ent("sensor.box_grid", "-1400", "W"),
  ent("sensor.box_soc", "64", "%"),
  ent("sensor.box_solar_total", "0", "kWh"),
];

test.describe("the designed Home's energy box", () => {
  let dom: DomRender;
  let settings: Record<string, unknown> | null;
  let entities: Entity[];
  /** Today's change per counter, as /api/homeassistant/statistics answers it. */
  let today: Record<string, number>;
  let enabledPlugins: Record<string, boolean> | null;
  let requests: string[];
  let client: QueryClient;
  const realFetch = globalThis.fetch;
  const HA = { url: "http://ha.local:8123", access_token: "token" };

  test.beforeEach(async () => {
    settings = { ...HA, energy_config: FULL };
    entities = FULL_STATES;
    today = { "sensor.box_solar_total": 12.4 };
    enabledPlugins = null;
    requests = [];
    dom = await domRender();
    globalThis.fetch = (async (input: string) => {
      const url = new URL(String(input), "http://localhost");
      requests.push(url.pathname);
      if (url.pathname === "/api/settings") return Response.json({ value: settings });
      if (url.pathname === "/api/homeassistant/family-states") return Response.json({ entities });
      if (url.pathname === "/api/homeassistant/statistics") {
        const ids = (url.searchParams.get("statistic_ids") ?? "").split(",");
        return Response.json({ statistics: Object.fromEntries(ids.filter((id) => id in today).map((id) => [id, [{ change: today[id] }]])) });
      }
      if (url.pathname.includes("/api/session/token")) {
        return Response.json({ token: "family-token", expiresAt: Math.floor(Date.now() / 1000) + 3600, session: "ok" });
      }
      // The enabled_plugins setting, read straight from PostgREST (useSetting).
      if (url.pathname.includes("/rest/v1/settings")) {
        return Response.json(settingRows(url.href, (key) => (key === "enabled_plugins" ? enabledPlugins ?? undefined : undefined)));
      }
      return new Response("null", { status: 404 });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: FAMILY } as never });
  });

  test.afterEach(() => {
    dom.close();
    client?.clear();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  async function show(which: "box" | "card" = "box") {
    const { EnergyHomeWidget } = require("../src/components/layouts/home-widgets/energy") as typeof import("../src/components/layouts/home-widgets/energy");
    const { EnergyWidget } = require("../src/components/widgets/energy-widget") as typeof import("../src/components/widgets/energy-widget");
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const intl = { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    const item = { id: "e", widget: "energy", x: 0, y: 0, w: 12, h: 8, text: "M" } as const;
    const widget =
      which === "box" ? createElement(EnergyHomeWidget, { item, box: { width: 400, height: 240 } }) : createElement(EnergyWidget);
    await dom.render(createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl, widget)));
    await dom.wait(400);
  }
  const q = (selector: string) => dom.document.querySelector(selector);
  const text = (selector: string) => q(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  const box = () => q('[data-testid="home-energy"]');

  test("shows what the house does right now, today's solar in kWh and the battery, and opens /energy", async () => {
    await show();
    expect(box()?.getAttribute("href")).toBe("/energy");
    expect(text('[data-testid="home-energy"] [data-figure="solarToday"]')).toBe("12.4 kWh");
    expect(text('[data-testid="home-energy"] [data-figure="battery"]')).toBe("64%");
    // The battery's charge is the figure; the line says the rest, and not the charge twice.
    expect(text('[data-testid="home-energy"] [data-energy-now]')).toBe("Solar 3.2 kW · Home 1.1 kW · Exporting 1.4 kW");
    expect(box()!.textContent).toContain(en.energy.box.solarToday);
    expect(box()!.textContent).toContain(en.energy.box.battery);
  });

  test("a battery that charges keeps that in the line, without its charge", async () => {
    settings = { ...HA, energy_config: { ...FULL, battery_power: "sensor.box_bat" } };
    entities = [...FULL_STATES, ent("sensor.box_bat", "800", "W")];
    await show();
    expect(text('[data-testid="home-energy"] [data-energy-now]')).toContain("Battery charging 800 W");
    expect(text('[data-testid="home-energy"] [data-energy-now]')).not.toContain("64");
  });

  test("not configured: the set-up prompt, to the energy settings", async () => {
    settings = { ...HA, energy_config: {} };
    await show();
    expect(box()?.hasAttribute("data-set-up")).toBe(true);
    expect(box()?.getAttribute("href")).toBe("/settings/energy");
    expect(q("[data-figure]")).toBeNull();
  });

  test("Home Assistant not connected: the set-up prompt, to its settings", async () => {
    settings = { url: "http://ha.local:8123", energy_config: FULL };
    await show();
    expect(box()?.hasAttribute("data-set-up")).toBe(true);
    expect(box()?.getAttribute("href")).toBe("/settings/homeassistant");
  });

  test("the energy plugin off: the set-up prompt, to the plugins", async () => {
    enabledPlugins = { energy: false };
    await show();
    for (let waited = 0; waited < 2000 && !box()?.hasAttribute("data-set-up"); waited += 50) await dom.wait(50);
    expect(box()?.hasAttribute("data-set-up")).toBe(true);
    expect(box()?.getAttribute("href")).toBe("/settings/plugins");
  });

  test("unknown is a dash, never 0", async () => {
    today = {};
    entities = FULL_STATES.map((e) => (e.entity_id === "sensor.box_soc" ? ent("sensor.box_soc", "unavailable", "%") : e));
    await show();
    expect(text('[data-testid="home-energy"] [data-figure="solarToday"]')).toBe("—");
    expect(text('[data-testid="home-energy"] [data-figure="battery"]')).toBe("—");
    expect(box()!.textContent).not.toMatch(/(^|[^\d.])0(\.0)? ?(kWh|%)/);
  });

  test("a counter or a charge that is not configured is not shown at all", async () => {
    settings = { ...HA, energy_config: { solar_power: "sensor.box_solar", grid_power: "sensor.box_grid" } };
    await show();
    expect(q('[data-figure="solarToday"]')).toBeNull();
    expect(q('[data-figure="battery"]')).toBeNull();
    expect(text('[data-testid="home-energy"] [data-energy-now]')).toBe("Solar 3.2 kW · Home 1.8 kW · Exporting 1.4 kW");
  });

  test("it reads the family's one poll", async () => {
    await show();
    expect(requests.filter((p) => p === "/api/homeassistant/family-states")).toHaveLength(1);
    const keys = client.getQueryCache().findAll({ queryKey: ["ha-states"] }).map((x) => JSON.stringify(x.queryKey));
    expect(keys).toEqual([JSON.stringify(["ha-states", FAMILY])]);
  });

  test("the dashboard's card behind the same switch shows the same figures", async () => {
    await show("card");
    const card = q('[data-testid="energy-widget"]');
    expect(card?.getAttribute("href")).toBe("/energy");
    expect(text('[data-testid="energy-widget"] [data-figure="solarToday"]')).toBe("12.4 kWh");
    expect(text('[data-testid="energy-widget"] [data-figure="battery"]')).toBe("64%");
    expect(text('[data-testid="energy-widget"] [data-energy-now]')).toBe("Solar 3.2 kW · Home 1.1 kW · Exporting 1.4 kW");
  });
});

test.describe("the energy box in the catalogue and the settings", () => {
  test("it is a fixed Home widget, as wide as the vehicles box and tall enough for its line", () => {
    expect(HOME_WIDGETS.energy.kind).toBe("fixed");
    expect(HOME_WIDGETS.energy.box.w).toBe(HOME_WIDGETS.vehicles.box.w);
    expect(HOME_WIDGETS.energy.box.h).toBeGreaterThan(HOME_WIDGETS.vehicles.box.h);
    // Its minimum is the car's, a little wider for a whole title.
    expect(HOME_WIDGETS.energy.need(18).h).toBe(HOME_WIDGETS.vehicles.need(18).h);
  });

  test("it has a component in a box", () => {
    const rest = readFileSync(join(SRC, "components", "layouts", "home-widgets", "rest.ts"), "utf8");
    expect(rest).toMatch(/^\s+energy: EnergyHomeWidget,$/m);
  });

  test("it is a card of Settings -> Widgets, off until a family turns it on", () => {
    expect(DEFAULT_WIDGET_ORDER).toContain("energy");
    expect(DEFAULT_WIDGET_VISIBILITY.energy).toBe(false);
    const page = readFileSync(join(SRC, "app", "settings", "widgets", "page.tsx"), "utf8");
    expect(page).toMatch(/\{ key: "energy", labelKey: "energyLabel", descriptionKey: "energyDescription"/);
    const dashboard = readFileSync(join(SRC, "app", "page.tsx"), "utf8");
    expect(dashboard).toMatch(/^\s+energy: <EnergyWidget \/>,$/m);
  });

  test("it is named in every language, in the settings and in the layout editor", () => {
    for (const [lang, m] of Object.entries({ en, de, fr, zh })) {
      const w = (m as typeof en).settings.widgets as unknown as Record<string, string>;
      expect(w.energyLabel, lang).toBeTruthy();
      expect(w.energyDescription, lang).toBeTruthy();
      expect(((m as typeof en).settings.layouts.editor.homeWidgets as unknown as Record<string, string>).energy, lang).toBeTruthy();
    }
  });

  test("the screens' poll carries every entity the box reads", () => {
    const config: EnergyConfig = {
      ...FULL,
      battery_power: "sensor.box_bat",
      battery_charge_power: "sensor.box_bat_in",
      battery_discharge_power: "sensor.box_bat_out",
      grid_import_power: "sensor.box_imp",
      grid_export_power: "sensor.box_exp",
      grid_to_battery_power: "sensor.box_g2b",
    };
    const used = collectUsedEntityIds(FAMILY, { catalogue: [], vehicles: [], mediaPlayers: [] }, { energy_config: config });
    for (const id of [...livePowerEntityIds(config), config.solar_energy_today!]) expect(used.has(id), id).toBe(true);
  });
});
