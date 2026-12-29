import { test, expect } from "@playwright/test";
import { HaLive, linkIo } from "../src/lib/ha/live/live";
import { LINK_TIMES, type HaLinkIo, type LinkTimes } from "../src/lib/ha/live/link";
import { openHaSocket, SOCKET_TIMES } from "../src/lib/ha/live/socket";
import type { HaLiveDelta, HaLiveStatus } from "../src/lib/ha/live/messages";
import { getSnapshot } from "../src/lib/ha/snapshot";
import { RealtimeHub } from "../src/lib/realtime/hub";
import { HaStandIn, until } from "./helpers/ha-stand-in";

/**
 * The server listens to Home Assistant instead of asking it every few seconds
 * (#907): one connection per family while a screen is connected, the states
 * in memory, and only what changed of what the screens show on their stream.
 * The other end is a stand-in Home Assistant on real sockets.
 */

const FAMILY = "f0000000-0000-4000-8000-000000000001";
const OTHER = "f0000000-0000-4000-8000-000000000002";
const QUICK: LinkTimes = { ...LINK_TIMES, retryMin: 20, retryMax: 200, settled: 0, fast: 60, slow: 300, soon: 1_000 };

let ha: HaStandIn;
let live: HaLive;
let notify: (payload: string) => void;
let hub: RealtimeHub;
let connection: { url: string; token: string } | null;
let used: Record<string, string[]>;
let heard: Array<{ family: string; status?: HaLiveStatus; delta?: HaLiveDelta; at: number }>;
let lost: number;
const holder = globalThis as { __tiedenwerkHaLive?: HaLive };

const deltas = (family = FAMILY) => heard.filter((h) => h.family === family && h.delta).map((h) => h.delta!);
const statuses = (family = FAMILY) => heard.filter((h) => h.family === family && h.status).map((h) => h.status!);
const up = (family = FAMILY) => live.status(family).up;

function start(over: Partial<HaLinkIo> = {}, times: Partial<LinkTimes> = {}, linger = 150) {
  live = holder.__tiedenwerkHaLive = new HaLive(
    {
      ...linkIo(() => hub),
      connection: async () => connection && { base: new URL(connection.url), token: connection.token },
      used: async (family) => ({ ids: new Set(used[family] ?? []), safety: true, burglar: true }),
      reached: () => {},
      lost: () => void lost++,
      ...over,
    },
    () => hub,
    linger,
    { ...QUICK, ...times },
  );
}

test.beforeEach(async () => {
  ha = await HaStandIn.start();
  ha.put("light.kitchen", "off", { friendly_name: "Küche", brightness: 10 });
  ha.put("binary_sensor.smoke", "off", { friendly_name: "Rauch Flur", device_class: "smoke" });
  ha.put("sensor.power", "100", { unit_of_measurement: "W" });
  connection = { url: ha.url, token: "good" };
  used = { [FAMILY]: ["light.kitchen", "sensor.power"], [OTHER]: ["light.kitchen"] };
  heard = [];
  lost = 0;
  hub = new RealtimeHub(async (handlers) => {
    notify = handlers.onNotify;
    return { ping: async () => {}, end: async () => {} };
  });
  for (const family of [FAMILY, OTHER]) {
    hub.subscribe(family, (m) => {
      if (m.kind === "ha") heard.push({ family, delta: m.delta, at: Date.now() });
      if (m.kind === "ha_live") heard.push({ family, status: m.status, at: Date.now() });
    });
  }
  start();
});

test.afterEach(async () => {
  live.closeAll();
  delete holder.__tiedenwerkHaLive;
  await ha.stop();
});

const read = (family = FAMILY) => getSnapshot(family, { settings: async () => connection });

test("a lamp switched elsewhere reaches the screens at once, and nothing is asked", async () => {
  live.addScreen(FAMILY);
  await until(up);
  const before = Date.now();
  ha.change("light.kitchen", "on", { friendly_name: "Küche", brightness: 200 });
  await until(() => deltas().length === 1);
  expect(heard.at(-1)!.at - before).toBeLessThan(500);
  expect(deltas()[0]).toMatchObject({
    seq: 1,
    removed: [],
    entities: [{ entity_id: "light.kitchen", state: "on", name: "Küche", attributes: { brightness: 200 } }],
  });
  const snapshot = await read();
  expect(snapshot.states.find((s) => s.entity_id === "light.kitchen")).toMatchObject({ state: "on", attributes: { brightness: 200 } });
  expect(ha.reads).toBe(0);
});

test("of a house with 2,000 entities a screen is sent the ones it shows, and only when they change", async () => {
  for (let i = 0; i < 2_000; i++) ha.put(`sensor.other_${i}`, "1", { friendly_name: `Other ${i}`, unit_of_measurement: "W" });
  const mine = Array.from({ length: 20 }, (_, i) => `light.mine_${i}`);
  for (const id of mine) ha.put(id, "off");
  used[FAMILY] = mine;
  live.addScreen(FAMILY);
  await until(up);
  for (let i = 0; i < 2_000; i++) ha.change(`sensor.other_${i}`, "2");
  ha.change("light.mine_3", "on");
  await until(() => deltas().length === 1);
  expect(deltas()[0].entities.map((e) => e.entity_id)).toEqual(["light.mine_3"]);
  expect((await read()).states).toHaveLength(2_023);
  expect(JSON.stringify(deltas()).length).toBeLessThan(400);
  expect(ha.reads).toBe(0);
});

test("a detector going off does not wait for anything, however busy the house is", async () => {
  start({}, { fast: 60_000, slow: 60_000 });
  live.addScreen(FAMILY);
  await until(up);
  // The first one opens the wait: the next ordinary message is a minute away.
  ha.change("light.kitchen", "on");
  await until(() => deltas().length === 1);
  ha.change("sensor.power", "140");
  ha.change("light.kitchen", "off");
  const before = Date.now();
  ha.change("binary_sensor.smoke", "on");
  await until(() => deltas().length === 2, 1_000);
  expect(heard.at(-1)!.at - before).toBeLessThan(300);
  expect(deltas()[1].entities.find((e) => e.entity_id === "binary_sensor.smoke")).toMatchObject({ state: "on" });
});

test("readings that never stand still are gathered", async () => {
  live.addScreen(FAMILY);
  await until(up);
  ha.change("sensor.power", "101");
  await until(() => deltas().length === 1);
  for (let i = 0; i < 20; i++) {
    ha.change("sensor.power", String(200 + i));
    await new Promise((r) => setTimeout(r, 5));
  }
  await until(() => deltas().length === 2);
  expect(deltas()[1].entities).toHaveLength(1);
  expect(deltas()[1].entities[0].state).toBe("219");
});

test("what a reading showed in between is taken back, though the screens' stream never had it", async () => {
  start({}, { fast: 400 });
  used[FAMILY].push("light.new");
  const lamp = (brightness: number) => ha.change("light.kitchen", "on", { friendly_name: "Küche", brightness });
  const seen = async (id: string) => (await read()).states.find((s) => s.entity_id === id);
  live.addScreen(FAMILY);
  await until(up);
  lamp(20);
  await until(() => deltas().length === 1);

  // All of it within the wait for the next message: there, read, and back.
  const smoke = ha.states.get("binary_sensor.smoke");
  lamp(90);
  ha.change("light.new", "on");
  ha.remove("binary_sensor.smoke");
  await expect.poll(async () => [(await seen("light.kitchen"))?.attributes.brightness, !!(await seen("light.new")), !!(await seen("binary_sensor.smoke"))], { intervals: [5] }).toEqual([90, true, false]);
  expect(deltas()).toHaveLength(1);
  lamp(20);
  ha.remove("light.new");
  ha.change("binary_sensor.smoke", "off", smoke?.a);

  await until(() => deltas().length === 2);
  expect(deltas()[1].entities.find((e) => e.entity_id === "light.kitchen")?.attributes.brightness).toBe(20);
  expect(deltas()[1].entities.map((e) => e.entity_id).sort()).toEqual(["binary_sensor.smoke", "light.kitchen"]);
  expect(deltas()[1].removed).toEqual(["light.new"]);
});

test("a device that goes while a reading is out goes from the screens that did not read", async () => {
  start({}, { fast: 400 });
  live.addScreen(FAMILY);
  await until(up);
  ha.change("light.kitchen", "on");
  await until(() => deltas().length === 1);
  ha.remove("light.kitchen");
  await expect.poll(async () => (await read()).states.some((s) => s.entity_id === "light.kitchen"), { intervals: [5] }).toBe(false);
  expect(deltas()).toHaveLength(1);
  await until(() => deltas().length === 2);
  expect(deltas()[1].removed).toEqual(["light.kitchen"]);
});

test("what places somebody stays on the server", async () => {
  ha.put("person.anna", "home", { friendly_name: "Anna", latitude: 52.1, longitude: 9.7 });
  used[FAMILY] = ["person.anna"];
  live.addScreen(FAMILY);
  await until(up);
  ha.change("person.anna", "home", { friendly_name: "Anna", latitude: 52.2, longitude: 9.8 });
  ha.change("person.anna", "not_home");
  await until(() => deltas().length === 1);
  expect(deltas()[0].entities[0]).toMatchObject({ state: "not_home", attributes: { friendly_name: "Anna" } });
  expect(JSON.stringify(deltas())).not.toMatch(/latitude|52\./);
});

test("an entity that is gone in Home Assistant goes from the screens", async () => {
  live.addScreen(FAMILY);
  await until(up);
  ha.remove("light.kitchen");
  await until(() => deltas().length === 1);
  expect(deltas()[0]).toMatchObject({ entities: [], removed: ["light.kitchen"] });
});

test("nothing is open without a screen; a reload keeps the connection, and the last screen ends it", async () => {
  expect(ha.connections).toBe(0);
  const first = live.addScreen(FAMILY);
  await until(up);
  first();
  first(); // Counted once.
  const second = live.addScreen(FAMILY);
  await new Promise((r) => setTimeout(r, 250));
  expect(up()).toBe(true);
  expect(ha.connections).toBe(1);
  second();
  await until(() => ha.listening === 0);
  expect(ha.closeCodes).toEqual([1000]);
  expect(live.size()).toBe(0);
});

test("while it is down the server asks as before, and it comes back by itself", async () => {
  live.addScreen(FAMILY);
  await until(up);
  const link = (live.status(FAMILY) as { link: string }).link;
  const { port } = ha;
  await ha.stop();
  await until(() => !up());
  expect(statuses().at(-1)).toEqual({ up: false });
  expect(lost).toBeGreaterThan(0);
  await expect(read()).rejects.toThrow("could not be reached");

  // A Home Assistant that answers but does not let a socket through.
  ha = await HaStandIn.start(port);
  ha.put("light.kitchen", "on");
  ha.token = "other";
  expect((await read()).tokenRejected).toBe(true);
  ha.token = "good";
  await until(up);
  const now = live.status(FAMILY) as { link: string; seq: number };
  expect(now.link).not.toBe(link);
  expect(now.seq).toBe(0);
  expect((await read()).states).toHaveLength(1);
});

test("a reading that works again after an outage ends the wait; one that merely works does not", async () => {
  start({}, { retryMin: 60_000, retryMax: 60_000 });
  const { port } = ha;
  await ha.stop();
  live.addScreen(FAMILY);
  await until(() => lost === 1);
  await expect(read()).rejects.toThrow();
  ha = await HaStandIn.start(port);
  await read();
  await until(up);

  // A proxy that lets readings through and no socket.
  start({ open: (_b, _t, on) => { tries++; setTimeout(() => on.onEnd("lost"), 0); return { states: new Map(), close: () => {} }; } }, { retryMin: 60_000 });
  let tries = 0;
  live.addScreen(FAMILY);
  await until(() => tries === 1);
  await read();
  await new Promise((r) => setTimeout(r, 100));
  expect(tries).toBe(1);
});

test("the waits between tries grow, up to their limit", async () => {
  const tries: number[] = [];
  start(
    { open: (_b, _t, on) => { tries.push(Date.now()); setTimeout(() => on.onEnd("lost"), 0); return { states: new Map(), close: () => {} }; } },
    { retryMin: 40, retryMax: 160 },
  );
  live.addScreen(FAMILY);
  await until(() => tries.length === 6);
  const waits = tries.slice(1).map((t, i) => t - tries[i]);
  // 40, 80, 160, 160, 160, each up to a fifth shorter.
  [32, 64, 128, 128, 128].forEach((least, i) => expect(waits[i]).toBeGreaterThanOrEqual(least));
  expect(waits[4]).toBeLessThan(400);
});

test("a refused token is tried once; the new one works at once", async () => {
  connection = { url: ha.url, token: "revoked" };
  live.addScreen(FAMILY);
  await until(() => ha.refusals === 1);
  await new Promise((r) => setTimeout(r, 300));
  expect(ha.signIns).toBe(1);
  expect((await read()).tokenRejected).toBe(true);

  connection = { url: ha.url, token: "good" };
  notify(JSON.stringify({ table: "settings", op: "UPDATE", family_id: FAMILY, new: { key: "home_assistant" }, old: null }));
  await until(up);
  expect(ha.signIns).toBe(2);
});

test("a token that is let in again without being changed is noticed by the next reading", async () => {
  ha.token = "not yet";
  live.addScreen(FAMILY);
  await until(() => ha.refusals === 1);
  ha.token = "good";
  expect((await read()).tokenRejected).toBe(false);
  await until(up);
});

test("another address, and none at all, take effect at once", async () => {
  live.addScreen(FAMILY);
  await until(up);
  const second = await HaStandIn.start();
  try {
    second.put("light.kitchen", "on");
    connection = { url: second.url, token: "good" };
    // Before anybody has said so: never the old house for the new address.
    expect((await read()).states).toHaveLength(1);
    expect(second.reads).toBe(1);
    notify(JSON.stringify({ table: "settings", op: "UPDATE", family_id: FAMILY, new: { key: "home_assistant" }, old: null }));
    await until(() => second.listening === 1);
    expect(ha.listening).toBe(0);
    connection = null;
    notify(JSON.stringify({ table: "settings", op: "DELETE", family_id: FAMILY, new: null, old: null }));
    await until(() => second.listening === 0);
    expect(up()).toBe(false);
  } finally {
    await second.stop();
  }
});

test("a device added to the house list is on the screens' stream from then on", async () => {
  live.addScreen(FAMILY);
  await until(up);
  ha.change("switch.fan", "on");
  await new Promise((r) => setTimeout(r, 120));
  expect(deltas()).toEqual([]);
  used[FAMILY] = [...used[FAMILY], "switch.fan"];
  notify(JSON.stringify({ table: "catalogue_items", op: "INSERT", family_id: FAMILY, new: { id: "x" }, old: null }));
  ha.change("switch.fan", "off");
  await until(() => deltas().flatMap((d) => d.entities).some((e) => e.entity_id === "switch.fan" && e.state === "off"));
});

test("two families have a connection each and hear nothing of the other", async () => {
  const second = await HaStandIn.start();
  try {
    second.put("light.kitchen", "off");
    start({ connection: async (family) => ({ base: new URL(family === FAMILY ? ha.url : second.url), token: "good" }) });
    live.addScreen(FAMILY);
    live.addScreen(OTHER);
    await until(() => up(FAMILY) && up(OTHER));
    second.change("light.kitchen", "on");
    await until(() => deltas(OTHER).length === 1);
    await new Promise((r) => setTimeout(r, 120));
    expect(deltas(FAMILY)).toEqual([]);
    second.drop();
    await until(() => statuses(OTHER).some((s) => !s.up));
    expect(up(FAMILY)).toBe(true);
  } finally {
    await second.stop();
  }
});

test("a Home Assistant that goes silent without a goodbye is given up", async () => {
  start({ open: (b, t, on) => openHaSocket(b, t, on, { ...SOCKET_TIMES, ping: 60, dead: 200 }) });
  live.addScreen(FAMILY);
  await until(up);
  // Nothing happens in the house, but it answers when asked: that is no silence.
  await new Promise((r) => setTimeout(r, 400));
  expect(ha.connections).toBe(1);
  ha.silent = true;
  await until(() => !up(), 1_000);
});

test("a Home Assistant too old to be listened to is read at intervals, and not asked again and again", async () => {
  ha.old = true;
  live.addScreen(FAMILY);
  await until(() => ha.closeCodes.length === 1);
  await new Promise((r) => setTimeout(r, 200));
  expect(ha.connections).toBe(1);
  expect((await read()).states).toHaveLength(3);
  expect(ha.reads).toBe(1);
});

test("a reading while the first connection is being made waits for it instead of asking as well", async () => {
  live.addScreen(FAMILY);
  expect((await read()).states).toHaveLength(3);
  expect(ha.reads).toBe(0);
});

test("the same moment reads the same, heard or asked", async () => {
  const asked = (await read()).states;
  live.addScreen(FAMILY);
  await until(up);
  const heardStates = (await read()).states;
  expect(ha.reads).toBe(1);
  expect(heardStates).toEqual(asked);
});

test("the server stopping closes every connection properly", async () => {
  live.addScreen(FAMILY);
  live.addScreen(OTHER);
  await until(() => up(FAMILY) && up(OTHER));
  live.closeAll();
  await until(() => ha.closeCodes.length === 2);
  expect(ha.closeCodes).toEqual([1000, 1000]);
  await new Promise((r) => setTimeout(r, 100));
  expect(ha.connections).toBe(2);
});
