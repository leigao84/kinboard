import { test, expect } from "@playwright/test";
import { act, createElement, type ComponentProps, type ComponentType } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { catchSettles } from "./helpers/settle";
import { useFamilyStore } from "../src/stores/family-store";
import { CONTROL_FAILED_TOAST_ID } from "../src/components/home-assistant/dangerous-action-gate";
import { HA_TOKEN_REJECTED } from "../src/lib/ha-connection";
import type { Vehicle } from "../src/types/database";

/*
  One card for every car (plugins/vehicles/components/vehicle-card.tsx).

  - A Tesla and a generic car with the same entities are the same card.
  - Unknown is a dash: a battery with no reading is not a red 0 %, a lock
    with no reading is not "Unlocked".
  - Charging says when the car will be full, as a clock time, and to what.
  - The lock, the air conditioning and charging are controls only when the
    household switched control on for the car; with it off, a tile opens its
    sheet read-only, so the sheet is not a way round the setting. Unlock asks
    first; lock, climate and charging do not; a refusal is one toast.
  - Where the car is, as a place name, and only from a tracker or a person.
  - The charging cost only with a price entered; no history, no chart.
  - The card reads the family's one poll.
*/

const FAMILY = "11111111-1111-1111-1111-111111111111";
const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = { locale: "en", messages: en, timeZone: "UTC" };
const intl = intlProps as ComponentProps<typeof NextIntlClientProvider>;
const c = en.vehicles.card;

type Entity = { entity_id: string; state: string; attributes: Record<string, unknown>; last_changed?: string };
const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): Entity => ({
  entity_id,
  state,
  attributes,
  last_changed: "2026-12-07T10:00:00Z",
});

const CONFIG = {
  battery_level: "sensor.my_battery",
  battery_range: "sensor.my_range",
  locked: "lock.my_car",
  climate_state: "climate.my_car",
  charge_switch_entity: "switch.my_charger",
  doors: "binary_sensor.my_doors",
  charging_rate: "sensor.my_power",
};

const vehicle = (vendor: "tesla" | "generic-ev", config: Record<string, unknown>, extra: Partial<Vehicle> = {}): Vehicle =>
  ({ id: "v1", family_id: FAMILY, vendor, nickname: "Model Y", color: null, config, image_url: null, position: 0, ...extra }) as unknown as Vehicle;

test.describe("the vehicle card", () => {
  let dom: DomRender;
  let entities: Entity[];
  let histories: unknown[];
  let hold: Promise<void> | null;
  let requests: string[];
  let calls: Array<Record<string, unknown>>;
  let statesFail: { status: number; body: unknown } | null;
  let refuse: { status: number; body: unknown } | null;
  let toasts: Array<{ message: string; id: unknown }>;
  let currency: string | null;
  let client: QueryClient;
  let Card: ComponentType<{ vehicle: Vehicle }>;
  let Compact: ComponentType<{ vehicle: Vehicle }>;
  const realFetch = globalThis.fetch;
  const realError = toast.error;
  const realNow = Date.now;

  test.beforeEach(async () => {
    entities = [];
    histories = [];
    hold = null;
    requests = [];
    calls = [];
    refuse = null;
    statesFail = null;
    toasts = [];
    currency = null;
    dom = await domRender();
    (toast as { error: unknown }).error = (message: unknown, options?: { id?: unknown }) => {
      toasts.push({ message: String(message), id: options?.id });
      return 0;
    };
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      requests.push(url.pathname);
      if (url.pathname === "/api/settings") {
        return Response.json({ value: { url: "http://ha.local", access_token: "token" } });
      }
      if (url.pathname.endsWith("/settings") && url.pathname.includes("/rest/")) {
        const row = currency && url.searchParams.get("key") === "eq.currency" ? { value: currency } : null;
        const single = (new Headers(init?.headers).get("accept") ?? "").includes("object");
        return Response.json(single ? row : row ? [row] : []);
      }
      if (url.pathname === "/api/homeassistant/family-states") {
        if (hold) await hold;
        if (statesFail) return Response.json(statesFail.body, { status: statesFail.status });
        return Response.json({ entities });
      }
      if (url.pathname === "/api/homeassistant/history") return Response.json({ histories });
      if (url.pathname === "/api/homeassistant/services") {
        calls.push(JSON.parse(String(init?.body)));
        if (refuse) return Response.json(refuse.body, { status: refuse.status });
        return Response.json({ success: true });
      }
      return new Response("null", { status: 404 });
    }) as typeof fetch;
    useFamilyStore.setState({ family: { id: FAMILY } as never });
    // Radix decides at load time whether layout effects run; without a
    // document then, the sheet's and the confirmation's portals never mount.
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks|plugins)[\\/]/.test(key)) delete require.cache[key];
    }
    Card = (require("../src/plugins/vehicles/components/vehicle-card") as typeof import("../src/plugins/vehicles/components/vehicle-card")).VehicleCard;
    Compact = (require("../src/plugins/vehicles/components/vehicle-compact") as typeof import("../src/plugins/vehicles/components/vehicle-compact")).VehicleCompact;
  });

  test.afterEach(async () => {
    await dom.render(null);
    await dom.wait(10);
    dom.close();
    client?.clear();
    globalThis.fetch = realFetch;
    Date.now = realNow;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  async function show(v: Vehicle, Component: ComponentType<{ vehicle: Vehicle }> = Card) {
    // A fresh tree each time: rendering over the last one would update it in
    // place, keeping its queries.
    await dom.render(null);
    client?.clear();
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await dom.render(
      createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl, createElement(Component, { vehicle: v }))),
    );
    await dom.wait(200);
    if (!hold) await until(() => !doc().querySelector('[data-testid="vehicle-loading"]'));
  }

  const until = async (ready: () => boolean, ms = 3_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 50) await dom.wait(50);
  };
  const doc = () => dom.document;
  const text = () => doc().body.textContent ?? "";
  const count = (path: string) => requests.filter((p) => p === path).length;
  const buttons = () => Array.from(doc().querySelectorAll("button"));
  const buttonNamed = (name: string) =>
    buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name) as HTMLButtonElement | undefined;
  const switches = () => Array.from(doc().querySelectorAll('[role="switch"]')) as HTMLButtonElement[];
  const switchNamed = (name: string) => switches().find((s) => s.getAttribute("aria-label") === name);
  const click = async (el: Element | undefined) => {
    expect(el, "the element to click").toBeTruthy();
    await act(async () => {
      el!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await dom.wait(100);
  };
  const tileOpen = (name: string) => doc().querySelector(`[data-tile-open][aria-label="${name}"]`) ?? undefined;
  const sheet = () => doc().querySelector('[role="dialog"]');
  const confirmation = () => doc().querySelector('[role="alertdialog"]');

  const READINGS = () => [
    ent("sensor.my_battery", "80", { unit_of_measurement: "%" }),
    ent("sensor.my_range", "402", { unit_of_measurement: "km" }),
    ent("lock.my_car", "locked"),
    ent("climate.my_car", "off", { hvac_modes: ["off", "heat_cool"] }),
    ent("switch.my_charger", "on"),
    ent("binary_sensor.my_doors", "off", { device_class: "door" }),
  ];

  test("a Tesla and a generic car with the same entities are the same card", async () => {
    entities = READINGS();
    await show(vehicle("tesla", CONFIG, { image_url: "/x.png" }));
    const tesla = doc().querySelector('[data-testid="vehicle-card"]')?.innerHTML;
    await show(vehicle("generic-ev", CONFIG, { image_url: "/x.png" }));
    const generic = doc().querySelector('[data-testid="vehicle-card"]')?.innerHTML;
    expect(tesla).toBeTruthy();
    expect(generic).toBe(tesla);
  });

  test("without a picture, a Tesla gets its stock picture and a generic car a car icon", async () => {
    entities = READINGS();
    await show(vehicle("tesla", CONFIG));
    expect(doc().querySelector("[data-vehicle-picture]")?.getAttribute("data-vehicle-picture")).toBe("image");
    expect(doc().querySelector("img")?.getAttribute("src")).toBe("/images/tesla-model-y.png");
    await show(vehicle("generic-ev", CONFIG));
    expect(doc().querySelector("[data-vehicle-picture]")?.getAttribute("data-vehicle-picture")).toBe("icon");
  });

  test("Home Assistant not answering is said above the dashes, and Try again brings the values", async () => {
    statesFail = { status: 502, body: { error: "unreachable" } };
    await show(vehicle("tesla", CONFIG));
    const alert = () => doc().querySelector('[role="alert"]');
    expect(alert()?.textContent).toContain(en.homeAutomation.unreachableTitle);
    expect(alert()?.textContent).toContain(en.homeAutomation.unreachableValuesBody);
    expect(doc().querySelector('[data-testid="vehicle-battery"]')?.textContent).toBe("—");

    // While it asks again the notice stays: no skeleton in between.
    let release = () => {};
    hold = new Promise<void>((resolve) => (release = resolve));
    await click(buttonNamed(en.homeAutomation.unreachableRetry));
    expect(alert(), "the notice while asking again").not.toBeNull();
    expect(doc().querySelector('[data-testid="vehicle-loading"]')).toBeNull();

    statesFail = null;
    entities = READINGS();
    release();
    await until(() => !alert());
    expect(alert()).toBeNull();
    expect(doc().querySelector('[data-testid="vehicle-battery"]')?.textContent).toBe("80%");
  });

  test("a refused token is said as that, with the way to reconnect", async () => {
    statesFail = { status: 502, body: { error: "refused", code: HA_TOKEN_REJECTED } };
    await show(vehicle("tesla", CONFIG));
    const alert = doc().querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(en.homeAutomation.tokenRejectedTitle);
    expect(alert?.textContent).not.toContain(en.homeAutomation.unreachableTitle);
    expect(alert?.querySelector("a")?.getAttribute("href")).toBe("/settings/homeassistant");
  });

  test("a refused token stays the reason while the page asks again, and for a page opened meanwhile", async () => {
    statesFail = { status: 502, body: { error: "refused", code: HA_TOKEN_REJECTED } };
    await show(vehicle("tesla", CONFIG));
    const reasons = () => Array.from(doc().querySelectorAll('[role="alert"]')).map((el) => el.textContent ?? "");
    const holdStates = () => {
      let release = () => {};
      hold = new Promise<void>((resolve) => (release = resolve));
      return () => release();
    };
    const askAgain = async () => {
      const before = count("/api/homeassistant/family-states");
      await act(async () => {
        void client.invalidateQueries({ queryKey: ["ha-states"] });
      });
      await until(() => count("/api/homeassistant/family-states") > before);
      expect(count("/api/homeassistant/family-states"), "a new request is under way").toBe(before + 1);
    };
    const cards = (...keys: string[]) =>
      dom.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(NextIntlClientProvider, intl, ...keys.map((key) => createElement(Card, { key, vehicle: vehicle("tesla", CONFIG) }))),
        ),
      );

    let release = holdStates();
    await askAgain();
    await cards("one", "two");
    await dom.wait(100);
    expect(client.isFetching({ queryKey: ["ha-states"] }), "still held").toBe(1);
    expect(reasons()).toHaveLength(2);
    for (const reason of reasons()) {
      expect(reason).toContain(en.homeAutomation.tokenRejectedTitle);
      expect(reason).not.toContain(en.homeAutomation.unreachableTitle);
    }

    // The next answer is a different failure: from then on that is the reason, also while asking.
    statesFail = { status: 502, body: { error: "unreachable" } };
    release();
    await until(() => reasons().every((r) => r.includes(en.homeAutomation.unreachableTitle)));
    release = holdStates();
    await askAgain();
    expect(reasons()).toHaveLength(2);
    for (const reason of reasons()) expect(reason).toContain(en.homeAutomation.unreachableTitle);
    release();
    await until(() => client.isFetching({ queryKey: ["ha-states"] }) === 0);
  });

  test("a car whose readings arrive has no notice", async () => {
    entities = READINGS();
    await show(vehicle("tesla", CONFIG));
    expect(doc().querySelector('[role="alert"]')).toBeNull();
  });

  test("an unknown battery is a neutral dash, not a red 0 %", async () => {
    entities = [ent("sensor.my_battery", "unknown"), ent("sensor.my_range", "402", { unit_of_measurement: "km" })];
    await show(vehicle("generic-ev", CONFIG));
    const battery = doc().querySelector('[data-testid="vehicle-battery"]');
    expect(battery?.textContent).toBe("—");
    expect(battery?.className).not.toContain("text-destructive");
    expect(text()).not.toMatch(/(^|\D)0\s?%/);
  });

  test("a lock with no reading is not Unlocked", async () => {
    entities = [ent("sensor.my_battery", "80", { unit_of_measurement: "%" }), ent("lock.my_car", "unavailable")];
    await show(vehicle("tesla", CONFIG));
    expect(text()).not.toContain("Unlocked");
  });

  test("charging says when the car will be full; the charge limit is said once, under the bar", async () => {
    Date.now = () => Date.parse("2026-12-07T21:10:00Z");
    entities = [
      ent("sensor.my_battery", "55", { unit_of_measurement: "%" }),
      ent("sensor.my_charging", "charging"),
      ent("sensor.my_power", "11", { unit_of_measurement: "kW" }),
      ent("sensor.my_full", "2.5", { unit_of_measurement: "h" }),
      ent("number.my_limit", "80", { unit_of_measurement: "%" }),
    ];
    await show(
      vehicle("generic-ev", {
        battery_level: "sensor.my_battery",
        charging_state: "sensor.my_charging",
        charging_rate: "sensor.my_power",
        time_to_full_charge: "sensor.my_full",
        charge_limit: "number.my_limit",
      }),
    );
    // Held together with no-break spaces, so it does not wrap mid-phrase.
    expect(doc().querySelector('[data-testid="vehicle-charging"]')?.textContent?.replace(/\u00a0/g, " ")).toBe("Full at 23:40");
    const card = doc().querySelector('[data-testid="vehicle-card"]')?.textContent?.replace(/\u00a0/g, " ") ?? "";
    expect(card.split(c.chargeLimit.replace("{percent}", "80")).length - 1).toBe(1);
    expect(card).not.toMatch(/to 80/);
  });

  test("a car that says nothing about charging is not Not charging", async () => {
    // The Zoe of the layout spec: battery, range, a lock reading, a position.
    entities = [
      ent("sensor.zoe_battery", "37", { unit_of_measurement: "%" }),
      ent("sensor.zoe_range", "141", { unit_of_measurement: "km" }),
      ent("binary_sensor.zoe_lock", "off", { device_class: "lock" }),
      ent("sensor.zoe_position", "52.52,13.40"),
    ];
    await show(
      vehicle("generic-ev", {
        battery_level: "sensor.zoe_battery",
        battery_range: "sensor.zoe_range",
        locked: "binary_sensor.zoe_lock",
        location: "sensor.zoe_position",
      }),
    );
    expect(doc().querySelector('[data-testid="vehicle-battery"]')?.textContent).toBe("37%");
    expect(text()).not.toContain(c.notCharging);
    expect(text()).not.toContain(c.notPluggedIn);
  });

  test("a charging state Home Assistant cannot read is a dash, not Not charging", async () => {
    for (const state of ["unknown", "unavailable"]) {
      entities = [ent("sensor.my_battery", "60", { unit_of_measurement: "%" }), ent("sensor.my_charging", state)];
      await show(vehicle("generic-ev", { battery_level: "sensor.my_battery", charging_state: "sensor.my_charging" }));
      expect(doc().querySelector('[data-testid="vehicle-charging"]')?.textContent, state).toBe("—");
      expect(text(), state).not.toContain(c.notCharging);
    }
  });

  test("a battery-only car omits the empty status section but keeps its charge", async () => {
    entities = [ent("sensor.my_battery", "60", { unit_of_measurement: "%" })];
    await show(vehicle("generic-ev", { battery_level: "sensor.my_battery" }));
    expect(doc().querySelector('[data-testid="vehicle-battery"]')?.textContent).toBe("60%");
    expect(doc().querySelector('[data-testid="vehicle-tiles"]')).toBeNull();
    expect(text()).not.toContain(c.statusHeading);
  });

  test("a charging power of 0 with nothing else is Not charging", async () => {
    entities = [ent("sensor.my_battery", "60", { unit_of_measurement: "%" }), ent("sensor.my_power", "0", { unit_of_measurement: "kW" })];
    await show(vehicle("generic-ev", { battery_level: "sensor.my_battery", charging_rate: "sensor.my_power" }));
    expect(doc().querySelector('[data-testid="vehicle-charging"]')?.textContent).toBe(c.notCharging);
  });

  test("control off: no Lock, no Unlock, no switch, and the lock's sheet offers no Unlock", async () => {
    entities = READINGS();
    entities[2] = ent("lock.my_car", "locked");
    await show(vehicle("tesla", CONFIG));
    expect(buttonNamed("Lock")).toBeUndefined();
    expect(buttonNamed("Unlock")).toBeUndefined();
    expect(switches()).toEqual([]);
    await click(tileOpen(c.lock));
    expect(sheet(), "the lock's sheet").not.toBeNull();
    expect(sheet()!.textContent).not.toContain("Unlock");
    expect(Array.from(sheet()!.querySelectorAll("button")).some((b) => b.textContent?.trim() === "Unlock")).toBe(false);
    expect(calls).toEqual([]);
  });

  test("control off: the air conditioning's sheet has no climate controls either", async () => {
    entities = READINGS();
    await show(vehicle("tesla", CONFIG));
    await click(tileOpen(c.climate));
    expect(sheet()).not.toBeNull();
    expect(sheet()!.querySelectorAll('[role="switch"], [role="combobox"], [role="slider"], [role="radio"]').length).toBe(0);
    // No mode to pick: the thermostat's own mode words appear on no control.
    const modeWords = new Set([en.homeAutomation.hvacMode.heat_cool, en.homeAutomation.hvacMode.off]);
    const controls = Array.from(sheet()!.querySelectorAll("button, [role='tab'], [role='option']"));
    expect(controls.filter((b) => modeWords.has(b.textContent?.trim() ?? "")).map((b) => b.textContent)).toEqual([]);
  });

  test("control on: Unlock asks first, and confirming sends one lock.unlock", async () => {
    entities = READINGS();
    await show(vehicle("tesla", { ...CONFIG, allow_control: true }));
    await click(buttonNamed("Unlock"));
    expect(confirmation(), "the confirmation").not.toBeNull();
    expect(calls).toEqual([]);
    const confirm = Array.from(confirmation()!.querySelectorAll("button")).find((b) => b.textContent?.trim() !== "Cancel");
    await click(confirm);
    await dom.wait(100);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ domain: "lock", service: "unlock", entity_id: "lock.my_car" });
  });

  test("control on: the lock's sheet offers Unlock, the boot's (a cover, not a control of the car's) opens read-only", async () => {
    entities = [...READINGS(), ent("cover.my_trunk", "closed", { supported_features: 3 })];
    await show(vehicle("tesla", { ...CONFIG, trunk: "cover.my_trunk", allow_control: true }));
    await click(tileOpen(c.lock));
    expect(sheet(), "the lock's sheet").not.toBeNull();
    expect(Array.from(sheet()!.querySelectorAll("button")).some((b) => b.textContent?.trim() === "Unlock")).toBe(true);
    await act(async () => {
      doc().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await until(() => !sheet());
    const bootButtons = async (allow_control: boolean) => {
      await show(vehicle("tesla", { ...CONFIG, trunk: "cover.my_trunk", allow_control }));
      await click(tileOpen(c.trunk));
      expect(sheet(), "the boot's sheet").not.toBeNull();
      return Array.from(sheet()!.querySelectorAll("button")).map((b) => b.textContent?.trim());
    };
    // No Open (the sheet's own Close is its dismiss button), and nothing more than with control off.
    const on = await bootButtons(true);
    expect(on).not.toContain(en.homeAutomation.open);
    expect(on).toEqual(await bootButtons(false));
    expect(calls).toEqual([]);
  });

  test("control on: Lock goes without a question", async () => {
    entities = READINGS();
    entities[2] = ent("lock.my_car", "unlocked");
    await show(vehicle("tesla", { ...CONFIG, allow_control: true }));
    await click(buttonNamed("Lock"));
    expect(confirmation()).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ domain: "lock", service: "lock", entity_id: "lock.my_car" });
  });

  test("control on: Lock, and the car never reports it: Not confirmed on the tile and in its sheet", async () => {
    entities = READINGS();
    entities[2] = ent("lock.my_car", "unlocked");
    const settles = catchSettles();
    try {
      await show(vehicle("tesla", { ...CONFIG, allow_control: true }));
      await click(buttonNamed("Lock"));
      expect(calls).toHaveLength(1);
      const tile = () => tileOpen(c.lock)?.closest("[data-tile]")?.textContent;
      expect(tile()).toContain(en.homeAutomation.lockState.locking);
      expect(tile()).not.toContain(en.homeAutomation.notConfirmed);
      expect(settles.count()).toBe(1);
      await act(async () => settles.runOut());
      expect(tile()).toContain(en.homeAutomation.notConfirmed);
      await click(tileOpen(c.lock));
      expect(sheet()?.textContent).toContain(en.homeAutomation.notConfirmed);
    } finally {
      settles.restore();
    }
  });

  test("control on: the air conditioning's switch sends climate.turn_on", async () => {
    entities = READINGS();
    await show(vehicle("generic-ev", { ...CONFIG, allow_control: true }));
    await click(switchNamed(c.climate));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ domain: "climate", service: "turn_on", entity_id: "climate.my_car" });
  });

  test("control on: the air conditioning running reads on, and its switch sends climate.turn_off", async () => {
    entities = READINGS();
    entities[3] = ent("climate.my_car", "heat_cool", { hvac_modes: ["off", "heat_cool"] });
    await show(vehicle("generic-ev", { ...CONFIG, allow_control: true }));
    expect(switchNamed(c.climate)?.getAttribute("aria-checked")).toBe("true");
    await click(switchNamed(c.climate));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ domain: "climate", service: "turn_off", entity_id: "climate.my_car" });
  });

  test("control on: the charging switch sends switch.turn_off", async () => {
    entities = READINGS();
    await show(vehicle("generic-ev", { ...CONFIG, allow_control: true }));
    await click(switchNamed(c.chargingSwitch));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ domain: "switch", service: "turn_off", entity_id: "switch.my_charger" });
  });

  test("a refused call is exactly one toast, under the one failure id, naming the car", async () => {
    entities = READINGS();
    refuse = { status: 403, body: { error: "VEHICLE_CONTROL_OFF", vehicle: "Model Y" } };
    await show(vehicle("generic-ev", { ...CONFIG, allow_control: true }));
    await click(switchNamed(c.chargingSwitch));
    expect(toasts).toEqual([{ message: en.homeAutomation.controlFailedVehicleOff.replace("{name}", "Model Y"), id: CONTROL_FAILED_TOAST_ID }]);
  });

  test("a lock that is a binary_sensor stays a reading with control on", async () => {
    entities = [ent("sensor.my_battery", "80", { unit_of_measurement: "%" }), ent("binary_sensor.my_lock", "off", { device_class: "lock" })];
    await show(vehicle("tesla", { battery_level: "sensor.my_battery", locked: "binary_sensor.my_lock", allow_control: true }));
    expect(buttonNamed("Lock")).toBeUndefined();
    expect(buttonNamed("Unlock")).toBeUndefined();
    await click(tileOpen(c.lock));
    expect(sheet()).not.toBeNull();
    expect(Array.from(sheet()!.querySelectorAll("button")).some((b) => /^(Lock|Unlock)$/.test(b.textContent?.trim() ?? ""))).toBe(false);
  });

  test("a tracker's zone is shown as Home Assistant names it", async () => {
    entities = [ent("sensor.my_battery", "80", { unit_of_measurement: "%" }), ent("device_tracker.my_car", "Arbeit")];
    await show(vehicle("generic-ev", { battery_level: "sensor.my_battery", location: "device_tracker.my_car" }));
    expect(text()).toContain(c.location);
    expect(text()).toContain("Arbeit");
  });

  test("a sensor in the location slot shows no location row and no digits", async () => {
    entities = [ent("sensor.my_battery", "80", { unit_of_measurement: "%" }), ent("sensor.my_car_location", "52.52,13.40")];
    await show(vehicle("generic-ev", { battery_level: "sensor.my_battery", location: "sensor.my_car_location" }));
    expect(text()).not.toContain(c.location);
    expect(text()).not.toContain("52.52");
    expect(text()).not.toContain("13.40");
  });

  test("no price entered, no cost; a price, the cost in the family's currency, or the car's own", async () => {
    entities = [ent("sensor.my_battery", "80", { unit_of_measurement: "%" }), ent("sensor.my_added", "10", { unit_of_measurement: "kWh" })];
    const config = { battery_level: "sensor.my_battery", charge_energy_added: "sensor.my_added" };
    await show(vehicle("generic-ev", config));
    await until(() => text().includes(c.statSessionEnergy));
    expect(text()).toContain(c.statSessionEnergy);
    expect(text()).not.toContain(c.statSessionCost);
    // The family's currency: EUR until the household picks another.
    await show(vehicle("generic-ev", { ...config, cost_per_kwh: 0.3 }));
    await until(() => text().includes(c.statSessionCost));
    expect(text()).toContain(new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(3));
    await show(vehicle("generic-ev", { ...config, cost_per_kwh: 0.3, currency: "CHF" }));
    await until(() => text().includes(c.statSessionCost));
    expect(text()).toContain(new Intl.NumberFormat("en", { style: "currency", currency: "CHF" }).format(3));
  });

  test("no history, no chart section; with history, the chart is there", async () => {
    entities = READINGS();
    await show(vehicle("generic-ev", CONFIG));
    await until(() => count("/api/homeassistant/history") >= 2 && !!doc().querySelector('[data-testid="vehicle-tiles"]'));
    await dom.wait(200);
    expect(doc().querySelector('[data-testid="vehicle-history"]')).toBeNull();
    histories = [{ entity_id: "sensor.my_battery", history: [{ state: 60, timestamp: "2026-12-07T08:00:00Z" }] }];
    await show(vehicle("generic-ev", CONFIG));
    await until(() => !!doc().querySelector('[data-testid="vehicle-history"]'));
    expect(doc().querySelector('[data-testid="vehicle-history"]')).not.toBeNull();
  });

  test("the card reads the family's one poll", async () => {
    entities = READINGS();
    await show(vehicle("tesla", CONFIG));
    const keys = client.getQueryCache().getAll().map((q) => q.queryKey);
    const stateKeys = keys.filter((k) => typeof k[0] === "string" && /entit|states/.test(k[0] as string));
    expect(stateKeys).toEqual([["ha-states", FAMILY]]);
  });

  test("refresh asks for the states and the history again, not the settings", async () => {
    entities = READINGS();
    histories = [{ entity_id: "sensor.my_battery", history: [{ state: 60, timestamp: "2026-12-07T08:00:00Z" }] }];
    await show(vehicle("tesla", CONFIG));
    const before = {
      states: count("/api/homeassistant/family-states"),
      history: count("/api/homeassistant/history"),
      settings: count("/api/settings"),
    };
    expect(before.states).toBeGreaterThan(0);
    await click(buttonNamed(c.refresh));
    await dom.wait(200);
    expect(count("/api/homeassistant/family-states")).toBeGreaterThan(before.states);
    expect(count("/api/homeassistant/history")).toBeGreaterThan(before.history);
    expect(count("/api/settings")).toBe(before.settings);
  });

  test("shows its outline while the states load", async () => {
    let release!: () => void;
    hold = new Promise<void>((resolve) => (release = resolve));
    await show(vehicle("tesla", CONFIG));
    expect(doc().querySelector('[data-testid="vehicle-loading"]')).not.toBeNull();
    entities = [ent("sensor.my_battery", "80", { unit_of_measurement: "%" })];
    release();
    await dom.wait(200);
    expect(doc().querySelector('[data-testid="vehicle-loading"]')).toBeNull();
    expect(doc().querySelector('[data-testid="vehicle-battery"]')?.textContent).toBe("80%");
  });

  test("the compact car: an unknown battery is a neutral dash", async () => {
    entities = [ent("sensor.my_battery", "unavailable")];
    await show(vehicle("generic-ev", CONFIG), Compact);
    const battery = doc().querySelector('[data-testid="vehicle-compact-battery"]');
    expect(battery?.textContent).toBe("—");
    expect(battery?.className).not.toContain("text-destructive");
  });
});
