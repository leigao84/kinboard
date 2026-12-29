import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { binarySensorStateKey } from "../src/lib/ha-entity-display";
import {
  domainOf,
  confirmedStateOf,
  expectedStateOf,
  iconFor,
  sensorClassKey,
  sensorClassLabel,
  isDangerous,
  mainValue,
  stateWord,
  tileControl,
  toneFor,
  TONE_TOKEN,
  type EntityLike,
} from "../src/lib/ha/domains";

const e = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): EntityLike => ({
  entity_id,
  state,
  attributes,
});

/*
  The words the room screen's tiles used before the domain table, per domain.
  `stateWord` has to return exactly these keys (under `homeAutomation.`), so a
  household sees no word change from the refactor.
*/
const TODAY: Record<string, { namespace: string; states: string[] }> = {
  cover: { namespace: "coverState", states: ["open", "opening", "closed", "closing"] },
  lock: { namespace: "lockState", states: ["locked", "unlocked", "locking", "unlocking", "jammed"] },
  media_player: {
    namespace: "mediaPlayerState",
    states: ["playing", "paused", "idle", "off", "standby", "buffering"],
  },
  vacuum: {
    namespace: "vacuumStatus",
    states: ["cleaning", "docked", "paused", "idle", "returning", "error", "charging"],
  },
  climate: {
    namespace: "hvacMode",
    states: ["auto", "heat", "cool", "heat_cool", "dry", "fan_only", "off"],
  },
};

test.describe("stateWord pins today's words", () => {
  for (const [domain, { namespace, states }] of Object.entries(TODAY)) {
    for (const state of states) {
      test(`${domain} ${state}`, () => {
        expect(stateWord(e(`${domain}.x`, state))?.key).toBe(`${namespace}.${state}`);
      });
    }
  }

  test("a state outside the list has no word", () => {
    expect(stateWord(e("cover.x", "ajar"))).toBeNull();
  });

  test("plain numbers, on/off and unavailable are left to the caller", () => {
    expect(stateWord(e("sensor.t", "21.5", { device_class: "temperature" }))).toBeNull();
    expect(stateWord(e("light.x", "on"))).toBeNull();
    expect(stateWord(e("lock.x", "unavailable"))).toBeNull();
  });

  test("a door sensor says Open, an alarm panel its own state", () => {
    expect(stateWord(e("binary_sensor.door", "on", { device_class: "door" }))?.key).toBe(
      "binarySensorState.doorOpen",
    );
    expect(stateWord(e("alarm_control_panel.a", "armed_away"))?.key).toBe(
      "alarmState.armed_away",
    );
  });

  test("a password-mode text is never worded, and has no value to hide when unknown", () => {
    const pin = { mode: "password" };
    expect(stateWord(e("input_text.pin", "hunter2", pin))?.key).toBe("entityDetail.hiddenValue");
    // As before the table: longTailStateWord returns null for no-reading states
    // ahead of its secret check, so the sheet fell back to the shape reading.
    expect(stateWord(e("input_text.pin", "unknown", pin))).toBeNull();
  });

  test("the long tail comes from the same table the sheet reads", () => {
    expect(stateWord(e("lawn_mower.m", "docked"))?.key).toBe("lawnMowerActivity.docked");
  });
});

test.describe("toneFor", () => {
  test("safety sensors that are on are an alert", () => {
    for (const dc of ["smoke", "moisture", "gas", "carbon_monoxide", "safety", "problem"]) {
      expect(toneFor(e("binary_sensor.s", "on", { device_class: dc }))).toBe("alert");
    }
  });
  test("a door that is on is active, not an alert", () => {
    expect(toneFor(e("binary_sensor.d", "on", { device_class: "door" }))).toBe("active");
  });
  test("on, open, unlocked, playing, cleaning are active", () => {
    for (const [id, s] of [
      ["light.x", "on"], ["cover.x", "open"], ["lock.x", "unlocked"],
      ["media_player.x", "playing"], ["vacuum.x", "cleaning"],
    ]) {
      expect(toneFor(e(id, s))).toBe("active");
    }
  });
  test("off is idle, unavailable and unknown are unknown", () => {
    expect(toneFor(e("light.x", "off"))).toBe("idle");
    expect(toneFor(e("light.x", "unavailable"))).toBe("unknown");
    expect(toneFor(e("sensor.x", "unknown"))).toBe("unknown");
  });
  test("every tone is a valid hsl() colour over a variable globals.css defines", () => {
    const css = readFileSync(join(__dirname, "..", "src", "app", "globals.css"), "utf8");
    for (const v of Object.values(TONE_TOKEN)) {
      expect(v).toMatch(/^hsl\(var\(--[a-z-]+\)\)$/);
      const name = /var\((--[a-z-]+)\)/.exec(v)![1];
      expect(css, name).toContain(`${name}:`);
    }
  });
  test("climate is active by its hvac_action, since its state is the mode", () => {
    for (const a of ["heating", "cooling", "drying", "fan"]) {
      expect(toneFor(e("climate.x", "heat", { hvac_action: a }))).toBe("active");
    }
    for (const a of ["idle", "off"]) {
      expect(toneFor(e("climate.x", "heat", { hvac_action: a }))).toBe("idle");
    }
    expect(toneFor(e("climate.x", "heat"))).toBe("idle");
  });
  test("a triggered alarm and a jammed lock are alerts", () => {
    expect(toneFor(e("alarm_control_panel.a", "triggered"))).toBe("alert");
    expect(toneFor(e("lock.l", "jammed"))).toBe("alert");
  });
  test("an opening sensor uses the door icons by state", () => {
    expect(iconFor(e("binary_sensor.o", "on", { device_class: "opening" }))).toBe(
      iconFor(e("binary_sensor.d", "on", { device_class: "door" })),
    );
    expect(iconFor(e("binary_sensor.o", "off", { device_class: "opening" }))).toBe(
      iconFor(e("binary_sensor.d", "off", { device_class: "door" })),
    );
  });
  test("an unmapped sensor class shows its humanised name, not a generic word", () => {
    expect(sensorClassLabel("sound_pressure")).toEqual({ text: "sound pressure" });
    expect(sensorClassLabel("battery")).toEqual({ key: "battery" });
    expect(sensorClassLabel(undefined)).toBeNull();
  });
});

test.describe("mainValue", () => {
  test("climate shows current then target", () => {
    expect(
      mainValue(e("climate.x", "heat", { current_temperature: 21.46, temperature: 22 }), "de"),
    ).toBe("21,5° → 22°");
  });
  test("cover shows its position", () => {
    expect(mainValue(e("cover.x", "open", { current_position: 40 }), "de")).toBe("40%");
  });
  test("a light shows brightness as a percentage when on", () => {
    expect(mainValue(e("light.x", "on", { brightness: 128 }), "en")).toBe("50%");
    expect(mainValue(e("light.x", "off", { brightness: 128 }), "en")).toBeNull();
  });
  test("media shows the title", () => {
    expect(mainValue(e("media_player.x", "playing", { media_title: "Song" }), "en")).toBe("Song");
  });
  test("a sensor goes through the shared reader", () => {
    expect(
      mainValue(e("sensor.t", "21.46", { device_class: "temperature", unit_of_measurement: "°C" }), "de"),
    ).toBe("21,5°C");
  });
  test("nothing to show is null", () => {
    expect(mainValue(e("switch.x", "on"), "en")).toBeNull();
  });
});

test.describe("tileControl", () => {
  test("a cover that cannot open or close has no control", () => {
    expect(tileControl(e("cover.x", "open", { supported_features: 0 }))).toBe("none");
    expect(tileControl(e("cover.x", "open", { supported_features: 3 }))).toBe("cover");
  });
  test("a cover whose features are not known yet still gets its buttons (shown disabled by the tile)", () => {
    // Loading, or unavailable with the attributes stripped: no bit to read.
    expect(tileControl(e("cover.x", "unavailable", {}))).toBe("cover");
    expect(tileControl({ entity_id: "cover.x", state: "unavailable" })).toBe("cover");
  });
  test("the rest of the domains", () => {
    expect(tileControl(e("light.x", "on"))).toBe("toggle");
    expect(tileControl(e("lock.x", "locked"))).toBe("lock");
    expect(tileControl(e("scene.x", "unknown"))).toBe("run");
    expect(tileControl(e("button.x", "unknown"))).toBe("press");
    expect(tileControl(e("input_button.x", "unknown"))).toBe("press");
    expect(tileControl(e("climate.x", "heat", { temperature: 21 }))).toBe("climate");
    expect(tileControl(e("sensor.x", "1"))).toBe("none");
  });
  test("an automation has no tile control: a stray tap must not switch one off", () => {
    expect(tileControl(e("automation.x", "on"))).toBe("none");
  });
  test("humidifier and siren toggle; camera stays sheet-only", () => {
    expect(tileControl(e("humidifier.x", "on"))).toBe("toggle");
    expect(tileControl(e("siren.x", "off"))).toBe("toggle");
    expect(tileControl(e("camera.x", "idle"))).toBe("none");
  });
  test("a thermostat with one target gets ±; a range thermostat or one without a target does not", () => {
    expect(tileControl(e("climate.x", "heat", { supported_features: 1 }))).toBe("climate");
    expect(
      tileControl(e("climate.x", "heat_cool", { temperature: null, target_temp_low: 19, target_temp_high: 24 })),
    ).toBe("none");
    expect(tileControl(e("climate.x", "off", {}))).toBe("none");
  });
  test("a player gets play/pause only with the PAUSE or PLAY feature", () => {
    expect(tileControl(e("media_player.x", "playing", { supported_features: 1 }))).toBe("media");
    expect(tileControl(e("media_player.x", "paused", { supported_features: 16384 }))).toBe("media");
    expect(tileControl(e("media_player.x", "idle", { supported_features: 4 }))).toBe("none");
    expect(tileControl(e("media_player.x", "idle"))).toBe("none");
  });
  test("a number steps on the tile only where the sheet would step it", () => {
    expect(tileControl(e("number.x", "4", { mode: "box", min: 0, max: 10, step: 2 }))).toBe("number");
    expect(tileControl(e("input_number.x", "4", { mode: "box" }))).toBe("number");
    expect(tileControl(e("number.x", "4", { mode: "slider", min: 0, max: 10 }))).toBe("none");
    expect(tileControl(e("number.x", "4", { mode: "auto", min: 0, max: 100 }))).toBe("none");
  });
  test("a list gets a picker only when it has options", () => {
    expect(tileControl(e("select.x", "a", { options: ["a", "b"] }))).toBe("select");
    expect(tileControl(e("input_select.x", "a", { options: ["a"] }))).toBe("select");
    expect(tileControl(e("select.x", "a", { options: [] }))).toBe("none");
    expect(tileControl(e("select.x", "a"))).toBe("none");
  });
  test("every controllable long-tail domain has its own icon, not the generic circle", () => {
    const circle = iconFor(e("unknown_domain.x", "on"));
    for (const id of [
      "button.x", "input_button.x", "number.x", "input_number.x", "select.x", "input_select.x",
      "valve.x", "siren.x", "humidifier.x",
    ]) {
      expect(iconFor(e(id, "on")), id).not.toBe(circle);
    }
    expect(iconFor(e("valve.x", "closed", { device_class: "gas" }))).not.toBe(
      iconFor(e("valve.y", "closed", { device_class: "water" })),
    );
  });
  test("a valve whose features are not known yet keeps its buttons (disabled by the tile)", () => {
    expect(tileControl(e("valve.x", "unavailable", {}))).toBe("valve");
  });
  test("a valve gets Open/Close only by its feature bits", () => {
    expect(tileControl(e("valve.x", "closed", { supported_features: 3 }))).toBe("valve");
    expect(tileControl(e("valve.x", "closed", { supported_features: 4 }))).toBe("none");
  });
});

test("iconFor tells a moisture sensor from a door", () => {
  expect(iconFor(e("binary_sensor.a", "off", { device_class: "moisture" }))).not.toBe(
    iconFor(e("binary_sensor.b", "off", { device_class: "door" })),
  );
});

test("a lock or alarm command guesses only that it is on its way, and names where it ends", () => {
  const cases: [string, string, string, string][] = [
    ["lock", "lock", "locking", "locked"],
    ["lock", "unlock", "unlocking", "unlocked"],
    ["alarm_control_panel", "alarm_disarm", "disarming", "disarmed"],
    ...["home", "away", "night", "vacation", "custom_bypass"].map(
      (mode) => ["alarm_control_panel", `alarm_arm_${mode}`, "arming", `armed_${mode}`] as [string, string, string, string],
    ),
  ];
  for (const [domain, service, guess, end] of cases) {
    const call = { domain, service, entity_id: `${domain}.x` };
    expect(expectedStateOf(call), service).toBe(guess);
    expect(confirmedStateOf(call), service).toBe(end);
  }
  expect(confirmedStateOf({ domain: "light", service: "turn_on" })).toBeNull();
});

test("in every language a lock or alarm on its way reads differently from one that is there", () => {
  for (const locale of ["de", "en", "fr", "zh"]) {
    const { homeAutomation } = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
    const { lockState, alarmState } = homeAutomation;
    // "Verriegelt…" for a bolt still turning is "Verriegelt" to anyone walking past.
    const bare = (text: string) => text.replace(/…$/, "").toLowerCase();
    for (const [going, there] of [
      [lockState.locking, lockState.locked],
      [lockState.unlocking, lockState.unlocked],
      [alarmState.disarming, alarmState.disarmed],
    ]) {
      expect(bare(going), locale).not.toBe(bare(there));
    }
  }
});

test("expectedStateOf: a light dimmed to nothing is off, not on", () => {
  const on = (service_data?: Record<string, unknown>) =>
    expectedStateOf({ domain: "light", service: "turn_on", entity_id: "light.a", ...(service_data && { service_data }) });
  // Home Assistant turns a light off when it is told brightness 0.
  expect(on({ brightness: 0 })).toBe("off");
  expect(on({ brightness_pct: 0 })).toBe("off");
  expect(on({ brightness: 1 })).toBe("on");
  expect(on({ brightness_pct: 40 })).toBe("on");
  expect(on()).toBe("on");
  expect(expectedStateOf({ domain: "light", service: "turn_off", entity_id: "light.a" })).toBe("off");
  // A scene's turn_on is an activation, not a state.
  expect(expectedStateOf({ domain: "scene", service: "turn_on", entity_id: "scene.a" })).toBeNull();
});

test("domainOf and isDangerous", () => {
  expect(domainOf("light.kitchen")).toBe("light");
  expect(isDangerous(e("lock.x", "locked"), "unlock")).toBe(true);
  expect(isDangerous(e("light.x", "on"), "turn_off")).toBe(false);
});

test.describe("device-class words", () => {
  test("binary sensors that were plain On/Off now have words", () => {
    expect(binarySensorStateKey("opening", "on")).toBe("doorOpen");
    expect(binarySensorStateKey("opening", "off")).toBe("doorClosed");
    expect(binarySensorStateKey("connectivity", "off")).toBe("connectivityOff");
    expect(binarySensorStateKey("connectivity", "on")).toBe("connectivityOn");
    expect(binarySensorStateKey("running", "on")).toBe("runningOn");
    expect(binarySensorStateKey("moving", "off")).toBe("movingOff");
    expect(binarySensorStateKey("update", "on")).toBe("updateOn");
    expect(binarySensorStateKey("battery_charging", "on")).toBe("chargingOn");
    expect(binarySensorStateKey("battery_charging", "off")).toBe("chargingOff");
  });

  const SENSOR_CLASSES = [
    "battery", "carbon_dioxide", "carbon_monoxide", "current", "energy", "humidity",
    "illuminance", "power", "pressure", "signal_strength", "temperature", "voltage",
    "gas", "moisture", "timestamp",
    "aqi", "distance", "duration", "precipitation", "speed", "water", "wind_speed",
    "volume", "weight", "pm25", "pm10", "volatile_organic_compounds",
  ];

  test("every sensor class resolves to a non-empty word in all four locales", () => {
    for (const locale of ["en", "de", "fr", "zh"]) {
      const ha = JSON.parse(
        readFileSync(join(__dirname, "..", "messages", `${locale}.json`), "utf8"),
      ).homeAutomation;
      for (const dc of SENSOR_CLASSES) {
        const key = sensorClassKey(dc);
        expect(key, dc).not.toBeNull();
        expect(ha.sensorDeviceClass[key as string], `${locale}.${dc}`).toBeTruthy();
      }
      for (const dc of ["opening", "connectivity", "running", "moving", "update", "battery_charging"]) {
        for (const st of ["on", "off"]) {
          expect(ha.binarySensorState[binarySensorStateKey(dc, st)], `${locale}.${dc}.${st}`).toBeTruthy();
        }
      }
    }
  });

  test("unknown classes have no key", () => {
    expect(sensorClassKey("no_such_class")).toBeNull();
  });

  test("new sensor classes get icons", () => {
    expect(iconFor(e("sensor.x", "3", { device_class: "wind_speed" }))).not.toBe(
      iconFor(e("sensor.y", "3")),
    );
    expect(iconFor(e("sensor.x", "3", { device_class: "aqi" }))).not.toBe(
      iconFor(e("sensor.y", "3")),
    );
  });
});
