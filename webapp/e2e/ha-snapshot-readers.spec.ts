import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callHaService, getHaStates } from "../src/lib/home/ha-client";
import { batteryPercent, fetchHome, fetchVehicles } from "../src/lib/attention/external-signals";
import { getSnapshot } from "../src/lib/ha/snapshot";
import { HomeUpstreamError } from "../src/lib/home/errors";
import type { HomeAssistantSettings } from "../src/types/home-assistant";

/**
 * Every server reader of Home Assistant's states shares the family's one
 * short-lived snapshot (lib/ha/snapshot.ts) instead of asking for the whole
 * list itself: the assistant's home and vehicle reads (`getHaStates`), the
 * attention run (`fetchHome`) and the screens' states route.
 *
 * The readers are called with an injected `fetch` that counts what Home
 * Assistant was asked; the routes, which take no injection, are checked by
 * their source.
 */

const SRC = join(__dirname, "..", "src");
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8");

const SETTINGS = { url: "http://ha.local:8123", access_token: "ha-secret-token" } as HomeAssistantSettings;

const STATES = [
  { entity_id: "light.kitchen", state: "on", attributes: { brightness: 200 } },
  { entity_id: "binary_sensor.front_door", state: "off", attributes: { device_class: "door" } },
  { entity_id: "input_boolean.guests", state: "on", attributes: {} },
  { entity_id: "sensor.outside", state: "4.5", attributes: { device_class: "temperature" } },
  { entity_id: "cover.garage", state: "closed", attributes: {} },
];

/** No rows to read: the used set is empty, whatever the database holds. */
const USED = { query: async () => ({ catalogue: [], vehicles: [], mediaPlayers: [] }), settings: null };

let familySeq = 0;
/** A fresh family per test, so no test is answered from another's snapshot. */
function family(): string {
  familySeq += 1;
  return `00000000-0000-0000-0005-${String(familySeq).padStart(12, "0")}`;
}

function rig(respond: () => Response | Promise<Response> = () => Response.json(STATES)) {
  let calls = 0;
  return {
    calls: () => calls,
    io: {
      loadSettings: async () => SETTINGS,
      fetch: (async () => {
        calls += 1;
        return respond();
      }) as typeof fetch,
    },
  };
}

/** A string literal that ends in /api/states: a request of the file's own. */
const OWN_STATES_REQUEST = /\/api\/states[`'"]/;

/** The body of a function, from its declaration to the next top-level declaration. */
function slice(source: string, from: string): string {
  const start = source.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  const next = source.slice(start + from.length).search(/\n(export )?(async )?function /);
  return next === -1 ? source.slice(start) : source.slice(start, start + from.length + next);
}

test.describe("the server readers share one snapshot", () => {
  test("two getHaStates for different entities and fetchHome, within 5 s, ask Home Assistant once", async () => {
    const fam = family();
    const r = rig();
    const lights = await getHaStates(fam, ["cover.garage", "light.kitchen"], r.io);
    const sensors = await getHaStates(fam, ["sensor.outside", "sensor.missing"], r.io);
    const home = await fetchHome(fam, { ...r.io, used: USED });
    expect(r.calls()).toBe(1);

    // Each still answers exactly what it asked for, in the order asked.
    expect([...lights.keys()]).toEqual(["cover.garage", "light.kitchen"]);
    expect(lights.get("light.kitchen")).toEqual(STATES[0]);
    expect([...sensors.keys()]).toEqual(["sensor.outside"]);
    // fetchHome keeps its narrowing to the on/off entities.
    expect(home).toEqual({
      states: { "binary_sensor.front_door": "off", "input_boolean.guests": "on" },
      deviceClasses: { "binary_sensor.front_door": "door" },
      lastChanged: {},
      batteries: {},
      unavailable: {},
    });
  });

  test("fetchHome carries last_changed, numeric batteries and the used entities that are unavailable", async () => {
    const fam = family();
    const long = "2026-12-06T08:00:00+00:00";
    const r = rig(() =>
      Response.json([
        { entity_id: "binary_sensor.front_door", state: "on", attributes: { device_class: "door" }, last_changed: long, last_updated: "x" },
        { entity_id: "sensor.door_battery", state: "12", attributes: { device_class: "battery", unit_of_measurement: "%" }, last_changed: long },
        { entity_id: "sensor.phone_battery", state: "unknown", attributes: { device_class: "battery", unit_of_measurement: "%" } },
        { entity_id: "sensor.kitchen_temp", state: "30", attributes: { device_class: "temperature" } },
        { entity_id: "light.hall", state: "unavailable", attributes: {}, last_changed: long },
        { entity_id: "light.unused", state: "unavailable", attributes: {}, last_changed: long },
        { entity_id: "binary_sensor.smoke_hall", state: "unavailable", attributes: { device_class: "smoke" }, last_changed: long },
        { entity_id: "light.nodate", state: "unavailable", attributes: {} },
      ]),
    );
    const used = {
      query: async () => ({
        catalogue: [
          { family_id: fam, kind: "ha_entity", entity_id: "light.hall" },
          { family_id: fam, kind: "ha_entity", entity_id: "light.nodate" },
          { family_id: fam, kind: "ha_entity", entity_id: "sensor.door_battery" },
          { family_id: fam, kind: "ha_entity", entity_id: "sensor.phone_battery" },
        ],
        vehicles: [],
        mediaPlayers: [],
      }),
      settings: null,
    };
    const home = await fetchHome(fam, { ...r.io, used });
    expect(home?.lastChanged).toEqual({ "binary_sensor.front_door": long, "binary_sensor.smoke_hall": long });
    expect(home?.batteries).toEqual({ "sensor.door_battery": 12 });
    // Used entities only; the safety sensor counts, an entity with no time does not.
    expect(home?.unavailable).toEqual({ "light.hall": long, "binary_sensor.smoke_hall": long });
  });

  test("low battery reads only the batteries the family uses: a phone's from the companion app is not asked about", async () => {
    const fam = family();
    const r = rig(() =>
      Response.json([
        { entity_id: "sensor.door_battery", state: "12", attributes: { device_class: "battery", unit_of_measurement: "%" } },
        { entity_id: "sensor.annas_iphone_battery_level", state: "8", attributes: { device_class: "battery", unit_of_measurement: "%" } },
      ]),
    );
    const used = {
      query: async () => ({ catalogue: [{ family_id: fam, kind: "ha_entity", entity_id: "sensor.door_battery" }], vehicles: [], mediaPlayers: [] }),
      settings: null,
    };
    const home = await fetchHome(fam, { ...r.io, used });
    expect(home?.batteries).toEqual({ "sensor.door_battery": 12 });
  });

  test("a battery sensor counts only in percent: volts, no unit and a wrong class are ignored", async () => {
    const s = (state: string, attributes: Record<string, unknown>, id = "sensor.x_battery") => ({ entity_id: id, state, attributes });
    expect(batteryPercent(s("12", { device_class: "battery", unit_of_measurement: "%" }))).toBe(12);
    expect(batteryPercent(s("3.0", { device_class: "battery", unit_of_measurement: "V" })), "volts").toBeNull();
    expect(batteryPercent(s("3", { device_class: "battery" })), "no unit").toBeNull();
    expect(batteryPercent(s("12", { device_class: "temperature", unit_of_measurement: "%" })), "not a battery").toBeNull();
    expect(batteryPercent(s("12", { device_class: "battery", unit_of_measurement: "%" }, "binary_sensor.x"))).toBeNull();
    expect(batteryPercent(s("unknown", { device_class: "battery", unit_of_measurement: "%" }))).toBeNull();
    expect(batteryPercent(s(" ", { device_class: "battery", unit_of_measurement: "%" }))).toBeNull();

    const fam = family();
    const r = rig(() =>
      Response.json([
        { entity_id: "sensor.door_battery", state: "12", attributes: { device_class: "battery", unit_of_measurement: "%" } },
        { entity_id: "sensor.cell_battery", state: "3.1", attributes: { device_class: "battery", unit_of_measurement: "V" } },
        { entity_id: "sensor.bare_battery", state: "2", attributes: { device_class: "battery" } },
      ]),
    );
    const used = {
      query: async () => ({
        catalogue: ["sensor.door_battery", "sensor.cell_battery", "sensor.bare_battery"].map((entity_id) => ({ family_id: fam, kind: "ha_entity", entity_id })),
        vehicles: [],
        mediaPlayers: [],
      }),
      settings: null,
    };
    expect((await fetchHome(fam, { ...r.io, used }))?.batteries).toEqual({ "sensor.door_battery": 12 });
  });

  test("a dead smoke detector counts as unavailable even with the safety banner switched off", async () => {
    const fam = family();
    const long = "2026-12-06T08:00:00+00:00";
    const r = rig(() =>
      Response.json([
        { entity_id: "binary_sensor.smoke_hall", state: "unavailable", attributes: { device_class: "smoke" }, last_changed: long },
        { entity_id: "binary_sensor.window", state: "unavailable", attributes: { device_class: "window" }, last_changed: long },
      ]),
    );
    const used = {
      query: async () => ({ catalogue: [], vehicles: [], mediaPlayers: [], safetyAlerts: false }),
      settings: null,
    };
    const home = await fetchHome(fam, { ...r.io, used });
    expect(home?.unavailable).toEqual({ "binary_sensor.smoke_hall": long });
  });

  test("fetchHome still answers, without the unavailable list, when the used set cannot be read", async () => {
    const used = { query: async () => { throw new Error("db down"); }, settings: null };
    const home = await fetchHome(family(), { ...rig().io, used });
    expect(home?.unavailable).toEqual({});
    // Nor a battery list: which batteries count is the used set's to say.
    expect(home?.batteries).toEqual({});
    expect(home?.states["binary_sensor.front_door"]).toBe("off");
  });

  test("filtering never changes the shared snapshot", async () => {
    const fam = family();
    const r = rig();
    await getHaStates(fam, ["light.kitchen"], r.io);
    await fetchHome(fam, { ...r.io, used: USED });
    const snapshot = await getSnapshot(fam, r.io);
    expect(r.calls()).toBe(1);
    expect(snapshot.states.map((s) => s.entity_id)).toEqual(STATES.map((s) => s.entity_id));
  });

  for (const status of [401, 403]) {
    test(`a refused token (${status}) is getHaStates' "returned 401" error, and fetchHome's undefined`, async () => {
      const fam = family();
      const r = rig(() => new Response("no", { status }));
      const err = await getHaStates(fam, ["light.kitchen"], r.io).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HomeUpstreamError);
      expect((err as Error).message).toBe("Home Assistant returned 401");
      expect(await fetchHome(fam, r.io)).toBeUndefined();
      expect(r.calls()).toBe(1);
    });
  }

  test("fetchHome is undefined, never a throw, when Home Assistant is down, odd or not connected", async () => {
    for (const respond of [
      () => new Response("down", { status: 500 }),
      () => { throw new TypeError("fetch failed"); },
      () => Response.json({ message: "not a list" }),
    ]) {
      expect(await fetchHome(family(), rig(respond).io)).toBeUndefined();
    }
    const notConnected = { ...rig().io, loadSettings: async () => null };
    expect(await fetchHome(family(), notConnected)).toBeUndefined();
    const unreadable = { ...rig().io, loadSettings: async () => { throw new Error("db down"); } };
    expect(await fetchHome(family(), unreadable)).toBeUndefined();
  });
});

test.describe("the plug-in reminder's cars", () => {
  const CAR_STATES = [
    { entity_id: "sensor.model_y_battery", state: "30", attributes: { unit_of_measurement: "%" } },
    { entity_id: "sensor.model_y_charging", state: "disconnected", attributes: {} },
    { entity_id: "device_tracker.model_y", state: "Arbeit", attributes: { latitude: 52.52, longitude: 13.4 } },
    { entity_id: "sensor.zoe_battery", state: "12", attributes: { unit_of_measurement: "%" } },
    { entity_id: "binary_sensor.zoe_charging", state: "off", attributes: {} },
  ];
  const ROWS = [
    {
      // A Tesla as every existing config has it: no plugged_in entity.
      id: "car-1", nickname: "Model Y", vendor: "tesla",
      config: { battery_level: "sensor.model_y_battery", charging_state: "sensor.model_y_charging", location: "device_tracker.model_y" },
    },
    {
      // A generic car with only a binary charging sensor: nothing says whether the cable is in.
      id: "car-2", nickname: "Zoe", vendor: "generic-ev",
      config: { battery_level: "sensor.zoe_battery", charging_state: "binary_sensor.zoe_charging" },
    },
    // Not set up: no battery entity.
    { id: "car-3", nickname: "Empty", vendor: "generic-ev", config: {} },
  ];

  test("a Tesla without a plug entity reads unplugged from \"disconnected\"; a binary charging sensor says nothing", async () => {
    const r = rig(() => Response.json(CAR_STATES));
    const cars = await fetchVehicles(family(), { ...r.io, loadVehicleRows: async () => ROWS });
    expect(cars).toEqual([
      { id: "car-1", nickname: "Model Y", batteryPct: 30, pluggedIn: false, charging: false },
      { id: "car-2", nickname: "Zoe", batteryPct: 12, pluggedIn: null, charging: false },
    ]);
    expect(r.calls()).toBe(1);
  });

  test("undefined when Home Assistant is absent or refuses the token; no request without cars", async () => {
    const refused = rig(() => new Response("no", { status: 401 }));
    expect(await fetchVehicles(family(), { ...refused.io, loadVehicleRows: async () => ROWS })).toBeUndefined();
    const notConnected = { ...rig().io, loadSettings: async () => null, loadVehicleRows: async () => ROWS };
    expect(await fetchVehicles(family(), notConnected)).toBeUndefined();
    const broken = { ...rig().io, loadVehicleRows: async () => { throw new Error("db down"); } };
    expect(await fetchVehicles(family(), broken)).toBeUndefined();
    const none = rig();
    expect(await fetchVehicles(family(), { ...none.io, loadVehicleRows: async () => [] })).toEqual([]);
    expect(none.calls()).toBe(0);
  });

  test("never reads a car's location", () => {
    const fn = slice(read("lib", "attention", "external-signals.ts"), "export async function fetchVehicles(");
    expect(fn).not.toMatch(/location/);
    expect(fn).toContain("pluggedInOf(");
  });
});

test.describe("no reader asks for /api/states on its own", () => {
  test("getHaStates reads the snapshot", () => {
    const fn = slice(read("lib", "home", "ha-client.ts"), "export async function getHaStates(");
    expect(fn).toContain("getSnapshot(familyId, io)");
    expect(fn).not.toContain("haStatesUrl");
    expect(fn).not.toContain("haGet(");
  });

  test("fetchHome reads the snapshot", () => {
    const src = read("lib", "attention", "external-signals.ts");
    expect(src).not.toMatch(OWN_STATES_REQUEST);
    expect(slice(src, "export async function fetchHome(")).toContain("getSnapshot(familyId, io)");
  });

  test("the screens' states route reads the snapshot, and says so when the token is refused", () => {
    const route = read("app", "api", "homeassistant", "states", "route.ts");
    expect(route).not.toMatch(OWN_STATES_REQUEST);
    expect(route).toContain("getSnapshot(familyId)");
    const refused = route.slice(route.indexOf("if (snapshot.tokenRejected)"));
    expect(refused.slice(0, 300)).toContain("code: HA_TOKEN_REJECTED");
    expect(refused.slice(0, 300)).toContain("status: 502");
  });
});

test.describe("a change empties the family's snapshot", () => {
  test("a service call that went through", () => {
    const route = read("app", "api", "homeassistant", "services", "route.ts");
    const ok = route.slice(route.indexOf("if (!response.ok)"));
    expect(ok).toContain("invalidateSnapshot(family_id)");
    // After the failure branch has returned, not before it.
    expect(ok.indexOf("invalidateSnapshot(family_id)")).toBeGreaterThan(ok.indexOf("return NextResponse.json"));
  });

  test("a service call from the assistant or an approved request: the next read asks again", async () => {
    // getHaStates → callHaService → getHaStates, all within 5 s: without the
    // drop, the second read would answer the state from before the action.
    const fam = family();
    const asked: string[] = [];
    let lightState = "off";
    const io = {
      loadSettings: async () => SETTINGS,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input instanceof Request ? input.url : input));
        asked.push(`${init?.method ?? "GET"} ${url.pathname}`);
        if (url.pathname.startsWith("/api/services/")) {
          lightState = "on";
          return Response.json([]);
        }
        return Response.json([{ entity_id: "light.kitchen", state: lightState, attributes: {} }]);
      }) as typeof fetch,
    };
    expect((await getHaStates(fam, ["light.kitchen"], io)).get("light.kitchen")?.state).toBe("off");
    expect(await callHaService(fam, "light", "turn_on", "light.kitchen", {}, io)).toEqual({ ok: true, status: 200 });
    expect((await getHaStates(fam, ["light.kitchen"], io)).get("light.kitchen")?.state).toBe("on");
    expect(asked.filter((a) => a === "GET /api/states")).toHaveLength(2);
  });

  test("a service call Home Assistant refused leaves the snapshot alone", async () => {
    const fam = family();
    let statesAsked = 0;
    const io = {
      loadSettings: async () => SETTINGS,
      fetch: (async (input: RequestInfo | URL) => {
        const url = new URL(String(input instanceof Request ? input.url : input));
        if (url.pathname.startsWith("/api/services/")) return new Response("bad", { status: 400 });
        statesAsked += 1;
        return Response.json(STATES);
      }) as typeof fetch,
    };
    await getHaStates(fam, ["light.kitchen"], io);
    expect((await callHaService(fam, "light", "turn_on", "light.kitchen", {}, io)).ok).toBe(false);
    await getHaStates(fam, ["light.kitchen"], io);
    expect(statesAsked).toBe(1);
  });

  test("the screens' service route also drops it when Home Assistant took too long to confirm", () => {
    const route = read("app", "api", "homeassistant", "services", "route.ts");
    const timedOut = route.slice(route.indexOf('err.name === "TimeoutError"'));
    const reply = timedOut.indexOf("timedOut: true");
    expect(reply).toBeGreaterThan(-1);
    expect(timedOut.slice(0, reply)).toContain("invalidateSnapshot(sentFor)");
    // Set only once the call is on its way, to the session's own family.
    const sent = route.indexOf("sentFor = family_id;");
    expect(sent).toBeGreaterThan(route.indexOf("familyMatchesSession(auth.session, family_id)"));
    expect(route.indexOf("const response = await fetch(", sent)).toBeGreaterThan(sent);
  });

  test("the Home Assistant settings saved or removed", () => {
    const route = read("app", "api", "settings", "route.ts");
    for (const method of ["async function storeSetting(", "async function removeSetting("]) {
      expect(slice(route, method), method).toMatch(/if \(key === SETTINGS_KEYS\.homeAssistant\) invalidateSnapshot\(family_id\);/);
    }
  });
});

test.describe("an injected fetch", () => {
  test("is never answered from a snapshot another fetch took", async () => {
    // A spec's stub must see its own request, even for a family and
    // connection another stub has just read; the server injects none.
    const fam = family();
    const a = rig();
    const b = rig(() => new Response("no", { status: 401 }));
    expect((await getHaStates(fam, ["light.kitchen"], a.io)).size).toBe(1);
    await expect(getHaStates(fam, ["light.kitchen"], b.io)).rejects.toBeInstanceOf(HomeUpstreamError);
    expect([a.calls(), b.calls()]).toEqual([1, 1]);
  });
});
