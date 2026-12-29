import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { POST as servicesPost } from "../src/app/api/homeassistant/services/route";
import { PUT as settingsPut, DELETE as settingsDelete } from "../src/app/api/settings/route";
import { opensSomething, type OpeningCall } from "../src/lib/ha/opening";
import { SCREEN_SERVICES } from "../src/lib/ha/allowed-services";
import { invalidateSnapshot } from "../src/lib/ha/snapshot";
import { HaStandIn } from "./helpers/ha-stand-in";
import { SESSION_ROW, STUB_DB_ORIGIN, STUB_FAMILY, installRouteDbStub, routeDbAnswer, rows, stubCookie } from "./helpers/route-db-stub";

/**
 * "Opening needs the PIN" (Settings → Home Assistant): off by default; switched
 * on, unlocking a lock, disarming an alarm and opening a garage door or gate
 * need the settings PIN with the command, whichever part of a screen sends
 * it, and so does a scene, script or automation that does one of them.
 * Locking, arming and closing never do.
 *
 * The screens' one service route runs in process against a stand-in database
 * and a stand-in Home Assistant on real sockets.
 */

installRouteDbStub();

const PIN = "4711";
const realFetch = globalThis.fetch;
let ha: HaStandIn;
let settingWrites: string[];
let brokenSetting: boolean;
let family = 0;

test.beforeEach(async () => {
  settingWrites = [];
  brokenSetting = false;
  // A family of its own per test: wrong PINs are counted per family.
  SESSION_ROW.family_id = `c1a0de00-5e55-4000-8000-0000000fb${String(++family).padStart(3, "0")}`;
  SESSION_ROW.settings_unlocked_until = null;
  ha = await HaStandIn.start();
  ha.put("lock.front", "locked");
  ha.put("alarm_control_panel.house", "armed_away");
  ha.put("cover.garage", "closed", { device_class: "garage", current_position: 40 });
  ha.put("cover.unnamed", "closed", {});
  ha.put("cover.blind", "closed", { device_class: "blind", current_position: 0 });
  ha.put("light.hall", "off");
  const id = SESSION_ROW.family_id;
  rows.settings.push({ family_id: id, key: "home_assistant", value: { url: ha.url, access_token: ha.token } });
  rows.integration_secrets.push({ family_id: id, key: "settings_pin", value: { pin: PIN } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin === STUB_DB_ORIGIN && url.pathname.endsWith("/settings")) {
      if (init?.method && init.method !== "GET") {
        settingWrites.push(init.method);
        return init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(JSON.parse(String(init.body)), { status: 201 });
      }
      if (brokenSetting && url.searchParams.get("key") === "eq.ha_pin_to_open") return Response.json({ message: "down" }, { status: 500 });
    }
    return routeDbAnswer(input, init) ?? realFetch(input, init);
  }) as typeof fetch;
});
test.afterEach(async () => {
  globalThis.fetch = realFetch;
  invalidateSnapshot(SESSION_ROW.family_id);
  SESSION_ROW.family_id = STUB_FAMILY;
  SESSION_ROW.settings_unlocked_until = null;
  await ha.stop();
});

const switchOn = () => rows.settings.push({ family_id: SESSION_ROW.family_id, key: "ha_pin_to_open", value: true });
const send = (body: Record<string, unknown>) =>
  servicesPost(
    new NextRequest("http://localhost/api/homeassistant/services", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: stubCookie },
      body: JSON.stringify({ family_id: SESSION_ROW.family_id, ...body }),
    }),
  );
/** "goes" when Home Assistant was called, else the refusal. */
async function outcome(body: Record<string, unknown>): Promise<string> {
  const before = ha.services.length;
  const res = await send(body);
  const sent = ha.services.length - before;
  if (res.status === 200) {
    expect(sent).toBe(1);
    return "goes";
  }
  expect(sent, "a refused call is not sent").toBe(0);
  return `${res.status} ${((await res.json()) as { error: string }).error}`;
}
const call = (service: string, entity_id?: string | string[], service_data?: Record<string, unknown>) => {
  const [domain, name] = service.split(".");
  return { domain, service: name, entity_id, service_data };
};

const OPENS = [
  call("lock.unlock", "lock.front"),
  call("lock.open", "lock.front"),
  call("alarm_control_panel.alarm_disarm", "alarm_control_panel.house"),
  call("cover.open_cover", "cover.garage"),
  call("cover.set_cover_position", "cover.garage", { position: 90 }),
  // What Home Assistant does not say, or does not know, is no blind.
  call("cover.open_cover", "cover.unnamed"),
  call("cover.open_cover", "cover.who_knows"),
  call("cover.open_cover", ["cover.blind", "cover.garage"]),
  call("cover.open_cover", undefined, { entity_id: "all" }),
  call("cover.open_cover", "cover.blind", { area_id: "garage" }),
  call("cover.open_cover", undefined, { target: { entity_id: "cover.garage" } }),
];
const NEVER = [
  call("lock.lock", "lock.front"),
  call("alarm_control_panel.alarm_arm_away", "alarm_control_panel.house"),
  call("alarm_control_panel.alarm_arm_night", "alarm_control_panel.house"),
  call("cover.close_cover", "cover.garage"),
  call("cover.stop_cover", "cover.garage"),
  call("cover.set_cover_position", "cover.garage", { position: 0 }),
  call("cover.set_cover_position", "cover.garage", { position: 20 }),
  call("cover.open_cover", "cover.blind"),
  call("light.turn_on", "light.hall"),
];

test("off by default: nothing asks", async () => {
  for (const c of OPENS) expect(await outcome(c), JSON.stringify(c)).toBe("goes");
});

test("switched on: what opens needs the PIN, what closes never does", async () => {
  switchOn();
  for (const c of OPENS) {
    expect(await outcome(c), JSON.stringify(c)).toBe("403 pin_required");
    expect(await outcome({ ...c, pin: PIN }), JSON.stringify(c)).toBe("goes");
  }
  for (const c of NEVER) expect(await outcome(c), JSON.stringify(c)).toBe("goes");
  // It is for Tiedenwerk alone.
  expect(JSON.stringify(ha.services)).not.toContain(PIN);
});

test("a settings unlock left over on the screen does not open the door", async () => {
  switchOn();
  SESSION_ROW.settings_unlocked_until = new Date(Date.now() + 600_000).toISOString();
  expect(await outcome(call("lock.unlock", "lock.front"))).toBe("403 pin_required");
});

test("a wrong PIN is said, and too many of them wait like everywhere else", async () => {
  switchOn();
  const unlock = call("lock.unlock", "lock.front");
  for (let i = 0; i < 5; i++) expect(await outcome({ ...unlock, pin: "0000" })).toBe("403 pin_wrong");
  const res = await send({ ...unlock, pin: PIN });
  expect(res.status).toBe(429);
  expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(ha.services).toEqual([]);
  // Locking still works.
  expect(await outcome(call("lock.lock", "lock.front"))).toBe("goes");
});

test("without a PIN there is nothing to ask for; a setting that cannot be read is no permission", async () => {
  switchOn();
  brokenSetting = true;
  expect(await outcome(call("lock.unlock", "lock.front"))).toMatch(/^503 /);
  expect(await outcome({ ...call("lock.unlock", "lock.front"), pin: PIN })).toMatch(/^503 /);
  expect(await outcome(call("light.turn_on", "light.hall"))).toBe("goes");
  brokenSetting = false;
  rows.integration_secrets = [];
  expect(await outcome(call("lock.unlock", "lock.front"))).toBe("goes");
});

test.describe("what is in a scene, a script or an automation decides", () => {
  const scripts: Record<string, unknown> = {};
  test.beforeEach(() => {
    switchOn();
    for (const key of Object.keys(scripts)) delete scripts[key];
    const config = ({ entity_id }: Record<string, unknown>) => ({ config: scripts[String(entity_id)] ?? null });
    ha.commands = { "script/config": config, "automation/config": config };
  });
  const script = (steps: unknown, name = "script.test") => {
    ha.put(name, "off");
    scripts[name] = { alias: name, sequence: steps };
    return outcome(call("script.turn_on", name));
  };

  test("a script that opens asks, however deep it is in there", async () => {
    const opening: unknown[] = [
      [{ action: "lock.unlock", target: { entity_id: "lock.front" } }],
      [{ service: "cover.open_cover", entity_id: "cover.garage" }],
      [{ action: "cover.open_cover", target: { area_id: "drive" } }],
      [{ choose: [{ conditions: [], sequence: [{ delay: 1 }, { if: [], then: [{ action: "alarm_control_panel.alarm_disarm", target: { entity_id: "alarm_control_panel.house" } }] }] }] }],
      [{ device_id: "abc", domain: "lock", type: "unlock", entity_id: "0123" }],
      [{ action: "{{ 'lock.unlock' }}" }],
    ];
    for (const steps of opening) expect(await script(steps), JSON.stringify(steps)).toBe("403 pin_required");
    scripts["script.test"] = { use_blueprint: { path: "somebody/gate.yaml" } };
    expect(await outcome(call("script.turn_on", "script.test"))).toBe("403 pin_required");
    delete scripts["script.test"];
    expect(await outcome(call("script.turn_on", "script.test"))).toBe("403 pin_required");
    expect(await outcome({ ...call("script.turn_on", "script.test"), pin: PIN })).toBe("goes");
    expect(await outcome(call("script.turn_off", "script.test"))).toBe("goes");
  });

  test("a call that does not name what it runs asks; groups are looked into", async () => {
    const unlock = { sequence: [{ action: "lock.unlock", target: { entity_id: "lock.front" } }] };
    const light = { sequence: [{ action: "light.turn_on", target: { entity_id: "light.hall" } }] };
    ha.put("scene.house", "2026", { entity_id: ["lock.front"], id: "17" });
    ha.scenes["17"] = { entities: { "lock.front": "unlocked" } };
    ha.put("scene.lights", "2026", { entity_id: ["light.hall"], id: "1" });
    for (const id of ["script.open", "automation.open"]) scripts[id] = unlock;
    for (const id of ["script.light", "automation.light"]) scripts[id] = light;
    for (const id of Object.keys(scripts)) ha.put(id, "off");
    const group = (name: string, ...members: string[]) => ha.put(`group.${name}`, "off", { entity_id: members });
    group("scenes", "scene.house");
    group("scripts", "script.light", "script.open");
    group("automations", "automation.open");
    group("garage", "cover.garage");
    group("nested", "light.hall", "group.scripts", "group.nested");
    group("harmless", "light.hall", "script.light", "scene.lights", "automation.light", "cover.blind", "group.harmless");

    const asks = [
      ...["scene.turn_on", "script.turn_on", "automation.trigger", "homeassistant.turn_on", "homeassistant.turn_off"].flatMap((service) => [
        call(service),
        call(service, undefined, { entity_id: "all" }),
        ...["area_id", "device_id", "floor_id", "label_id"].flatMap((key) => [
          call(service, undefined, { [key]: "hall" }),
          call(service, undefined, { target: { [key]: ["hall"] } }),
        ]),
        call(service, "group.not_known"),
      ]),
      call("scene.turn_on", "scene.lights", { area_id: "hall" }),
      call("scene.turn_on", "group.scenes"),
      call("script.turn_on", "group.scripts"),
      call("script.turn_on", "group.nested"),
      call("automation.trigger", "group.automations"),
      ...["scene.house", "script.open", "group.scenes", "group.scripts", "group.nested", "group.garage"].map((id) => call("homeassistant.turn_on", id)),
    ];
    for (const c of asks) expect(await outcome(c), JSON.stringify(c)).toBe("403 pin_required");
    expect(await outcome({ ...call("scene.turn_on", undefined, { entity_id: "all" }), pin: PIN })).toBe("goes");

    const goes = [
      call("scene.turn_on", "scene.lights"),
      call("script.turn_on", "script.light"),
      call("automation.trigger", "automation.light"),
      call("homeassistant.turn_on", "light.hall"),
      call("homeassistant.turn_off", "light.hall"),
      call("light.turn_off", undefined, { area_id: "hall" }),
      ...["scene.turn_on", "script.turn_on", "automation.trigger", "homeassistant.turn_on", "homeassistant.turn_off"].map((s) => call(s, "group.harmless")),
    ];
    for (const c of goes) expect(await outcome(c), JSON.stringify(c)).toBe("goes");
  });

  test("a step that does not say what it does asks", async () => {
    ha.put("scene.lights", "2026", { entity_id: ["light.hall"], id: "1" });
    const template = "{{ which }}";
    const unclear: unknown[] = [
      { action: "scene.turn_on", target: { entity_id: template } },
      { scene: template },
      { action: "script.turn_on", entity_id: template },
      { action: "automation.trigger", target: { label_id: "evening" } },
      { action: "homeassistant.turn_on", target: { entity_id: template } },
      { action: "homeassistant.toggle", target: { area_id: "drive" } },
      { action: "scene.turn_on", data: "{{ { 'entity_id': which } }}" },
      { action: "scene.turn_on", target: template },
      { action: "scene.turn_on", target: { entity_id: "scene.lights" }, data: template },
      { action: "scene.apply", data: { entities: template } },
      { action: "scene.apply", data: { entities: { "Lock.Front": "unlocked" } } },
      { action: "Lock.Unlock", target: { entity_id: "lock.front" } },
      { action: " lock.unlock ", target: { entity_id: "lock.front" } },
      { service_template: template },
      { action: "not a service" },
    ];
    for (const step of unclear) expect(await script([step]), JSON.stringify(step)).toBe("403 pin_required");
    expect(
      await script([
        { action: "Light.Turn_On", target: { entity_id: template } },
        { action: "scene.turn_on", target: { entity_id: "scene.lights" } },
        { action: "scene.apply", data: { entities: { "lock.front": "locked", "light.hall": "on" } } },
        // An answer to a notification, not a step.
        { wait_for_trigger: [{ trigger: "event", event_type: "mobile_app_notification_action", event_data: { action: "YES_{{ context.id }}" } }] },
        { event: "said", event_data: { action: "Good night" } },
        { variables: { action: "Good night" } },
      ]),
    ).toBe("goes");
  });

  test("a step that names a lock, an alarm or a gate for another integration's service asks", async () => {
    ha.put("group.doors", "off", { entity_id: ["light.hall", "lock.front"] });
    const names: unknown[] = [
      { action: "zwave_js.set_value", target: { entity_id: "lock.front" }, data: { command_class: 98, property: "targetMode", value: 0 } },
      { action: "zwave_js.set_value", entity_id: "alarm_control_panel.house" },
      { service: "python_script.unlock", data: { entity_id: "lock.front" } },
      { service: "python_script.unlock", data_template: { doors: ["light.hall", " Lock.Front "] } },
      { action: "pyscript.move", data: { steps: [{ which: "light.hall, cover.garage" }] } },
      { action: "somebody.apply", data: { states: { "lock.front": "unlocked" } } },
      { action: "somebody.open", target: { entity_id: "cover.unnamed" } },
      { action: "somebody.open", target: { entity_id: "group.doors" } },
      { action: "alarmo.disarm", data: { entity_id: "alarm_control_panel.house" } },
      // Arming is known for an alarm only: what "arm" does to a door, nobody says.
      { action: "somebody.arm", data: { entity_id: ["alarm_control_panel.house", "lock.front"] } },
    ];
    for (const step of names) expect(await script([step]), JSON.stringify(step)).toBe("403 pin_required");
    const harmless: unknown[] = [
      { action: "homeassistant.update_entity", target: { entity_id: "lock.front" } },
      { action: "zwave_js.refresh_value", data: { entity_id: "lock.front" } },
      { action: "zwave_js.ping", target: { entity_id: "lock.front" } },
      { action: "logbook.log", data: { name: "Tür", message: "zu", entity_id: "lock.front" } },
      { action: "notify.mobile_app_phone", data: { message: "Zu", data: { entity_id: "lock.front" } } },
      { action: "input_text.set_value", target: { entity_id: "input_text.last" }, data: { value: "lock.front" } },
      // Reaches the lights of the group, never its lock.
      { action: "light.turn_off", target: { entity_id: "group.doors" } },
      { action: "somebody.open", target: { entity_id: "cover.blind" } },
      { action: "somebody.say", data: { message: "lock.front is locked" } },
      { action: "alarmo.arm", data: { entity_id: "alarm_control_panel.house", mode: "night" } },
      { action: "totalconnect.arm_home_instant", target: { entity_id: "alarm_control_panel.house" } },
      { action: "browser_mod.more_info", data: { entity: "lock.front" } },
    ];
    for (const step of harmless) expect(await script([step]), JSON.stringify(step)).toBe("goes");
  });

  // The limit the settings and the wiki state. If one of these starts asking, change those texts too.
  test("a step that opens by another way and names nothing that opens does not ask", async () => {
    const unseen: unknown[] = [
      { action: "shell_command.open_gate" },
      { action: "rest_command.gate", data: { command: "open" } },
      { action: "mqtt.publish", data: { topic: "gate/set", payload: "OPEN" } },
      { action: "zwave_js.set_value", target: { device_id: "abc" }, data: { value: 0 } },
      { action: "python_script.unlock", data: { entity_id: "{{ door }}" } },
      { action: "switch.turn_on", target: { entity_id: "switch.gate" } },
      { action: "button.press", target: { entity_id: "button.gate" } },
      { event: "open_the_gate", event_data: { entity_id: "lock.front" } },
      // Named, but not by the step itself: in a variable, a loop or inside a template.
      [{ variables: { door: "lock.front" } }, { action: "zwave_js.set_value", target: { entity_id: "{{ door }}" } }],
      { repeat: { for_each: ["lock.front"], sequence: [{ action: "zwave_js.set_value", target: { entity_id: "{{ repeat.item }}" } }] } },
      { action: "zwave_js.set_value", target: { entity_id: "{{ 'lock.front' }}" } },
    ];
    for (const step of unseen) expect(await script([step]), JSON.stringify(step)).toBe("goes");
  });

  test("a script that closes up, or only waits for a door, does not", async () => {
    expect(
      await script([
        { action: "lock.lock", target: { entity_id: "lock.front" } },
        { action: "cover.close_cover", target: { entity_id: "cover.garage" } },
        { action: "cover.open_cover", target: { entity_id: "cover.blind" } },
        { action: "alarm_control_panel.alarm_arm_night", target: { entity_id: "alarm_control_panel.house" } },
        { wait_for_trigger: [{ trigger: "device", device_id: "abc", domain: "lock", type: "unlocked" }] },
        { condition: "device", device_id: "abc", domain: "cover", type: "is_open" },
        { action: "light.turn_on", target: { area_id: "hall" } },
        { enabled: false, action: "lock.unlock", target: { entity_id: "lock.front" } },
      ]),
    ).toBe("goes");
  });

  test("a script that runs another is followed, and one that runs itself ends", async () => {
    ha.put("script.inner", "off");
    scripts["script.inner"] = { sequence: [{ action: "lock.unlock", target: { entity_id: "lock.front" } }] };
    expect(await script([{ action: "script.inner" }])).toBe("403 pin_required");
    expect(await script([{ action: "script.turn_on", target: { entity_id: "script.inner" } }])).toBe("403 pin_required");
    scripts["script.inner"] = { sequence: [{ action: "script.test" }, { action: "light.turn_on", target: { entity_id: "light.hall" } }] };
    expect(await script([{ action: "script.inner" }])).toBe("goes");
  });

  test("an automation run by hand is looked into as well", async () => {
    ha.put("automation.morning", "on");
    scripts["automation.morning"] = { triggers: [{ trigger: "time" }], actions: [{ action: "cover.open_cover", target: { entity_id: "cover.garage" } }] };
    expect(await outcome(call("automation.trigger", "automation.morning"))).toBe("403 pin_required");
    scripts["automation.morning"] = { trigger: [{ platform: "time" }], action: [{ service: "light.turn_on", entity_id: "light.hall" }] };
    expect(await outcome(call("automation.trigger", "automation.morning"))).toBe("goes");
    expect(await outcome(call("automation.turn_on", "automation.morning"))).toBe("goes");
  });

  test("a scene asks when it leaves something open, not when it closes the house", async () => {
    const run = (name: string) => outcome(call("scene.turn_on", name));
    ha.put("scene.lights", "2026", { entity_id: ["light.hall"], id: "1" });
    expect(await run("scene.lights")).toBe("goes");
    // Its own bridge's scene: Home Assistant does not say what is in it.
    ha.put("scene.hue_relax", "2026", { friendly_name: "Relax" });
    expect(await run("scene.hue_relax")).toBe("goes");

    ha.put("scene.house", "2026", { entity_id: ["lock.front", "cover.garage", "light.hall"], id: "17" });
    // Home Assistant does not hand its content over.
    expect(await run("scene.house")).toBe("403 pin_required");
    ha.scenes["17"] = { entities: { "lock.front": "locked", "cover.garage": { state: "closed" }, "light.hall": "on" } };
    expect(await run("scene.house")).toBe("goes");
    ha.scenes["17"] = { entities: { "lock.front": "locked", "cover.garage": { state: "open" } } };
    expect(await run("scene.house")).toBe("403 pin_required");
  });
});

test("the switch itself: behind the PIN, true or false, and not to be had without a PIN", async () => {
  const request = (method: string, body: Record<string, unknown>) =>
    new NextRequest("http://localhost/api/settings", {
      method,
      headers: { "content-type": "application/json", cookie: stubCookie },
      body: JSON.stringify({ family_id: SESSION_ROW.family_id, key: "ha_pin_to_open", ...body }),
    });
  expect((await settingsPut(request("PUT", { value: false }))).status).toBe(403);
  expect((await settingsDelete(request("DELETE", {}))).status).toBe(403);
  SESSION_ROW.settings_unlocked_until = new Date(Date.now() + 600_000).toISOString();
  expect((await settingsPut(request("PUT", { value: "yes" }))).status).toBe(400);
  expect(settingWrites).toEqual([]);
  expect((await settingsPut(request("PUT", { value: true }))).status).toBe(200);
  rows.integration_secrets = [];
  expect((await settingsPut(request("PUT", { value: true }))).status).toBe(400);
  expect(settingWrites).toHaveLength(1);
});

test("of everything a screen can send, these open something, and a new one has to be thought about", () => {
  const opening = Object.entries(SCREEN_SERVICES).flatMap(([domain, services]) =>
    services.filter((service) => opensSomething({ domain, service, entity_id: `${domain}.x`, service_data: {} } as OpeningCall, () => undefined)).map((s) => `${domain}.${s}`),
  );
  expect(opening.sort()).toEqual([
    "alarm_control_panel.alarm_disarm",
    "cover.open_cover",
    "cover.open_cover_tilt",
    "cover.set_cover_position",
    "cover.set_cover_tilt_position",
    "lock.open",
    "lock.unlock",
  ]);
  // Home Assistant's generic pair, sent for a domain the sheet does not know.
  expect(opensSomething({ domain: "homeassistant", service: "turn_on", entity_id: "lock.front" }, () => undefined)).toBe(true);
  expect(opensSomething({ domain: "homeassistant", service: "turn_on", entity_id: "siren.x" }, () => undefined)).toBe(false);
});
