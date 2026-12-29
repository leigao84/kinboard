import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { GET as familyStatesGet } from "../src/app/api/homeassistant/family-states/route";
import { invalidateSnapshot } from "../src/lib/ha/snapshot";
import { invalidateUsedEntities, usedEntityIds, type UsedEntityRows } from "../src/lib/ha/used-entities";
import { STUB_DB_ORIGIN, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * `GET /api/homeassistant/family-states`: what every screen polls. It answers
 * the family's own entities only — the ones its catalogue, cars, energy
 * settings and media players name — out of the shared snapshot, and never a
 * position: a person or a device tracker comes back with its state and name
 * and nothing else.
 *
 * `usedEntityIds` is called with an injected query; the route runs in
 * process against the stand-in database of helpers/route-db-stub.ts and a
 * stand-in Home Assistant.
 */

const SRC = join(__dirname, "..", "src");
const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), "utf8");

const NO_ROWS: UsedEntityRows = { catalogue: [], vehicles: [], mediaPlayers: [] };

let familySeq = 0;
/** A fresh family per test, so no test is answered from another's cache. */
function family(): string {
  familySeq += 1;
  return `00000000-0000-0000-0006-${String(familySeq).padStart(12, "0")}`;
}

test.describe("usedEntityIds", () => {
  test("is the union of every source, and nothing the sources do not name", async () => {
    const fam = family();
    const query = async (): Promise<UsedEntityRows> => ({
      catalogue: [
        { family_id: fam, kind: "ha_entity", entity_id: "light.kitchen" },
        { family_id: fam, kind: "builtin", entity_id: null },
        // Re-checked in code: another family's row and a malformed id are dropped.
        { family_id: "someone-else", kind: "ha_entity", entity_id: "lock.their_door" },
        { family_id: fam, kind: "ha_entity", entity_id: "../api/config" },
      ],
      vehicles: [
        { config: { battery_level: "sensor.car_battery", location: "device_tracker.car", cost_per_kwh: 0.3, currency: "EUR" } },
        // The generic driver's legacy range key.
        { config: { range: "sensor.old_car_range" } },
        { config: null },
      ],
      mediaPlayers: [{ config: { entity_id: "media_player.living_room" } }, { config: {} }],
    });
    const settings = {
      url: "http://ha.local",
      access_token: "t",
      // The legacy dashboards: migration 010 made every card a catalogue row,
      // which is where the screens read it, so the cards themselves add nothing.
      dashboards: [{ id: "d", name: "d", type: "custom", cards: [{ id: "c", entity_id: "light.hall", card_type: "light", position: 0, size: "small" }], position: 0, created_at: "" }],
      dashboard_cards: [{ id: "o", entity_id: "switch.old_card", card_type: "switch", position: 0, size: "small" }],
      energy_config: {
        solar_power: "sensor.solar_power",
        battery_soc: "sensor.battery_soc",
        currency: "EUR",
        power_chart_entities: [{ entity_id: "sensor.heat_pump_power", label: "Heat pump", color: "#f00" }],
      },
      tesla_config: { battery_level: "sensor.tesla_battery" },
    };
    const ids = await usedEntityIds(fam, { query, settings });
    expect([...ids].sort()).toEqual([
      "device_tracker.car",
      "light.kitchen",
      "media_player.living_room",
      "sensor.battery_soc",
      "sensor.car_battery",
      "sensor.heat_pump_power",
      "sensor.old_car_range",
      "sensor.solar_power",
      "sensor.tesla_battery",
    ]);
  });

  test("is kept for 5 s per family, and dropped by invalidateUsedEntities", async () => {
    const fam = family();
    let calls = 0;
    let t = 1_000_000;
    const query = async (): Promise<UsedEntityRows> => {
      calls += 1;
      return { ...NO_ROWS, catalogue: [{ family_id: fam, kind: "ha_entity", entity_id: `light.n${calls}` }] };
    };
    const deps = { query, settings: null, now: () => t };
    expect([...(await usedEntityIds(fam, deps))]).toEqual(["light.n1"]);
    t += 4_000;
    expect([...(await usedEntityIds(fam, deps))]).toEqual(["light.n1"]);
    expect(calls).toBe(1);
    t += 1_500;
    expect([...(await usedEntityIds(fam, deps))]).toEqual(["light.n2"]);
    invalidateUsedEntities(fam);
    expect([...(await usedEntityIds(fam, deps))]).toEqual(["light.n3"]);
    expect(calls).toBe(3);
  });

  test("callers arriving together share one query", async () => {
    const fam = family();
    let calls = 0;
    const query = async (): Promise<UsedEntityRows> => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return NO_ROWS;
    };
    await Promise.all([usedEntityIds(fam, { query, settings: null }), usedEntityIds(fam, { query, settings: null })]);
    expect(calls).toBe(1);
  });

  test("safety: every smoke, leak, gas and CO binary sensor in the snapshot, unless switched off", async () => {
    const states = [
      { entity_id: "binary_sensor.smoke_x", state: "off", attributes: { device_class: "smoke" } },
      { entity_id: "binary_sensor.leak", state: "on", attributes: { device_class: "moisture" } },
      { entity_id: "binary_sensor.gas", state: "unavailable", attributes: { device_class: "gas" } },
      { entity_id: "binary_sensor.co", state: "on", attributes: { device_class: "carbon_monoxide" } },
      // Not a safety sensor: a door, a problem, a sensor.* with a gas class, no class at all.
      { entity_id: "binary_sensor.door", state: "on", attributes: { device_class: "door" } },
      { entity_id: "binary_sensor.problem", state: "on", attributes: { device_class: "problem" } },
      { entity_id: "sensor.gas_meter", state: "123", attributes: { device_class: "gas" } },
      { entity_id: "binary_sensor.plain", state: "on", attributes: {} },
    ];
    const SAFETY = ["binary_sensor.co", "binary_sensor.gas", "binary_sensor.leak", "binary_sensor.smoke_x"];
    const withSetting = (value: unknown) => async (): Promise<UsedEntityRows> => ({
      ...NO_ROWS,
      catalogue: [],
      ...(value === undefined ? {} : { safetyAlerts: value }),
    });
    // Missing means on.
    expect([...(await usedEntityIds(family(), { query: withSetting(undefined), settings: null, states }))].sort()).toEqual(SAFETY);
    expect([...(await usedEntityIds(family(), { query: withSetting(true), settings: null, states }))].sort()).toEqual(SAFETY);
    expect([...(await usedEntityIds(family(), { query: withSetting(false), settings: null, states }))]).toEqual([]);
    // Without a snapshot to look in, only the sources.
    expect([...(await usedEntityIds(family(), { query: withSetting(true), settings: null }))]).toEqual([]);
  });

  test("safety: the snapshot is read on every call, the cached set is not changed by it", async () => {
    const fam = family();
    let t = 2_000_000;
    const query = async (): Promise<UsedEntityRows> => ({ ...NO_ROWS, catalogue: [{ family_id: fam, kind: "ha_entity", entity_id: "light.a" }] });
    const deps = { query, settings: null, now: () => t };
    const smoke = { entity_id: "binary_sensor.smoke_new", state: "on", attributes: { device_class: "smoke" } };
    expect([...(await usedEntityIds(fam, { ...deps, states: [] }))]).toEqual(["light.a"]);
    t += 1_000;
    // A detector added in Home Assistant a second later is there at once, inside the cache's 5 s.
    expect([...(await usedEntityIds(fam, { ...deps, states: [smoke] }))].sort()).toEqual(["binary_sensor.smoke_new", "light.a"]);
    expect([...(await usedEntityIds(fam, { ...deps, states: [] }))]).toEqual(["light.a"]);
  });

  test("a failed query is not cached", async () => {
    const fam = family();
    let calls = 0;
    const query = async (): Promise<UsedEntityRows> => {
      calls += 1;
      if (calls === 1) throw new Error("db down");
      return NO_ROWS;
    };
    await expect(usedEntityIds(fam, { query, settings: null })).rejects.toThrow();
    await expect(usedEntityIds(fam, { query, settings: null })).resolves.toEqual(new Set());
    expect(calls).toBe(2);
  });
});

test.describe("the route", () => {
  installRouteDbStub();

  const HA = "http://ha.family-states.invalid";
  const realFetch = globalThis.fetch;
  let upstream: string[] = [];
  let haAnswer: () => Response;
  let catalogueRows: unknown[] = [];

  const STATES = [
    { entity_id: "light.kitchen", state: "on", attributes: { friendly_name: "Kitchen", brightness: 200 }, last_changed: "2026-12-07T08:00:00Z" },
    { entity_id: "light.cellar", state: "off", attributes: { friendly_name: "Cellar" }, last_changed: "2026-12-07T08:00:00Z" },
    { entity_id: "sensor.outside", state: "4.5", attributes: { unit_of_measurement: "°C" }, last_changed: "2026-12-07T08:00:00Z" },
    {
      entity_id: "device_tracker.car",
      state: "home",
      attributes: { friendly_name: "Car", latitude: 53.55, longitude: 9.99, gps_accuracy: 5, source_type: "gps" },
      last_changed: "2026-12-07T07:00:00Z",
    },
    {
      entity_id: "person.anna",
      state: "not_home",
      attributes: { friendly_name: "Anna", latitude: 53.5, longitude: 10.0, entity_picture: "/x.png" },
      last_changed: "2026-12-07T07:30:00Z",
    },
    {
      entity_id: "zone.home",
      state: "2",
      attributes: { friendly_name: "Home", latitude: 53.55, longitude: 9.99, radius: 100, passive: false, icon: "mdi:home" },
      last_changed: "2026-12-07T06:00:00Z",
    },
    {
      entity_id: "sensor.phone_geocoded_location",
      state: "Main St 1, Town",
      attributes: { friendly_name: "Phone location", location: [52.1, 7.3], Locality: "Town", icon: "mdi:map" },
      last_changed: "2026-12-07T06:30:00Z",
    },
  ];

  test.beforeEach(() => {
    upstream = [];
    haAnswer = () => Response.json(STATES);
    catalogueRows = [];
    invalidateSnapshot(STUB_FAMILY);
    invalidateUsedEntities(STUB_FAMILY);
    rows.settings.push({ family_id: STUB_FAMILY, key: "home_assistant", value: { url: HA, access_token: "long-lived-token" } });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const href = String(input instanceof Request ? input.url : input);
      const url = new URL(href);
      if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/catalogue_items")) {
        return Response.json(catalogueRows);
      }
      const db = routeDbAnswer(input, init);
      if (db) return db;
      upstream.push(href);
      return haAnswer();
    }) as typeof fetch;
  });

  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const get = (familyId: string = STUB_FAMILY) =>
    familyStatesGet(
      new NextRequest(`http://localhost/api/homeassistant/family-states?family_id=${familyId}`, { headers: { cookie: stubCookie } }),
    );

  const used = (...ids: string[]) => {
    catalogueRows = ids.map((entity_id) => ({ family_id: STUB_FAMILY, kind: "ha_entity", entity_id }));
  };

  test("answers exactly the family's used entities out of the snapshot", async () => {
    used("light.kitchen", "sensor.outside");
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entities: Array<{ entity_id: string; attributes: Record<string, unknown> }>; fetchedAt: string };
    expect(body.entities.map((e) => e.entity_id).sort()).toEqual(["light.kitchen", "sensor.outside"]);
    expect(body.entities.find((e) => e.entity_id === "light.kitchen")?.attributes).toEqual({ friendly_name: "Kitchen", brightness: 200 });
    expect(Number.isNaN(Date.parse(body.fetchedAt))).toBe(false);
    expect(upstream).toEqual([`${HA}/api/states`]);
  });

  test("a used device tracker or person carries its name and nothing that places it", async () => {
    used("device_tracker.car", "person.anna");
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entities: Array<Record<string, unknown>> };
    const car = body.entities.find((e) => e.entity_id === "device_tracker.car");
    expect(car).toMatchObject({ entity_id: "device_tracker.car", state: "home", last_changed: "2026-12-07T07:00:00Z" });
    expect(car?.attributes).toEqual({ friendly_name: "Car" });
    const anna = body.entities.find((e) => e.entity_id === "person.anna");
    expect(anna?.attributes).toEqual({ friendly_name: "Anna" });
    const text = JSON.stringify(body);
    expect(text).not.toContain("latitude");
    expect(text).not.toContain("longitude");
    expect(text).not.toContain("gps_accuracy");
  });

  test("a used zone keeps only its name", async () => {
    used("zone.home");
    const body = (await (await get()).json()) as { entities: Array<Record<string, unknown>> };
    expect(body.entities.map((e) => e.entity_id)).toEqual(["zone.home"]);
    expect(body.entities[0].attributes).toEqual({ friendly_name: "Home" });
  });

  test("any other entity loses its placing keys and keeps the rest", async () => {
    used("sensor.phone_geocoded_location", "light.kitchen");
    const body = (await (await get()).json()) as { entities: Array<Record<string, unknown>> };
    const phone = body.entities.find((e) => e.entity_id === "sensor.phone_geocoded_location");
    expect(phone?.attributes).toEqual({ friendly_name: "Phone location", Locality: "Town", icon: "mdi:map" });
    expect(phone?.state).toBe("Main St 1, Town");
    // An entity without placing keys is passed on unchanged.
    const light = body.entities.find((e) => e.entity_id === "light.kitchen");
    expect(light?.attributes).toEqual({ friendly_name: "Kitchen", brightness: 200 });
  });

  test("whatever an integration calls a position, none of it reaches the screen", async () => {
    // Shapes real integrations send: the iOS app's Title Case, custom
    // lat/lon, altitudes and headings, a nested position, a "lat,lon" string.
    const odd = [
      { entity_id: "sensor.ios_geocoded", attributes: { friendly_name: "iPhone", Location: [52.1, 7.3], Locality: "Town" } },
      { entity_id: "sensor.titlecase", attributes: { friendly_name: "T", Latitude: 52.1, Longitude: 7.3 } },
      { entity_id: "sensor.short", attributes: { friendly_name: "S", lat: 52.1, lon: 7.3 } },
      { entity_id: "sensor.flight", attributes: { friendly_name: "F", altitude: 52.1, vertical_accuracy: 7.3, speed: 7.3 } },
      { entity_id: "sensor.nested", attributes: { friendly_name: "N", position: { lat: 52.1, lon: 7.3 } } },
      { entity_id: "sensor.route", attributes: { friendly_name: "R", origin: "52.5,13.4" } },
    ].map((e) => ({ ...e, state: "x", last_changed: "2026-12-07T06:30:00Z" }));
    haAnswer = () => Response.json([...STATES, ...odd]);
    used("light.kitchen", ...odd.map((e) => e.entity_id));
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entities: Array<{ entity_id: string; attributes: Record<string, unknown> }> };
    expect(body.entities).toHaveLength(odd.length + 1);
    // Without fetchedAt: at 17.3 seconds past the minute the time holds a "7.3" too.
    const text = JSON.stringify(body.entities);
    for (const n of ["52.1", "52.5", "7.3", "13.4"]) expect(text, n).not.toContain(n);
    expect(body.entities.find((e) => e.entity_id === "sensor.ios_geocoded")?.attributes).toEqual({ friendly_name: "iPhone", Locality: "Town" });
    expect(body.entities.find((e) => e.entity_id === "light.kitchen")?.attributes).toEqual({ friendly_name: "Kitchen", brightness: 200 });
  });

  test("a smoke detector the catalogue does not name is answered, with no placing keys", async () => {
    used("light.kitchen");
    haAnswer = () =>
      Response.json([
        ...STATES,
        {
          entity_id: "binary_sensor.smoke_x",
          state: "on",
          attributes: { friendly_name: "Hall smoke", device_class: "smoke", latitude: 53.5, longitude: 10.0 },
          last_changed: "2026-12-07T09:00:00Z",
        },
        { entity_id: "binary_sensor.door", state: "on", attributes: { friendly_name: "Door", device_class: "door" }, last_changed: "2026-12-07T09:00:00Z" },
      ]);
    const body = (await (await get()).json()) as { entities: Array<{ entity_id: string; attributes: Record<string, unknown> }> };
    expect(body.entities.map((e) => e.entity_id).sort()).toEqual(["binary_sensor.smoke_x", "light.kitchen"]);
    expect(body.entities.find((e) => e.entity_id === "binary_sensor.smoke_x")?.attributes).toEqual({ friendly_name: "Hall smoke", device_class: "smoke" });
  });

  test("with safety alerts switched off, the detector is not answered", async () => {
    used("light.kitchen");
    rows.settings.push({ family_id: STUB_FAMILY, key: "ha_safety_alerts", value: false });
    haAnswer = () =>
      Response.json([
        ...STATES,
        { entity_id: "binary_sensor.smoke_x", state: "on", attributes: { friendly_name: "Hall smoke", device_class: "smoke" }, last_changed: "2026-12-07T09:00:00Z" },
      ]);
    const body = (await (await get()).json()) as { entities: Array<{ entity_id: string }> };
    expect(body.entities.map((e) => e.entity_id)).toEqual(["light.kitchen"]);
  });

  test("a burglar alarm the catalogue does not name is answered, unless its own switch is off", async () => {
    used("light.kitchen");
    haAnswer = () =>
      Response.json([
        ...STATES,
        { entity_id: "alarm_control_panel.house", state: "armed_away", attributes: { friendly_name: "House alarm" }, last_changed: "2026-12-07T09:00:00Z" },
        { entity_id: "binary_sensor.smoke_x", state: "off", attributes: { friendly_name: "Hall smoke", device_class: "smoke" }, last_changed: "2026-12-07T09:00:00Z" },
      ]);
    const ids = async () => ((await (await get()).json()) as { entities: Array<{ entity_id: string }> }).entities.map((e) => e.entity_id).sort();
    expect(await ids()).toEqual(["alarm_control_panel.house", "binary_sensor.smoke_x", "light.kitchen"]);
    rows.settings.push({ family_id: STUB_FAMILY, key: "ha_burglar_alerts", value: false });
    invalidateUsedEntities(STUB_FAMILY);
    expect(await ids()).toEqual(["binary_sensor.smoke_x", "light.kitchen"]);
  });

  test("an unusable saved address is the not-configured 401, not a 500", async () => {
    used("light.kitchen");
    rows.settings = [{ family_id: STUB_FAMILY, key: "home_assistant", value: { url: "ftp://ha.family-states.invalid", access_token: "long-lived-token" } }];
    const res = await get();
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toMatch(/not configured/);
    expect(upstream).toEqual([]);
  });

  test("a refused token is 502 ha_token_rejected", async () => {
    used("light.kitchen");
    haAnswer = () => new Response("unauthorized", { status: 401 });
    const res = await get();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "ha_token_rejected" });
  });

  test("another family's id is 401 and nothing is asked", async () => {
    used("light.kitchen");
    const res = await get("c1a0de00-5e55-4000-8000-0000000fb002");
    expect(res.status).toBe(401);
    expect(upstream).toEqual([]);
  });

  test("without a session it is 401 and nothing is asked", async () => {
    const res = await familyStatesGet(new NextRequest(`http://localhost/api/homeassistant/family-states?family_id=${STUB_FAMILY}`));
    expect(res.status).toBe(401);
    expect(upstream).toEqual([]);
  });

  test("settings that cannot be read are a 500, never the not-configured 401 that reads as all clear", async () => {
    used("light.kitchen");
    const stubbed = globalThis.fetch;
    let refused = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/settings")) {
        refused++;
        return Response.json({ code: "57P01", message: "terminating connection due to administrator command" }, { status: 503 });
      }
      return stubbed(input, init);
    }) as typeof fetch;
    const res = await get();
    expect(refused, "the settings read was refused").toBeGreaterThan(0);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).not.toMatch(/not configured/);
    expect(upstream).toEqual([]);
  });

  test("the secrets that cannot be read are a 500 as well", async () => {
    used("light.kitchen");
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/integration_secrets")) {
        return Response.json({ code: "57P01", message: "down" }, { status: 503 });
      }
      return stubbed(input, init);
    }) as typeof fetch;
    const res = await get();
    expect(res.status).toBe(500);
  });

  test("Home Assistant not configured is the states route's 401", async () => {
    rows.settings = [];
    const res = await get();
    expect(res.status).toBe(401);
    expect(upstream).toEqual([]);
  });
});

test.describe("the used set is dropped when a source is written", () => {
  // Every route that adds, changes or removes an entity id in a source: a
  // catalogue row (added or removed; a PATCH cannot change its entity), a
  // car, a media player, or the Home Assistant setting (energy, the legacy
  // Tesla config and dashboards live there). Not import-rooms (it sets
  // room_id only) and not /api/import (it restores into a new family, for
  // which nothing is cached).
  const WRITERS: string[][] = [
    ["app", "api", "catalogue", "route.ts"],
    ["app", "api", "catalogue", "[id]", "route.ts"],
    ["app", "api", "vehicles", "route.ts"],
    ["app", "api", "vehicles", "[id]", "route.ts"],
    ["app", "api", "media-players", "route.ts"],
    ["app", "api", "media-players", "[id]", "route.ts"],
    ["app", "api", "settings", "route.ts"],
  ];
  for (const parts of WRITERS) {
    test(parts.slice(2).join("/"), () => {
      expect(read(...parts)).toMatch(/invalidateUsedEntities\(/);
    });
  }

  test("settings: both the save and the removal of the Home Assistant setting and the safety switch", () => {
    const route = read("app", "api", "settings", "route.ts");
    expect(route.match(/usesEntities\(key\)\) invalidateUsedEntities\(family_id\)/g)?.length).toBe(2);
    expect(route).toMatch(/USED_ENTITY_KEYS[^\n]*= new Set<string>\(\[SETTINGS_KEYS\.homeAssistant, SETTINGS_KEYS\.haSafetyAlerts, SETTINGS_KEYS\.haBurglarAlerts\]\)/);
  });

  test("the route passes the settings it loaded to both readers", () => {
    const route = read("app", "api", "homeassistant", "family-states", "route.ts");
    // The read that tells "could not read" from "not set" (a 500, not the 401 that clears the banner).
    expect(route.match(/getMergedSettingOrThrow\b/g)?.length).toBe(2); // the import and the one call
    expect(route).not.toMatch(/getMergedSetting\b/);
    expect(route).toMatch(/getSnapshot\(familyId, \{\s*settings:/);
    // The snapshot and the used set are read side by side; the snapshot's safety sensors are added after.
    expect(route).toMatch(/Promise\.all\(\[\s*getSnapshot\(familyId, \{\s*settings:[^\]]*usedEntityBase\(familyId, \{\s*settings: haSettings \}\)/);
    expect(route).toMatch(/withSafety\(base, snapshot\.states\)/);
  });
});
