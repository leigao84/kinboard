import { test, expect } from "@playwright/test";
import { createElement, useEffect, type ComponentProps } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { emptyDatabaseAnswer } from "./helpers/empty-database";
import { genericHaEnergyDriver } from "../src/plugins/energy/drivers/generic-ha-energy";
import { HISTORY_END_NOW, useMultiEntityHistory } from "../src/hooks/use-home-assistant";
import { useFamilyStore } from "../src/stores/family-store";
import type { EnergyConfig } from "../src/types/home-assistant";

/*
  The energy page's live figures, its refresh button, its failures and its
  chart windows.

  - The combined grid sensor (`grid_power`) was offered by the settings form
    and used as the import/export fallback, but never fetched: grid 0 W, and a
    house figure short by whatever it drew from the grid.
  - A configured house-consumption sensor was ignored for the live house
    figure.
  - A sensor Home Assistant reported as unavailable became 0.
  - Refresh refetched the Home Assistant settings, not the figures.
  - The menu and the page disagreed on whether energy was configured.
  - Failed totals and history read as 0 kWh, "Balanced" and "no data".
  - The week and month charts asked for the same window on every refetch.
*/

const SRC = join(__dirname, "..", "src");
const FAMILY = "11111111-1111-1111-1111-111111111111";
// Checked without children, which come as the third argument.
const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = { locale: "en", messages: en, timeZone: "UTC" };
const intl = intlProps as ComponentProps<typeof NextIntlClientProvider>;

type Entity = { entity_id: string; state: string; attributes: Record<string, unknown> };
const ent = (entity_id: string, state: string, unit?: string): Entity => ({
  entity_id,
  state,
  attributes: unit ? { unit_of_measurement: unit } : {},
});

test("the menu and the page ask the same question", () => {
  // Only a combined grid sensor: the page drew it, the menu hid it.
  expect(genericHaEnergyDriver.isConfigured({ grid_power: "sensor.grid" })).toBe(true);
  // Only a battery: the menu showed it, the page said "not configured".
  expect(genericHaEnergyDriver.isConfigured({ battery_power: "sensor.battery" })).toBe(true);
  expect(genericHaEnergyDriver.isConfigured({})).toBe(false);
  expect(genericHaEnergyDriver.isConfigured(undefined)).toBe(false);
});

test.describe("energy page", () => {
  let dom: DomRender;
  let config: EnergyConfig;
  let entities: Entity[];
  let fail: { statistics?: boolean; history?: boolean };
  let requests: { path: string; params: URLSearchParams }[];
  const realFetch = globalThis.fetch;

  test.beforeEach(async () => {
    entities = [];
    fail = {};
    requests = [];
    dom = await domRender();
    globalThis.fetch = (async (input: string) => {
      const url = new URL(String(input), "http://localhost");
      requests.push({ path: url.pathname, params: url.searchParams });
      if (url.pathname === "/api/settings") {
        return Response.json({ value: { url: "http://ha.local", access_token: "token", energy_config: config } });
      }
      // Since #853 the page reads the family's shared poll: the server answers
      // with every entity the family uses (energy config included), the page picks its own.
      if (url.pathname === "/api/homeassistant/family-states") {
        return Response.json({ entities });
      }
      if (url.pathname === "/api/homeassistant/history") {
        if (fail.history) return Response.json({ error: "down" }, { status: 502 });
        return Response.json({ histories: [] });
      }
      if (url.pathname === "/api/homeassistant/statistics") {
        if (fail.statistics) return Response.json({ error: "down" }, { status: 502 });
        return Response.json({ statistics: { "sensor.import_total": [{ change: 4.2 }] } });
      }
      return emptyDatabaseAnswer(input) ?? new Response("null", { status: 404 });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: FAMILY } as never });
  });

  test.afterEach(() => {
    dom.close();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  async function show(wait = 300) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The energy card formats readings using the household settings. Supply
    // them locally like energy-page.spec.ts so a missing setting cannot retry
    // against a later Home Assistant test's fetch stub in the same worker.
    client.setQueryData(["settings", FAMILY, "holiday_region"], null);
    client.setQueryData(["settings", FAMILY, "currency"], "EUR");
    client.setQueryDefaults(["settings"], { staleTime: Infinity });
    await dom.render(
      createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl, createElement(genericHaEnergyDriver.Card))),
    );
    await dom.wait(wait);
  }
  const flowText = () => dom.document.querySelector("svg[role=img]")?.textContent ?? "";
  const count = (path: string) => requests.filter((r) => r.path === path).length;

  test("a kW grid sensor reaches the flow; an unavailable one is a dash", async () => {
    config = { solar_power: "sensor.solar", grid_power: "sensor.grid", battery_soc: "sensor.soc", battery_power: "sensor.bat" };
    entities = [ent("sensor.solar", "unavailable"), ent("sensor.grid", "3.2", "kW"), ent("sensor.soc", "64", "%"), ent("sensor.bat", "0", "W")];
    await show();
    expect(requests.some((r) => r.path === "/api/homeassistant/family-states"), "the page reads the shared poll").toBe(true);
    const flow = flowText();
    expect(flow).toContain("Grid3.2 kWImporting");
    expect(flow).toContain("Solar—");
    expect(flow).toContain("64%");
    // The house is grid + solar - battery, and the sun has no reading.
    expect(flow).toContain("Home—");
  });

  test("the house sensor is the house figure", async () => {
    config = { solar_power: "sensor.solar", grid_power: "sensor.grid", home_consumption: "sensor.house" };
    entities = [ent("sensor.solar", "1000", "W"), ent("sensor.grid", "200", "W"), ent("sensor.house", "750", "W")];
    await show();
    expect(flowText()).toContain("Home750 W");
  });

  test("a battery-only setup shows the page", async () => {
    config = { battery_power: "sensor.bat", battery_soc: "sensor.soc" };
    entities = [ent("sensor.bat", "-400", "W"), ent("sensor.soc", "80", "%")];
    await show();
    expect(dom.document.body.textContent).not.toContain(en.energy.notConfiguredTitle);
    expect(flowText()).toContain("Battery400 W80% · discharging");
  });

  test("refresh asks for the states, the totals and the charts — not the settings", async () => {
    config = { solar_power: "sensor.solar", grid_import: "sensor.import_total" };
    entities = [ent("sensor.solar", "1000", "W")];
    await show();
    const before = {
      states: count("/api/homeassistant/family-states"),
      statistics: count("/api/homeassistant/statistics"),
      history: count("/api/homeassistant/history"),
      settings: count("/api/settings"),
    };
    const button = dom.document.querySelector<HTMLButtonElement>(`button[aria-label="${en.energy.refreshAria}"]`);
    expect(button).not.toBeNull();
    button!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    await dom.wait(200);
    expect(count("/api/homeassistant/family-states")).toBe(before.states + 1);
    expect(count("/api/homeassistant/statistics")).toBe(before.statistics + 1);
    expect(count("/api/homeassistant/history")).toBeGreaterThan(before.history);
    expect(count("/api/settings")).toBe(before.settings);
  });

  test("failed totals say so, with a retry, instead of 0 kWh and Balanced", async () => {
    config = { solar_power: "sensor.solar", grid_import: "sensor.import_total" };
    entities = [ent("sensor.solar", "1000", "W")];
    fail.statistics = true;
    // The totals' query tries twice, a second apart.
    await show(1500);
    const text = dom.document.body.textContent ?? "";
    expect(text).not.toContain("0.0 kWh");
    // No autarky tile at all, rather than a 0 % (or 100 %) made of nothing.
    expect(dom.document.querySelector('[data-figure="autarky"]')).toBeNull();
    expect(text).toContain(en.energy.statsLoadFailed);
    fail.statistics = false;
    const retry = [...dom.document.querySelectorAll<HTMLButtonElement>("[role=alert] button")][0];
    retry.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    await dom.wait(300);
    expect(dom.document.body.textContent).not.toContain(en.energy.statsLoadFailed);
    expect(dom.document.body.textContent).toContain("4.2");
  });

  test("failed history says so instead of no data", async () => {
    config = { solar_power: "sensor.solar" };
    entities = [ent("sensor.solar", "1000", "W")];
    fail.history = true;
    await show();
    const text = dom.document.body.textContent ?? "";
    expect(text).not.toContain(en.energy.chartNoData);
    expect(text).toContain(en.energy.historyLoadFailed);
  });
});

test.describe("history windows that end now", () => {
  let dom: DomRender;
  const ends: (string | null)[] = [];
  const realFetch = globalThis.fetch;

  test.afterEach(() => {
    dom.close();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  test("each fetch of the same query asks up to its own now", async () => {
    dom = await domRender();
    globalThis.fetch = (async (input: string) => {
      // Other requests in the shared test worker are not history samples.
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/homeassistant/history") {
        ends.push(url.searchParams.get("end_time"));
      }
      return Response.json({ histories: [] });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: FAMILY } as never });
    let refetch: (() => unknown) | null = null;
    function Probe() {
      const q = useMultiEntityHistory(["sensor.solar"], "2026-12-01T00:00:00.000Z", HISTORY_END_NOW);
      useEffect(() => {
        refetch = q.refetch;
      });
      return null;
    }
    await dom.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Probe)));
    await dom.wait(50);
    await dom.wait(20);
    refetch!();
    await dom.wait(50);
    expect(ends).toHaveLength(2);
    expect(ends[0]).not.toBeNull();
    expect(ends[1]).not.toBeNull();
    expect(Date.parse(ends[1]!)).toBeGreaterThan(Date.parse(ends[0]!));
  });
});

test("the vehicle card's history ends its week and month windows now", () => {
  const file = join(SRC, "plugins", "vehicles", "components", "vehicle-history.tsx");
  const code = readFileSync(file, "utf8");
  expect(code, file).toMatch(/(selectedPeriod|period) === "today" \? undefined : HISTORY_END_NOW/);
  expect(code, file).not.toMatch(/historyEndTime = useMemo/);
});

test("the energy page reads raw history for Today only; week, month and year are statistics", () => {
  // The charts moved out of the driver with the page (plugins/energy/components).
  const code = readFileSync(join(SRC, "plugins", "energy", "components", "energy-charts.tsx"), "utf8");
  expect(code).not.toContain("HISTORY_END_NOW");
  expect(code).toContain("useEnergySeries(");
  // every raw-history query is gated on Today
  expect(code.match(/enabled: isToday && /g)?.length).toBe(3);
});
