import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { HA_TOKEN_REJECTED } from "../src/lib/ha-connection";
import de from "../messages/de.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { emptyDatabaseAnswer } from "./helpers/empty-database";
import { genericHaEnergyDriver } from "../src/plugins/energy/drivers/generic-ha-energy";
import { formatEnergyMoney } from "../src/plugins/energy/components/energy-figures";
import { formatPercent } from "../src/lib/format-percent";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { invertedIds } from "../src/plugins/energy/series";
import { withField } from "../src/plugins/energy/drivers/generic-ha-energy";
import { useFamilyStore } from "../src/stores/family-store";
import type { EnergyConfig } from "../src/types/home-assistant";

/*
  The energy page rebuilt (plugins/energy/components/energy-page.tsx).

  - A "right now" line above the flow, with only what is known.
  - The flow draws only what is configured: no battery node without a
    battery; a configured grid without a reading is "—" with no line; a car
    node while a car charges, with what it draws.
  - Money only where a price was entered, in the family's currency
    (EnergyConfig.currency, else the household's), formatted for the locale.
  - Unknown is never 0: autarky without the grid is "—".
  - Today's figures say what yesterday came to, from the day buckets; nothing
    when yesterday is unknown.
  - The settings form: "Invert" for each combined sensor, a currency field,
    prices that can be emptied, chart lines that say what they choose.

  The text sizes of the flow and the landscape layout need a browser:
  e2e/energy-layout.spec.ts.
*/

const FAMILY = "11111111-1111-1111-1111-111111111111";

type Entity = { entity_id: string; state: string; attributes: Record<string, unknown> };
const ent = (entity_id: string, state: string, unit?: string): Entity => ({
  entity_id,
  state,
  attributes: unit ? { unit_of_measurement: unit } : {},
});

/** Everything a full house has, counters included. */
const FULL: EnergyConfig = {
  solar_power: "sensor.solar",
  home_consumption: "sensor.house",
  grid_power: "sensor.grid",
  battery_power: "sensor.bat",
  battery_soc: "sensor.soc",
  solar_energy_today: "sensor.solar_total",
  grid_import: "sensor.import_total",
  grid_export: "sensor.export_total",
  battery_energy_in: "sensor.bat_in_total",
  grid_to_battery_energy: "sensor.g2b_total",
};
const FULL_STATES = [
  ent("sensor.solar", "3200", "W"),
  ent("sensor.house", "1.1", "kW"),
  ent("sensor.grid", "-1400", "W"),
  ent("sensor.bat", "0", "W"),
  ent("sensor.soc", "64", "%"),
  ent("sensor.solar_total", "0", "kWh"),
  ent("sensor.import_total", "0", "kWh"),
  ent("sensor.export_total", "0", "kWh"),
  ent("sensor.bat_in_total", "0", "kWh"),
  ent("sensor.g2b_total", "0", "kWh"),
];
/** Today's counters (the live path). */
const TODAY: Record<string, number> = {
  "sensor.solar_total": 12,
  "sensor.import_total": 4.2,
  "sensor.export_total": 3,
  "sensor.bat_in_total": 2,
  "sensor.g2b_total": 0.5,
};

const BLITZ = {
  id: "c0ffee00-0000-4000-8000-00000000b117",
  family_id: FAMILY,
  vendor: "tesla",
  nickname: "Blitz",
  color: null,
  image_url: null,
  position: 0,
  config: { battery_level: "sensor.blitz_battery", charging_state: "sensor.blitz_charging", charging_rate: "sensor.blitz_power" },
  created_at: "2026-12-01T00:00:00.000Z",
};

test.describe("energy page", () => {
  let dom: DomRender;
  let config: EnergyConfig;
  let entities: Entity[];
  let statesStatus: number;
  let statesCode: string | undefined;
  let holdStates: Promise<void> | null;
  let client: QueryClient;
  let vehicles: unknown[];
  /** Day buckets by id: yesterday's change, for the trend. */
  let yesterday: Record<string, number>;
  /** The week, month and year buckets: change per bucket index, null for none. */
  let buckets: Record<string, (i: number) => number | null>;
  let missing: string[];
  let seriesRequests: URLSearchParams[];
  let requests: string[];
  const realFetch = globalThis.fetch;

  test.beforeEach(async () => {
    entities = [];
    statesStatus = 200;
    statesCode = undefined;
    holdStates = null;
    vehicles = [];
    yesterday = {};
    buckets = {};
    missing = [];
    seriesRequests = [];
    requests = [];
    dom = await domRender();
    globalThis.fetch = (async (input: string) => {
      const url = new URL(String(input), "http://localhost");
      requests.push(url.pathname);
      if (url.pathname === "/api/settings") {
        return Response.json({ value: { url: "http://ha.local", access_token: "token", energy_config: config } });
      }
      if (url.pathname === "/api/homeassistant/family-states") {
        if (holdStates) await holdStates;
        return statesStatus === 200
          ? Response.json({ entities })
          : Response.json({ error: "failed", code: statesCode }, { status: statesStatus });
      }
      if (url.pathname === "/api/vehicles") return Response.json({ vehicles });
      if (url.pathname === "/api/homeassistant/history") return Response.json({ histories: [] });
      if (url.pathname === "/api/homeassistant/statistics") {
        const ids = (url.searchParams.get("statistic_ids") ?? "").split(",");
        if (url.searchParams.get("source") === "statistics") {
          const starts = (url.searchParams.get("bucket_starts") ?? "").split(",").map(Number);
          if (starts.length === 2) {
            // Yesterday and today: yesterday's change at the first bucket's start.
            const statistics = Object.fromEntries(
              ids.filter((id) => id in yesterday).map((id) => [id, [{ start: starts[0], change: yesterday[id] }]]),
            );
            return Response.json({ statistics, source: "statistics", missing: [] });
          }
          seriesRequests.push(url.searchParams);
          const statistics = Object.fromEntries(
            ids
              .filter((id) => id in buckets && !missing.includes(id))
              .map((id) => [id, starts.map((start, i) => ({ start, change: buckets[id](i) })).filter((p) => p.change !== null)]),
          );
          return Response.json({ statistics, source: "statistics", missing: ids.filter((id) => missing.includes(id)) });
        }
        return Response.json({ statistics: Object.fromEntries(ids.filter((id) => id in TODAY).map((id) => [id, [{ change: TODAY[id] }]])) });
      }
      return emptyDatabaseAnswer(input) ?? new Response("null", { status: 404 });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: FAMILY } as never });
  });

  test.afterEach(async () => {
    // Let the queries' own timers run out while the document is still there: one that fires after
    // close() throws "window is not defined" into whichever test comes next.
    await dom.wait(100);
    dom.close();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  async function show(options: { locale?: "en" | "de"; currency?: string; region?: string } = {}) {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The household's settings (currency, holiday region) come from the database.
    client.setQueryData(["settings", FAMILY, "currency"], options.currency ?? "EUR");
    client.setQueryData(["settings", FAMILY, "holiday_region"], options.region ? { code: options.region } : null);
    client.setQueryDefaults(["settings"], { staleTime: Infinity });
    const locale = options.locale ?? "en";
    const intl = { locale, messages: locale === "de" ? de : en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    await dom.render(createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl, createElement(genericHaEnergyDriver.Card))));
    await dom.wait(400);
  }
  const q = (selector: string) => dom.document.querySelector(selector);
  const text = (selector: string) => q(selector)?.textContent ?? null;
  const figure = (key: string) => q(`[data-figure="${key}"]`);
  const flowNode = (key: string) => q(`[data-energy-flow] [data-node="${key}"]`);
  const flowLink = (key: string) => q(`[data-energy-flow] [data-link="${key}"]`);

  test("Home Assistant not answering is said on the page, not only shown as dashes", async () => {
    config = FULL;
    statesStatus = 502;
    await show();
    const notice = Array.from(dom.document.querySelectorAll('[role="alert"]')).find((el) =>
      el.textContent?.includes(en.homeAutomation.unreachableTitle),
    );
    expect(notice?.textContent).toContain(en.homeAutomation.unreachableValuesBody);
    expect(q("[data-energy-flow]"), "the flow, not an endless skeleton").not.toBeNull();

    statesStatus = 200;
    entities = FULL_STATES;
    const retry = Array.from(notice!.querySelectorAll("button")).find((b) => b.textContent === en.homeAutomation.unreachableRetry);
    await act(async () => {
      retry!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await dom.wait(400);
    expect(text("[data-energy-now]")).toContain("Solar 3.2 kW");
    expect(dom.document.body.textContent).not.toContain(en.homeAutomation.unreachableTitle);
  });

  test("a refused token stays the reason while the page asks again", async () => {
    config = FULL;
    statesStatus = 502;
    statesCode = HA_TOKEN_REJECTED;
    await show();
    expect(dom.document.body.textContent).toContain(en.homeAutomation.tokenRejectedTitle);

    let release = () => {};
    holdStates = new Promise<void>((resolve) => (release = resolve));
    await act(async () => {
      void client.invalidateQueries({ queryKey: ["ha-states"] });
    });
    await dom.wait(100);
    expect(client.isFetching({ queryKey: ["ha-states"] }), "asking again").toBe(1);
    expect(dom.document.body.textContent).toContain(en.homeAutomation.tokenRejectedTitle);
    expect(dom.document.body.textContent).not.toContain(en.homeAutomation.unreachableTitle);
    release();
    await dom.wait(50);
  });

  test.describe("now line", () => {
    test("it sits above the flow and says what the house is doing", async () => {
      config = FULL;
      entities = FULL_STATES;
      await show();
      const line = q("[data-energy-now]");
      const flow = q("[data-energy-flow]");
      expect(line).not.toBeNull();
      expect(line!.textContent).toBe("Solar 3.2 kW · Home 1.1 kW · Battery 64% · Exporting 1.4 kW");
      expect(line!.compareDocumentPosition(flow!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    test("only the known parts", async () => {
      config = FULL;
      entities = FULL_STATES.map((e) => (e.entity_id === "sensor.solar" ? ent("sensor.solar", "unavailable", "W") : e));
      await show();
      expect(text("[data-energy-now]")).toBe("Home 1.1 kW · Battery 64% · Exporting 1.4 kW");
    });
  });

  test.describe("flow nodes", () => {
    test("no battery configured: no battery node and no line to it", async () => {
      config = { solar_power: "sensor.solar", grid_power: "sensor.grid" };
      entities = [ent("sensor.solar", "1200", "W"), ent("sensor.grid", "300", "W")];
      await show();
      expect(flowNode("solar")).not.toBeNull();
      expect(flowNode("battery")).toBeNull();
      expect(flowLink("battery")).toBeNull();
    });

    test("a configured grid without a reading: the node with a dash, no line", async () => {
      config = { solar_power: "sensor.solar", grid_power: "sensor.grid" };
      entities = [ent("sensor.solar", "1200", "W"), ent("sensor.grid", "unavailable", "W")];
      await show();
      expect(flowNode("grid")?.textContent).toContain("—");
      expect(flowLink("grid")).toBeNull();
      expect(flowLink("solar")).not.toBeNull();
    });

    test("a car charging at 7.4 kW is a car node that says so", async () => {
      config = { solar_power: "sensor.solar", grid_power: "sensor.grid" };
      vehicles = [BLITZ];
      entities = [
        ent("sensor.solar", "1200", "W"),
        ent("sensor.grid", "6400", "W"),
        ent("sensor.blitz_battery", "64", "%"),
        ent("sensor.blitz_charging", "charging"),
        ent("sensor.blitz_power", "7.4", "kW"),
      ];
      await show();
      expect(flowNode("ev")?.textContent).toContain("7.4 kW");
      expect(flowLink("ev")).not.toBeNull();
    });

    test("house sensor includes the wallbox (the default): Home is unchanged and the car is part of it", async () => {
      config = { solar_power: "sensor.solar", grid_power: "sensor.grid", home_consumption: "sensor.house" };
      vehicles = [BLITZ];
      entities = [
        ent("sensor.solar", "1200", "W"),
        ent("sensor.grid", "6400", "W"),
        ent("sensor.house", "7.6", "kW"),
        ent("sensor.blitz_battery", "64", "%"),
        ent("sensor.blitz_charging", "charging"),
        ent("sensor.blitz_power", "7.4", "kW"),
      ];
      await show();
      expect(text("[data-energy-now]")).toContain("Home 7.6 kW");
      expect(flowNode("ev")?.textContent).toContain("7.4 kW");
      expect(flowNode("ev")?.textContent).toContain(en.homeAutomation.charts.evIncluded);
    });

    test("house sensor without the wallbox: the car's power is added on top, and the car is not part of Home", async () => {
      config = { solar_power: "sensor.solar", grid_power: "sensor.grid", home_consumption: "sensor.house", home_includes_wallbox: false };
      vehicles = [BLITZ];
      entities = [
        ent("sensor.solar", "1200", "W"),
        ent("sensor.grid", "6400", "W"),
        ent("sensor.house", "1.1", "kW"),
        ent("sensor.blitz_battery", "64", "%"),
        ent("sensor.blitz_charging", "charging"),
        ent("sensor.blitz_power", "7.4", "kW"),
      ];
      await show();
      expect(text("[data-energy-now]")).toContain("Home 8.5 kW");
      expect(flowNode("ev")?.textContent).toContain("7.4 kW");
      expect(flowNode("ev")?.textContent).not.toContain(en.homeAutomation.charts.evIncluded);
    });

    test("no car, or no car charging: no car node", async () => {
      config = { solar_power: "sensor.solar", grid_power: "sensor.grid" };
      entities = [ent("sensor.solar", "1200", "W"), ent("sensor.grid", "300", "W")];
      await show();
      expect(flowNode("ev")).toBeNull();
      dom.close();
      dom = await domRender();
      vehicles = [BLITZ];
      entities = [
        ...entities,
        ent("sensor.blitz_battery", "64", "%"),
        ent("sensor.blitz_charging", "stopped"),
        ent("sensor.blitz_power", "0", "kW"),
      ];
      await show();
      expect(requests).toContain("/api/vehicles");
      expect(flowNode("ev")).toBeNull();
    });
  });

  test.describe("prices", () => {
    test("no prices: no cost, savings or revenue anywhere", async () => {
      config = FULL;
      entities = FULL_STATES;
      await show();
      expect(figure("solar")).not.toBeNull();
      for (const key of ["cost", "savings", "revenue", "gridChargingCost"]) expect(figure(key), key).toBeNull();
      // The battery insights are there, without their money tile.
      expect(figure("gridToBattery")).not.toBeNull();
      expect(dom.document.body.textContent).not.toContain("€");
    });

    test("an import price of 0.30 in CHF: the cost in CHF, written the de-CH way", async () => {
      config = { ...FULL, cost_per_kwh_import: 0.3, currency: "CHF" };
      entities = FULL_STATES;
      await show({ locale: "de", region: "CH" });
      const expected = new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format(4.2 * 0.3);
      expect(expected).toContain("CHF");
      expect(figure("cost")?.textContent).toContain(expected);
      expect(figure("savings")?.textContent).toContain(new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format((12 - 3) * 0.3));
      // No export price: no revenue.
      expect(figure("revenue")).toBeNull();
    });

    test("no currency set: the household's", async () => {
      config = { ...FULL, cost_per_kwh_import: 0.3 };
      entities = FULL_STATES;
      await show({ currency: "SEK" });
      expect(figure("cost")?.textContent).toContain(formatEnergyMoney(4.2 * 0.3, "SEK", "en-US"));
    });

    test("a price of 0 is a price", async () => {
      config = { ...FULL, cost_per_kwh_import: 0, cost_per_kwh_export: 0 };
      entities = FULL_STATES;
      await show();
      expect(figure("cost")?.textContent).toContain(formatEnergyMoney(0, "EUR", "en-US"));
      expect(figure("revenue")).not.toBeNull();
    });
  });

  test("unknown figures: without the grid, autarky is a dash", async () => {
    config = { solar_power: "sensor.solar", solar_energy_today: "sensor.solar_total" };
    entities = [ent("sensor.solar", "1200", "W"), ent("sensor.solar_total", "0", "kWh")];
    await show();
    expect(figure("solar")?.textContent).toContain("12.0 kWh");
    expect(figure("autarky")?.textContent).toContain("—");
    expect(figure("autarky")?.textContent).not.toContain("100");
  });

  test.describe("trend", () => {
    test("today's figures say what yesterday came to", async () => {
      config = FULL;
      entities = FULL_STATES;
      yesterday = { "sensor.solar_total": 9.5, "sensor.import_total": 6, "sensor.export_total": 1, "sensor.bat_in_total": 1, "sensor.g2b_total": 0 };
      await show();
      expect(figure("solar")?.querySelector("[data-tile-detail]")?.textContent).toBe("Yesterday 9.5 kWh");
      // 6 + 9.5 - 1 - 1 = 13.5
      expect(figure("consumption")?.querySelector("[data-tile-detail]")?.textContent).toBe("Yesterday 13.5 kWh");
    });

    test("nothing when yesterday is unknown", async () => {
      config = FULL;
      entities = FULL_STATES;
      await show();
      expect(figure("solar")).not.toBeNull();
      expect(dom.document.querySelectorAll("[data-tile-detail]").length).toBe(0);
    });
  });

  test.describe("week, month and year totals", () => {
    async function pick(label: string) {
      const button = [...dom.document.querySelectorAll("[data-testid=energy-period] button")].find((b) => b.textContent === label);
      expect(button, label).toBeTruthy();
      button!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await dom.wait(400);
    }

    test("Year asks for month buckets and shows the twelve months' sum", async () => {
      config = FULL;
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": (i) => i + 1, "sensor.import_total": () => 2 };
      await show();
      await pick(en.energy.tabYear);
      const req = seriesRequests.find((p) => (p.get("statistic_ids") ?? "").includes("sensor.solar_total"));
      expect(req?.get("period")).toBe("month");
      expect(req?.get("bucket_starts")?.split(",")).toHaveLength(12);
      // 1 + 2 + … + 12
      expect(figure("solar")?.textContent).toContain("78.0 kWh");
      expect(figure("import")?.textContent).toContain("24.0 kWh");
      // Not today's live 12 kWh.
      expect(figure("solar")?.textContent).not.toContain("12.0 kWh");
    });

    test("Week adds up its day buckets", async () => {
      config = FULL;
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2, "sensor.import_total": (i) => (i < 3 ? 1.5 : null) };
      await show();
      await pick(en.energy.tabWeek);
      const req = seriesRequests.find((p) => (p.get("statistic_ids") ?? "").includes("sensor.solar_total"));
      expect(req?.get("period")).toBe("day");
      expect(req?.get("bucket_starts")?.split(",")).toHaveLength(7);
      expect(figure("solar")?.textContent).toContain("14.0 kWh");
      expect(figure("import")?.textContent).toContain("4.5 kWh");
    });

    test("the figures and the charts share one request per period", async () => {
      config = FULL;
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2 };
      await show();
      await pick(en.energy.tabWeek);
      expect(q("[data-testid=energy-charts]")).not.toBeNull();
      expect(seriesRequests.filter((p) => p.get("bucket_starts")?.split(",").length === 7)).toHaveLength(1);
      await pick(en.energy.tabYear);
      expect(seriesRequests.filter((p) => p.get("bucket_starts")?.split(",").length === 12)).toHaveLength(1);
    });

    test("more than 20 chart lines: 20 are drawn and the rest counted, the figures keep their own request", async () => {
      const lines = Array.from({ length: 25 }, (_, i) => ({ entity_id: `sensor.line${String(i).padStart(2, "0")}`, label: `Line ${i}`, color: "red" }));
      config = { ...FULL, energy_chart_entities: lines };
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2, ...Object.fromEntries(lines.map((l) => [l.entity_id, () => 1])) };
      await show();
      await pick(en.energy.tabWeek);
      const week = seriesRequests.filter((p) => p.get("bucket_starts")?.split(",").length === 7);
      const idLists = week.map((p) => (p.get("statistic_ids") ?? "").split(","));
      expect(idLists.every((ids) => ids.length <= 20)).toBe(true);
      const chart = idLists.find((ids) => ids.includes("sensor.line00"))!;
      expect(chart).toHaveLength(20);
      expect(chart).toContain("sensor.line19");
      expect(chart).not.toContain("sensor.line20");
      expect(idLists.some((ids) => ids.includes("sensor.solar_total"))).toBe(true);
      expect(text("[data-testid=energy-lines-left-out]")).toBe("5 more lines are not drawn: at most 20 fit in one chart.");
      // The figures did not suffer for it, and no counter is named in a hint about the chart.
      expect(figure("solar")?.textContent).toContain("14.0 kWh");
      expect(q("[data-testid=energy-figures] [role=alert]")).toBeNull();
    });

    test("a counter without statistics that is not a chart line is not reported under the chart", async () => {
      config = { ...FULL, energy_chart_entities: [{ entity_id: "sensor.line00", label: "Line", color: "red" }] };
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2, "sensor.line00": () => 1 };
      missing = ["sensor.g2b_total"];
      await show();
      await pick(en.energy.tabWeek);
      expect(q("[data-testid=energy-charts]")?.textContent).not.toContain("sensor.g2b_total");
      expect(q("[data-testid=energy-charts]")?.textContent).not.toContain("No long-term statistics");
    });

    test("custom lines with no data say so, although a counter has some", async () => {
      config = { ...FULL, energy_chart_entities: [{ entity_id: "sensor.line00", label: "Line", color: "red" }] };
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2 };
      await show();
      await pick(en.energy.tabWeek);
      expect(q("[data-testid=energy-charts]")?.textContent).toContain(en.energy.chartNoData);
    });

    test("a counter Home Assistant keeps no statistics for is a dash", async () => {
      config = FULL;
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2, "sensor.import_total": () => 1 };
      missing = ["sensor.import_total"];
      await show();
      await pick(en.energy.tabMonth);
      expect(figure("import")?.textContent).toContain("—");
      expect(figure("import")?.textContent).not.toMatch(/\d/);
      // And autarky, which needs the import, is unknown too.
      expect(figure("autarky")?.textContent).toContain("—");
    });

    test("a counter with no value in any bucket is a dash, never 0", async () => {
      config = FULL;
      entities = FULL_STATES;
      buckets = { "sensor.solar_total": () => 2, "sensor.export_total": () => null };
      await show();
      await pick(en.energy.tabWeek);
      expect(figure("export")?.textContent).toContain("—");
      expect(figure("export")?.textContent).not.toContain("0.0");
    });
  });

  test("the units failing to load is an error with a retry, not a column of dashes", async () => {
    config = FULL;
    entities = FULL_STATES;
    let failing = true;
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: string) => {
      if (failing && String(input).includes("/api/homeassistant/family-states")) return new Response("{}", { status: 500 });
      return stubbed(input);
    }) as typeof fetch;
    await show();
    const figures = q("[data-testid=energy-figures]")!;
    expect(figures.textContent).toContain(en.energy.statsLoadFailed);
    expect(figure("solar")).toBeNull();
    failing = false;
    const retry = [...figures.querySelectorAll("button")].find((b) => b.textContent?.trim() === en.components.retry);
    expect(retry, "a retry button").toBeTruthy();
    retry!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    await dom.wait(400);
    expect(figures.textContent).not.toContain(en.energy.statsLoadFailed);
    expect(figure("solar")?.textContent).toContain("12.0 kWh");
  });

  test("each figure appears once", async () => {
    config = { ...FULL, cost_per_kwh_import: 0.3, cost_per_kwh_export: 0.08 };
    entities = FULL_STATES;
    await show();
    const keys = [...dom.document.querySelectorAll("[data-figure]")].map((el) => el.getAttribute("data-figure"));
    expect(keys.length).toBeGreaterThan(8);
    expect(new Set(keys).size).toBe(keys.length);
    const labels = [...dom.document.querySelectorAll("[data-figure] [data-tile]")].map((el) => el.getAttribute("aria-label") ?? el.querySelector("p")?.textContent);
    expect(new Set(labels).size).toBe(labels.length);
  });

  test("while the live values load, the page says so instead of drawing nothing", async () => {
    config = FULL;
    entities = FULL_STATES;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: string) => {
      if (String(input).includes("/api/homeassistant/family-states")) await gate;
      return stubbed(input);
    }) as typeof fetch;
    await show();
    expect(q("[data-testid=energy-live-loading]")).not.toBeNull();
    expect(q("[data-energy-flow]")).toBeNull();
    release();
    await dom.wait(300);
    expect(q("[data-testid=energy-live-loading]")).toBeNull();
    expect(q("[data-energy-flow]")).not.toBeNull();
  });
});

test.describe("settings form", () => {
  let dom: DomRender;
  let stored: EnergyConfig;
  let saved: EnergyConfig[];
  const realFetch = globalThis.fetch;
  const f = en.settings.homeassistantEnergy;

  test.beforeEach(async () => {
    saved = [];
    dom = await domRender();
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/settings" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { value: { energy_config: EnergyConfig } };
        saved.push(body.value.energy_config);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/settings") {
        return Response.json({ value: { url: "http://ha.local", access_token: "token", energy_config: stored } });
      }
      if (url.pathname === "/api/homeassistant/states") return Response.json({ entities: [] });
      return emptyDatabaseAnswer(input) ?? new Response("null", { status: 404 });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: FAMILY } as never });
  });

  test.afterEach(async () => {
    await dom.wait(100);
    dom.close();
    globalThis.fetch = realFetch;
    useFamilyStore.setState({ family: null });
  });

  async function showForm() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["settings", FAMILY, "currency"], "EUR");
    client.setQueryData(["settings", FAMILY, "holiday_region"], null);
    client.setQueryDefaults(["settings"], { staleTime: Infinity });
    const intl = { locale: "en", messages: en, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>;
    await dom.render(createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl, createElement(genericHaEnergyDriver.ConfigForm))));
    await dom.wait(300);
  }
  const click = (el: Element | null) => el!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  async function save(): Promise<EnergyConfig> {
    const button = [...dom.document.querySelectorAll("button")].find((b) => b.textContent?.includes(f.saveButton));
    click(button ?? null);
    await dom.wait(300);
    expect(saved.length).toBeGreaterThan(0);
    return saved[saved.length - 1];
  }

  test("an Invert switch for each combined sensor saves invert.{slot}", async () => {
    stored = { grid_power: "sensor.grid", battery_power: "sensor.bat" };
    await showForm();
    const grid = dom.document.getElementById("energy-invert-grid");
    const battery = dom.document.getElementById("energy-invert-battery");
    expect(grid?.getAttribute("role")).toBe("switch");
    expect(battery?.getAttribute("role")).toBe("switch");
    click(grid);
    await dom.wait(50);
    expect((await save()).invert).toEqual({ grid_power: true });
    click(grid);
    await dom.wait(50);
    expect("invert" in (await save())).toBe(false);
  });

  test("no Invert switch without a combined sensor", async () => {
    stored = { grid_import_power: "sensor.import" };
    await showForm();
    expect(dom.document.getElementById("energy-invert-grid")).toBeNull();
    expect(dom.document.getElementById("energy-invert-battery")).toBeNull();
  });

  test("'House consumption includes the wallbox' is on by default; off stores false, on removes the key", async () => {
    stored = { grid_power: "sensor.grid", home_consumption: "sensor.house" };
    await showForm();
    const sw = dom.document.getElementById("energy-home-includes-wallbox");
    expect(sw?.getAttribute("role")).toBe("switch");
    expect(sw?.getAttribute("aria-checked")).toBe("true");
    click(sw);
    await dom.wait(50);
    expect((await save()).home_includes_wallbox).toBe(false);
    click(sw);
    await dom.wait(50);
    expect("home_includes_wallbox" in (await save())).toBe(false);
    await dom.wait(100);
  });

  test("no switch without a house sensor, and taking the sensor away takes the flag", async () => {
    stored = { grid_power: "sensor.grid" };
    await showForm();
    expect(dom.document.getElementById("energy-home-includes-wallbox")).toBeNull();
    expect(withField({ home_consumption: "sensor.h", home_includes_wallbox: false }, "home_consumption", "")).toEqual({});
    await dom.wait(100);
  });

  test("a currency field saves currency; empty removes the key", async () => {
    stored = { solar_power: "sensor.solar", currency: "SEK" };
    await showForm();
    const input = dom.document.getElementById("energy-currency") as HTMLInputElement;
    expect(input.value).toBe("SEK");
    await dom.type(input, "CHF");
    expect((await save()).currency).toBe("CHF");
    await dom.type(input, "");
    expect("currency" in (await save())).toBe(false);
  });

  test("prices can be emptied, which removes the key; 0 stays a price", async () => {
    stored = { solar_power: "sensor.solar", cost_per_kwh_import: 0.3, cost_per_kwh_export: 0.08 };
    await showForm();
    const importField = dom.document.getElementById("energy-price-import") as HTMLInputElement;
    const exportField = dom.document.getElementById("energy-price-export") as HTMLInputElement;
    expect(importField.value).toBe("0.3");
    await dom.type(importField, "");
    await dom.type(exportField, "0");
    const out = await save();
    expect("cost_per_kwh_import" in out).toBe(false);
    expect(out.cost_per_kwh_export).toBe(0);
  });

  test("the unit beside a price is the configured currency, not a fixed euro", async () => {
    stored = { solar_power: "sensor.solar", cost_per_kwh_import: 0.3, currency: "CHF" };
    await showForm();
    const importField = dom.document.getElementById("energy-price-import") as HTMLInputElement;
    expect(importField.parentElement?.textContent).toContain("CHF/kWh");
    expect(importField.parentElement?.textContent).not.toContain("€");
  });

  test("text that is not a price keeps the stored price and says so", async () => {
    stored = { solar_power: "sensor.solar", cost_per_kwh_import: 0.3 };
    await showForm();
    const importField = dom.document.getElementById("energy-price-import") as HTMLInputElement;
    expect(importField.placeholder).toBe(f.costImportPlaceholder);
    expect(f.costImportPlaceholder).not.toMatch(/^[\d.,]+$/);
    await dom.type(importField, "abc");
    expect(dom.document.getElementById("energy-price-import-error")?.textContent).toBe(f.costInvalid);
    expect(importField.getAttribute("aria-invalid")).toBe("true");
    const saveButton = () => [...dom.document.querySelectorAll("button")].find((b) => b.textContent?.includes(f.saveButton)) as HTMLButtonElement;
    expect(saveButton().disabled).toBe(true);
    click(saveButton());
    await dom.wait(200);
    expect(saved).toHaveLength(0);
    await dom.type(importField, "0,25");
    expect(dom.document.getElementById("energy-price-import-error")).toBeNull();
    expect(saveButton().disabled).toBe(false);
    expect((await save()).cost_per_kwh_import).toBe(0.25);
  });

  test("the chart-line editor says it chooses the chart lines", async () => {
    stored = { solar_power: "sensor.solar" };
    await showForm();
    expect(f.chartHeadingDescription).toMatch(/chart lines/);
    expect(dom.document.body.textContent).toContain(f.chartHeadingDescription);
  });
});

test("one percent formatter: the energy line and the cars line write the same style", () => {
  expect(formatPercent(64, "en")).toBe("64%");
  expect(formatPercent(64, "de")).toBe("64\u00a0%");
  expect(formatPercent(58.4, "fr")).toMatch(/^58\s%$/);
  // The energy page's own import is that formatter.
  expect(readFileSync(join(__dirname, "../src/plugins/energy/components/energy-now-line.tsx"), "utf8")).toContain('from "@/lib/format-percent"');
});

test("the power chart flips the sensors Invert flips, as the flow does", () => {
  expect(
    invertedIds({ grid_power: "sensor.g", battery_power: "sensor.b", invert: { grid_power: true, battery_power: false, solar_power: true } }),
  ).toEqual(["sensor.g"]);
  expect(invertedIds({ grid_power: "sensor.g" })).toEqual([]);
});

test("taking a combined sensor away takes its Invert with it", () => {
  // What the form does when a sensor picker is set to "No selection" (it sends "").
  const stored: EnergyConfig = { grid_power: "sensor.grid", battery_power: "sensor.bat", invert: { grid_power: true, battery_power: true } };
  expect(withField(stored, "grid_power", "")).toEqual({ battery_power: "sensor.bat", invert: { battery_power: true } });
  expect(withField(withField(stored, "grid_power", ""), "battery_power", "")).toEqual({});
  // Another sensor in the slot keeps the flag; other fields leave it alone.
  expect(withField(stored, "grid_power", "sensor.other").invert).toEqual({ grid_power: true, battery_power: true });
  expect(withField(stored, "solar_power", "").invert).toEqual({ grid_power: true, battery_power: true });
});
