import { test, expect } from "@playwright/test";
import { act, createElement, Suspense, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { toast } from "sonner";
import en from "../messages/en.json";
import { domRender, type DomRender } from "./helpers/dom-render";
import { useFamilyStore } from "../src/stores/family-store";
import { devicePrefixOf } from "../src/plugins/vehicles/components/vehicle-config-form";
import type { Vehicle } from "../src/types/database";
import type { VehicleConfig } from "../src/plugins/vehicles/config";

/*
  One settings form for every car (plugins/vehicles/components/vehicle-config-form.tsx).

  - A car set up with the old Tesla form keeps every entity it picked, its
    tyre unit, its price and its currency; a generic car's legacy `range`
    shows as its range. Nothing is re-entered.
  - "Allow control from Tiedenwerk" saves `allow_control: true`, and says
    that unlocking still asks first, that it is for every screen and the
    assistant, and that changing it needs the settings PIN.
  - The pickers suggest what fits first: switches for the charging switch,
    plug sensors for "plugged in", this car's own entities (named after what
    is already picked) above the house's; nothing is floated for saying
    "tesla" on a generic car.
  - The settings PIN: a save or a delete the server refuses for want of it
    asks for the PIN in place and goes through after; Cancel keeps what was
    typed and says it was not saved; a nickname alone never asks.
*/

const FAMILY = "11111111-1111-1111-1111-111111111111";
const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = { locale: "en", messages: en, timeZone: "UTC" };
const intl = intlProps as ComponentProps<typeof NextIntlClientProvider>;
const f = en.settings.vehicles.form;
const sv = en.settings.vehicles;

type Entity = { entity_id: string; name: string; domain: string; state: string; attributes: Record<string, unknown> };
const ent = (entity_id: string, name: string, attributes: Record<string, unknown> = {}, state = "on"): Entity => ({
  entity_id,
  name,
  domain: entity_id.split(".")[0],
  state,
  attributes,
});

/** A car set up with the old Tesla form, every slot it had. */
const TESLA_CONFIG: VehicleConfig = {
  battery_level: "sensor.model_y_battery_level",
  battery_range: "sensor.model_y_range",
  charging_rate: "sensor.model_y_charge_rate",
  charging_state: "sensor.model_y_charging",
  charge_limit: "number.model_y_charge_limit",
  time_to_full_charge: "sensor.model_y_time_to_full",
  charger_power: "sensor.model_y_charger_power",
  charge_energy_added: "sensor.model_y_energy_added",
  inside_temperature: "sensor.model_y_inside_temp",
  outside_temperature: "sensor.model_y_outside_temp",
  climate_state: "climate.model_y_climate",
  locked: "lock.model_y_lock",
  windows: "binary_sensor.model_y_windows",
  doors: "binary_sensor.model_y_doors",
  trunk: "cover.model_y_trunk",
  frunk: "cover.model_y_frunk",
  tire_pressure_fl: "sensor.model_y_tpms_fl",
  tire_pressure_fr: "sensor.model_y_tpms_fr",
  tire_pressure_rl: "sensor.model_y_tpms_rl",
  tire_pressure_rr: "sensor.model_y_tpms_rr",
  odometer: "sensor.model_y_odometer",
  location: "device_tracker.model_y_location",
  state: "binary_sensor.model_y_status",
  tire_pressure_unit: "psi",
  cost_per_kwh: 0.31,
  currency: "CHF",
  show_on_screensaver: true,
};

/** An entity for every id the config names, called "<id> name" so the trigger text says which. */
const entitiesFor = (config: VehicleConfig): Entity[] =>
  Object.values(config)
    .filter((v): v is string => typeof v === "string" && v.includes("."))
    .map((id) => ent(id, `${id} name`));

const vehicle = (vendor: "tesla" | "generic-ev", config: Record<string, unknown>, extra: Partial<Vehicle> = {}): Vehicle =>
  ({ id: "v1", family_id: FAMILY, vendor, nickname: "Blitz", color: null, config, image_url: null, position: 0, ...extra }) as unknown as Vehicle;

test.describe("devicePrefixOf", () => {
  test("names the car after its first picked entity, or the vendor's guess, or nothing", () => {
    expect(devicePrefixOf({ locked: "lock.model_y_lock" })).toBe("model_y");
    expect(devicePrefixOf({ battery_level: "sensor.zoe_battery" }, "tesla")).toBe("zoe_battery");
    expect(devicePrefixOf({ battery_level: "sensor.ioniq" })).toBe("ioniq");
    expect(devicePrefixOf({}, "tesla")).toBe("tesla");
    expect(devicePrefixOf({})).toBeNull();
    expect(devicePrefixOf({ battery_range: undefined, range: "sensor.id3_range" } as VehicleConfig)).toBe("id3_range");
  });
});

test.describe("the vehicle settings", () => {
  let dom: DomRender;
  let mounted = false;
  let client: QueryClient | undefined;
  let haEntities: Entity[];
  let stored: Vehicle;
  let requests: Array<{ method: string; path: string; body: Record<string, unknown> | null }>;
  /** The server's settings unlock for this device: off until a right PIN. */
  let unlocked: boolean;
  let toasts: { success: string[]; error: string[] };
  let replaced: string[];
  /** While set, the PIN check's answer waits for it (a slow network). */
  let holdPin: Promise<void> | null;
  const realFetch = globalThis.fetch;
  const realSuccess = toast.success;
  const realError = toast.error;
  const router = {
    back() {},
    forward() {},
    refresh() {},
    push() {},
    replace(href: string) {
      replaced.push(href);
    },
    prefetch() {},
    hmrRefresh() {},
  };

  test.beforeEach(() => {
    haEntities = [];
    stored = vehicle("tesla", { locked: "lock.model_y_lock" });
    requests = [];
    unlocked = false;
    toasts = { success: [], error: [] };
    replaced = [];
    holdPin = null;
    useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as never });
    (toast as { success: unknown }).success = (m: unknown) => (toasts.success.push(String(m)), 0);
    (toast as { error: unknown }).error = (m: unknown) => (toasts.error.push(String(m)), 0);
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
      requests.push({ method, path: url.pathname, body });
      if (url.pathname === "/api/settings") return json({ value: { url: "http://ha.local", access_token: "token" } });
      if (url.pathname.includes("/rest/")) return json([]);
      if (url.pathname === "/api/homeassistant/states") return json({ entities: haEntities });
      if (url.pathname === "/api/homeassistant/family-states") return json({ entities: [] });
      if (url.pathname === "/api/pin" && method === "POST") {
        if (holdPin) await holdPin;
        return json({ valid: (unlocked = body?.pin === "1234") });
      }
      if (url.pathname === "/api/pin") return json({ set: true });
      if (url.pathname === "/api/vehicles" && method === "GET") return json({ vehicles: [stored] });
      if (url.pathname === `/api/vehicles/${stored.id}`) {
        if (method === "GET") return json({ vehicle: stored });
        // As the route decides it: allow_control or a guarded entity changing
        // needs the PIN, a nickname does not; deleting a car that guards does.
        const before = stored.config as VehicleConfig;
        const after = (body?.config ?? before) as VehicleConfig;
        const guarded = method === "DELETE" || (before.allow_control === true) !== (after.allow_control === true);
        if (guarded && !unlocked) return json({ error: "pin_required" }, 403);
        if (method === "DELETE") return json({ success: true });
        stored = { ...stored, ...(body as Partial<Vehicle>) };
        return json({ vehicle: stored });
      }
      return json({ error: "not stubbed" }, 404);
    }) as typeof fetch;
  });

  test.afterEach(async () => {
    if (mounted) {
      await dom.render(null);
      await dom.wait(10);
      dom.close();
      client?.clear();
      client = undefined;
      mounted = false;
    }
    globalThis.fetch = realFetch;
    (toast as { success: unknown }).success = realSuccess;
    (toast as { error: unknown }).error = realError;
    useFamilyStore.setState({ family: null });
  });

  async function mount(node: () => ReactNode, ready: () => boolean) {
    dom = await domRender();
    mounted = true;
    const proto = dom.window.Element.prototype as unknown as Record<string, unknown>;
    proto.scrollIntoView = () => {};
    proto.hasPointerCapture = () => false;
    proto.releasePointerCapture = () => {};
    // Loaded only now, with a document present (see ha-device-menu.spec.ts).
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|app|plugins|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    // The form reads the household currency for a car without an override.
    // Keep that read local to this fixture, including during unmount.
    client.setQueryData(["settings", FAMILY, "currency"], "EUR");
    client.setQueryDefaults(["settings", FAMILY, "currency"], { staleTime: Infinity });
    await dom.render(
      createElement(
        AppRouterContext.Provider,
        { value: router as never },
        createElement(
          PathnameContext.Provider,
          { value: "/settings/vehicles/v1" },
          createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl, node())),
        ),
      ),
    );
    await until(ready);
  }

  async function mountForm(v: Vehicle, onChange: (c: VehicleConfig) => void = () => {}) {
    await mount(
      () => {
        // Required after mount() has put a document up (Radix reads it at load).
        const { VehicleConfigForm } = require("../src/plugins/vehicles/components/vehicle-config-form") as {
          VehicleConfigForm: ComponentType<{ vehicle: Vehicle; onConfigChange: (c: VehicleConfig) => void }>;
        };
        return createElement(VehicleConfigForm, { vehicle: v, onConfigChange: onChange });
      },
      () => !!dom.document.querySelector("#vehicle-field-battery_level"),
    );
    await dom.wait(100);
  }

  async function mountPage(path: "edit" | "list" = "edit") {
    const params = Promise.resolve({ id: stored.id });
    await mount(
      () => {
        const Page = path === "edit"
          ? (require("../src/app/settings/vehicles/[id]/page") as { default: ComponentType<{ params: Promise<{ id: string }> }> }).default
          : (require("../src/app/settings/vehicles/page") as { default: ComponentType<{ params: Promise<{ id: string }> }> }).default;
        return createElement(Suspense, { fallback: null }, createElement(Page, { params }));
      },
      () => (dom.document.body.textContent ?? "").includes("Blitz"),
    );
    await dom.wait(100);
  }

  const until = async (ready: () => boolean, ms = 3_000) => {
    for (let waited = 0; !ready() && waited < ms; waited += 25) await dom.wait(25);
  };
  const click = async (el: Element | null | undefined) => {
    expect(el, "the element to click").toBeTruthy();
    await act(async () => void (el as HTMLElement).click());
    await dom.wait(50);
  };
  const key = (el: Element, k: string) =>
    act(async () => {
      el.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: k, bubbles: true }));
    });
  const trigger = (field: string) => dom.document.querySelector<HTMLElement>(`#vehicle-field-${field}`);
  const switchNamed = (name: string) =>
    dom.document.querySelector<HTMLElement>(`button[role="switch"][aria-label="${name}"]`);
  const buttonWithText = (text: string, scope: ParentNode = dom.document) =>
    Array.from(scope.querySelectorAll("button")).find((b) => b.textContent?.trim() === text) ?? null;
  const pinDialog = () =>
    Array.from(dom.document.querySelectorAll<HTMLElement>('[role="dialog"]')).find((d) =>
      d.textContent?.includes(en.components.pin.retryDescription),
    ) ?? null;
  const methodCount = (method: string) => requests.filter((r) => r.method === method && r.path.startsWith("/api/vehicles/")).length;

  /** The options a picker offers, in order, as entity ids. */
  async function optionsOf(field: string): Promise<string[]> {
    await key(trigger(field)!, "Enter");
    await until(() => dom.document.querySelectorAll('[role="option"]').length > 1);
    const ids = Array.from(dom.document.querySelectorAll<HTMLElement>('[role="option"]'))
      .map((o) => o.getAttribute("data-entity-id"))
      .filter((v): v is string => !!v);
    await key(dom.document.activeElement ?? dom.document.body, "Escape");
    await until(() => dom.document.querySelectorAll('[role="option"]').length === 0);
    return ids;
  }

  async function enterPin(pin: string) {
    await until(() => pinDialog() !== null);
    const digits = Array.from(pinDialog()!.querySelectorAll<HTMLInputElement>("input"));
    expect(digits).toHaveLength(4);
    for (let i = 0; i < 4; i++) await dom.type(digits[i], pin[i]);
    await dom.wait(150);
  }

  test("a car set up with the old Tesla form shows every entity it picked, its tyre unit, price and currency", async () => {
    haEntities = entitiesFor(TESLA_CONFIG);
    await mountForm(vehicle("tesla", TESLA_CONFIG as Record<string, unknown>));
    for (const [field, id] of Object.entries(TESLA_CONFIG)) {
      if (typeof id !== "string" || !id.includes(".")) continue;
      expect(trigger(field)?.textContent, field).toBe(`${id} name`);
    }
    expect(trigger("tire_pressure_unit")?.textContent).toBe("psi");
    expect(dom.document.querySelector<HTMLInputElement>("#vehicle-cost-per-kwh")?.value).toBe("0.31");
    expect(dom.document.querySelector<HTMLInputElement>("#vehicle-currency")?.value).toBe("CHF");
    expect(dom.document.body.textContent).toContain("CHF/kWh");
    expect(switchNamed(f.screensaverLabel)?.getAttribute("aria-checked")).toBe("true");
  });

  test("a generic car's legacy range shows as its range", async () => {
    haEntities = [ent("sensor.id3_range", "ID.3 range"), ent("sensor.id3_battery", "ID.3 battery")];
    await mountForm(vehicle("generic-ev", { battery_level: "sensor.id3_battery", range: "sensor.id3_range" }));
    expect(trigger("battery_range")?.textContent).toBe("ID.3 range");
  });

  test("Allow control saves allow_control: true, and says unlocking still asks first", async () => {
    const changes: VehicleConfig[] = [];
    await mountForm(vehicle("generic-ev", { battery_level: "sensor.id3_battery" }), (c) => changes.push(c));
    const control = switchNamed(f.allowControlLabel);
    expect(control?.getAttribute("aria-checked")).toBe("false");
    await click(control);
    expect(changes.at(-1)).toMatchObject({ allow_control: true, battery_level: "sensor.id3_battery" });
    const description = f.allowControlDescription;
    expect(description).toMatch(/unlock/i);
    expect(description).toMatch(/asks first/i);
    expect(description).toMatch(/every screen/i);
    expect(description).toMatch(/assistant/i);
    expect(description).toMatch(/settings PIN/);
    expect(dom.document.body.textContent).toContain(description);
    expect(f.allowControlLabel).toBe("Allow control from Tiedenwerk");
  });

  test("the charging switch suggests switches first, plugged-in the plug sensors", async () => {
    haEntities = [
      ent("sensor.aa_power", "Aa power", { device_class: "power" }),
      ent("binary_sensor.aa_motion", "Aa motion", { device_class: "motion" }),
      ent("switch.zz_charger", "Zz charger"),
      ent("binary_sensor.zz_plug", "Zz plug", { device_class: "plug" }),
      ent("binary_sensor.zy_charging", "Zy charging", { device_class: "battery_charging" }),
    ];
    await mountForm(vehicle("generic-ev", {}));
    expect((await optionsOf("charge_switch_entity"))[0]).toBe("switch.zz_charger");
    const plugged = await optionsOf("plugged_in");
    expect(plugged.slice(0, 2).sort()).toEqual(["binary_sensor.zy_charging", "binary_sensor.zz_plug"]);
  });

  test("this car's entities come above the house's; nothing is floated for saying tesla on a generic car", async () => {
    haEntities = [
      ent("sensor.tesla_wall_connector", "A wall connector", { device_class: "battery" }),
      ent("sensor.model_y_battery", "Model Y battery", { device_class: "battery" }),
      ent("sensor.car_battery", "Car battery", { device_class: "battery" }),
      ent("lock.model_y_lock", "Model Y lock"),
    ];
    await mountForm(vehicle("tesla", { locked: "lock.model_y_lock" }));
    const ordered = await optionsOf("battery_level");
    expect(ordered.indexOf("sensor.model_y_battery")).toBeLessThan(ordered.indexOf("sensor.tesla_wall_connector"));
    expect(ordered[0]).toBe("sensor.model_y_battery");
  });

  test("a generic car with nothing picked floats nothing for containing tesla", async () => {
    haEntities = [
      ent("sensor.tesla_wall_connector", "Wall connector", { device_class: "battery" }),
      ent("sensor.car_battery", "Car battery", { device_class: "battery" }),
    ];
    await mountForm(vehicle("generic-ev", {}));
    expect(await optionsOf("battery_level")).toEqual(["sensor.car_battery", "sensor.tesla_wall_connector"]);
  });

  test("a save the server refuses for the PIN asks for it, and goes through after", async () => {
    await mountPage();
    await click(switchNamed(f.allowControlLabel));
    await click(buttonWithText(sv.save));
    await enterPin("1234");
    await until(() => methodCount("PATCH") === 2 && !!buttonWithText(en.common.saved));
    expect(methodCount("PATCH"), "the same save, once more").toBe(2);
    const [first, second] = requests.filter((r) => r.method === "PATCH");
    expect(second.body).toEqual(first.body);
    expect((stored.config as VehicleConfig).allow_control).toBe(true);
    expect(toasts.success).toEqual([]);
    expect(toasts.error).toEqual([]);
    expect(pinDialog()).toBeNull();
  });

  test("a wrong PIN says so and saves nothing", async () => {
    await mountPage();
    await click(switchNamed(f.allowControlLabel));
    await click(buttonWithText(sv.save));
    await enterPin("9999");
    await until(() => (pinDialog()?.textContent ?? "").includes(en.components.pin.incorrect));
    expect(pinDialog()?.textContent).toContain(en.components.pin.incorrect);
    expect(methodCount("PATCH")).toBe(1);
  });

  test("Cancel keeps what was typed and says it was not saved", async () => {
    await mountPage();
    const nickname = dom.document.querySelector<HTMLInputElement>("#vehicle-nickname")!;
    await dom.type(nickname, "Blitzi");
    await click(switchNamed(f.allowControlLabel));
    await click(buttonWithText(sv.save));
    await until(() => pinDialog() !== null);
    await click(buttonWithText(en.components.pin.cancel, pinDialog()!));
    await until(() => pinDialog() === null);
    expect(pinDialog()).toBeNull();
    expect(toasts.error).toEqual([sv.notSavedNoPin]);
    expect(toasts.success).toEqual([]);
    expect(methodCount("PATCH")).toBe(1);
    expect(dom.document.querySelector<HTMLInputElement>("#vehicle-nickname")?.value).toBe("Blitzi");
    expect(switchNamed(f.allowControlLabel)?.getAttribute("aria-checked")).toBe("true");
  });

  test("a second prompt after a wrong PIN and Cancel starts clean, without the old error", async () => {
    await mountPage();
    await click(switchNamed(f.allowControlLabel));
    await click(buttonWithText(sv.save));
    await enterPin("9999");
    await until(() => (pinDialog()?.textContent ?? "").includes(en.components.pin.incorrect));
    await click(buttonWithText(en.components.pin.cancel, pinDialog()!));
    await until(() => pinDialog() === null);
    await click(buttonWithText(sv.save));
    await until(() => pinDialog() !== null);
    await dom.wait(100);
    expect(pinDialog()?.textContent).not.toContain(en.components.pin.incorrect);
  });

  test("a PIN check that answers after Cancel neither unlocks nor answers the next prompt", async () => {
    const realStorage = (globalThis as { sessionStorage?: Storage }).sessionStorage;
    await mountPage();
    (globalThis as { sessionStorage?: Storage }).sessionStorage = dom.window.sessionStorage;
    try {
      let release!: () => void;
      holdPin = new Promise<void>((resolve) => (release = resolve));
      await click(switchNamed(f.allowControlLabel));
      await click(buttonWithText(sv.save));
      await enterPin("1234");
      await click(buttonWithText(en.components.pin.cancel, pinDialog()!));
      await until(() => toasts.error.length > 0);
      expect(toasts.error).toEqual([sv.notSavedNoPin]);
      // Saved again: a new prompt is up when the first check finally answers.
      await click(buttonWithText(sv.save));
      await until(() => pinDialog() !== null);
      holdPin = null;
      release();
      await dom.wait(200);
      expect(pinDialog(), "the new prompt waits for its own PIN").not.toBeNull();
      expect(methodCount("PATCH"), "nothing saved on the old answer").toBe(2);
      expect(toasts.success).toEqual([]);
      expect(dom.window.sessionStorage.getItem("tiedenwerk_settings_unlock")).toBeNull();
      // The new prompt still takes a PIN of its own.
      const digits = Array.from(pinDialog()!.querySelectorAll<HTMLInputElement>("input"));
      expect(digits.every((d) => !d.disabled), "its digits are not stuck on the old check").toBe(true);
    } finally {
      (globalThis as { sessionStorage?: Storage }).sessionStorage = realStorage;
    }
  });

  test("with no family on the screen, the PIN prompt says it could not check instead of doing nothing", async () => {
    useFamilyStore.setState({ family: null });
    await mount(
      () => {
        const { useSettingsPinRetry } = require("../src/components/settings/settings-pin-retry") as typeof import("../src/components/settings/settings-pin-retry");
        function Harness() {
          const { withSettingsPin, pinPrompt } = useSettingsPinRetry();
          const refused = async () => {
            throw new Error("pin_required");
          };
          return createElement(
            "div",
            null,
            createElement("button", { onClick: () => void withSettingsPin(refused).catch(() => {}) }, "Change"),
            pinPrompt,
          );
        }
        return createElement(Harness);
      },
      () => buttonWithText("Change") !== null,
    );
    await click(buttonWithText("Change"));
    await enterPin("1234");
    await until(() => (pinDialog()?.textContent ?? "").includes(en.components.pin.pinUnavailable));
    expect(pinDialog()?.textContent).toContain(en.components.pin.pinUnavailable);
    expect(requests.some((r) => r.path === "/api/pin" && r.method === "POST")).toBe(false);
  });

  test("a nickname alone never asks for the PIN", async () => {
    await mountPage();
    await dom.type(dom.document.querySelector<HTMLInputElement>("#vehicle-nickname")!, "Blitzi");
    await click(buttonWithText(sv.save));
    await until(() => !!buttonWithText(en.common.saved));
    expect(pinDialog()).toBeNull();
    expect(methodCount("PATCH")).toBe(1);
    expect(stored.nickname).toBe("Blitzi");
    expect(requests.some((r) => r.path === "/api/pin" && r.method === "POST")).toBe(false);
  });

  test("a delete the server refuses for the PIN asks for it, and goes through after", async () => {
    await mountPage();
    await click(buttonWithText(sv.delete));
    const confirm = dom.document.querySelector('[role="alertdialog"]')!;
    await click(Array.from(confirm.querySelectorAll("button")).find((b) => b.textContent?.trim() !== en.common.cancel));
    await enterPin("1234");
    await until(() => replaced.length > 0);
    expect(methodCount("DELETE")).toBe(2);
    expect(replaced).toEqual(["/settings/vehicles"]);
  });

  test("a delete whose PIN is cancelled says the car was not deleted", async () => {
    await mountPage();
    await click(buttonWithText(sv.delete));
    const confirm = dom.document.querySelector('[role="alertdialog"]')!;
    await click(Array.from(confirm.querySelectorAll("button")).find((b) => b.textContent?.trim() !== en.common.cancel));
    await until(() => pinDialog() !== null);
    await click(buttonWithText(en.components.pin.cancel, pinDialog()!));
    await until(() => toasts.error.length > 0);
    expect(toasts.error).toEqual([sv.notDeletedNoPin]);
    expect(methodCount("DELETE")).toBe(1);
    expect(replaced).toEqual([]);
  });

  test("the list's delete asks for the PIN too, and goes through after", async () => {
    await mountPage("list");
    await click(dom.document.querySelector(`button[aria-label="${sv.deleteAria}"]`));
    const confirm = dom.document.querySelector('[role="alertdialog"]')!;
    await click(Array.from(confirm.querySelectorAll("button")).find((b) => b.textContent?.trim() !== en.common.cancel));
    await enterPin("1234");
    await until(() => methodCount("DELETE") === 2);
    expect(methodCount("DELETE")).toBe(2);
    expect(toasts.error).toEqual([]);
  });
});
