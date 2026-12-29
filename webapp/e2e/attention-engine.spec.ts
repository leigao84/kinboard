import { test, expect } from "@playwright/test";
import { evaluate, resolveDayContext, localMinutes } from "../src/lib/attention/engine";
import { RULES, RULES_BY_ID } from "../src/lib/attention/rules";
import type { Signals } from "../src/lib/attention/types";

/**
 * The Heute-Motor's exit criteria, as tests.
 *
 * "Rules reproducibly testable; same data → same items" is the first one, and
 * it is a property of the design rather than of any single rule — so it is
 * checked here against the whole engine, not rule by rule.
 *
 * Pure functions, no stack: this runs in CI's stack-free specs job.
 */

const TZ = "Europe/Berlin";

/** A Berlin wall-clock time, as an instant. */
function at(iso: string): Date {
  return new Date(iso);
}

/** The slow hints' readings, empty, for a test that is about something else. */
const NO_HOME_EXTRAS = { lastChanged: {}, batteries: {}, unavailable: {} };

function signals(overrides: Partial<Signals> = {}): Signals {
  return {
    now: at("2026-08-10T06:00:00+02:00"), // Monday morning
    timeZone: TZ,
    events: [],
    todos: [],
    lessons: [],
    schoolBreaks: [],
    meals: [],
    birthdays: [],
    shoppingItemCount: 0,
    ...overrides,
  };
}

test.describe("day contexts", () => {
  test("the plan's ranges, in the family's timezone", () => {
    expect(resolveDayContext(at("2026-08-10T06:00:00+02:00"), TZ)).toBe("morning");
    expect(resolveDayContext(at("2026-08-10T15:00:00+02:00"), TZ)).toBe("afternoon");
    expect(resolveDayContext(at("2026-08-10T19:00:00+02:00"), TZ)).toBe("evening");
    expect(resolveDayContext(at("2026-08-10T23:30:00+02:00"), TZ)).toBe("quiet");
  });

  test("the middle of the day is quiet, not a fourth rush", () => {
    // 09:00-14:00 belongs to nobody. Stretching the ranges to cover every
    // minute would mean something is always urgent, which is how a display
    // becomes wallpaper.
    expect(resolveDayContext(at("2026-08-10T11:00:00+02:00"), TZ)).toBe("quiet");
  });

  test("a family's morning does not move with the clocks", () => {
    // Same wall-clock time, opposite sides of the DST change. Arithmetic on a
    // fixed UTC offset would put one of these in the wrong context.
    expect(localMinutes(at("2026-08-10T07:30:00+02:00"), TZ)).toBe(7 * 60 + 30);
    expect(localMinutes(at("2026-01-12T07:30:00+01:00"), TZ)).toBe(7 * 60 + 30);
  });
});

test.describe("determinism", () => {
  test("the same data produces the same items", () => {
    const input = signals({
      now: at("2026-08-10T19:00:00+02:00"),
      lessons: [
        { personId: "p1", personName: "Henrik", dayOfWeek: 2, period: 1, subject: "Sport", packList: ["Sportzeug"] },
      ],
      todos: [
        { id: "t1", title: "Müll", dueDate: at("2026-08-09T12:00:00+02:00"), completed: false, personId: null, personName: null },
      ],
    });

    const a = evaluate(input, RULES);
    const b = evaluate(input, RULES);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.length).toBeGreaterThan(0);
  });

  test("the order does not depend on the order the rules were declared", () => {
    const input = signals({
      now: at("2026-08-10T19:00:00+02:00"),
      lessons: [
        { personId: "p1", personName: "Henrik", dayOfWeek: 2, period: 1, subject: "Sport", packList: ["Sportzeug"] },
      ],
      todos: [
        { id: "t1", title: "Müll", dueDate: at("2026-08-09T12:00:00+02:00"), completed: false, personId: null, personName: null },
      ],
    });

    const forwards = evaluate(input, RULES).map((i) => i.key);
    const backwards = evaluate(input, [...RULES].reverse()).map((i) => i.key);
    expect(backwards).toEqual(forwards);
  });

  test("an item's key survives time passing", () => {
    // The acknowledgement a family makes at 07:00 has to still apply at 07:01,
    // which it only does if the key does not contain the countdown.
    const event = {
      id: "e1",
      title: "Physio",
      startAt: at("2026-08-10T06:30:00+02:00"),
      endAt: at("2026-08-10T07:30:00+02:00"),
      allDay: false,
      location: null,
      personId: null,
      personName: null,
    };
    const first = evaluate(signals({ now: at("2026-08-10T06:00:00+02:00"), events: [event] }), RULES);
    const later = evaluate(signals({ now: at("2026-08-10T06:10:00+02:00"), events: [event] }), RULES);

    expect(first.map((i) => i.key)).toEqual(later.map((i) => i.key));
    // ...while the wording still moves.
    expect(first[0].detail).not.toBe(later[0].detail);
  });
});

test("a hint counts one minute and one day as one", () => {
  const event = { id: "e1", title: "Physio", startAt: at("2026-08-10T06:01:00+02:00"), endAt: at("2026-08-10T07:00:00+02:00"), allDay: false, location: "Praxis", personId: null, personName: null };
  const items = evaluate(
    signals({
      now: at("2026-08-10T06:00:00+02:00"),
      events: [event, { ...event, id: "e2", location: null }],
      birthdays: [{ id: "b1", name: "Nora", date: at("2026-08-11T00:00:00+02:00"), daysUntil: 1 }],
    }),
    RULES,
    { ruleState: { "birthday-soon": { enabled: true, config: { daysAhead: 1 } } } },
  );
  const of = (rule: string) => items.filter((i) => i.ruleId === rule);
  expect(of("leave-soon").map((i) => i.detail).sort()).toEqual(["In 1 minute, at Praxis.", "In 1 minute."]);
  expect(of("birthday-soon")[0].title).toBe("Nora has a birthday in 1 day");
});

test.describe("a family can turn a rule off", () => {
  test("a disabled rule produces nothing", () => {
    const input = signals({
      now: at("2026-08-10T06:00:00+02:00"),
      birthdays: [{ id: "b1", name: "Nora", date: at("2026-08-10T00:00:00+02:00"), daysUntil: 0 }],
    });
    expect(evaluate(input, RULES).some((i) => i.ruleId === "birthday-today")).toBe(true);

    const off = evaluate(input, RULES, {
      ruleState: { "birthday-today": { enabled: false, config: {} } },
    });
    expect(off.some((i) => i.ruleId === "birthday-today")).toBe(false);
  });

  test("no stored state means every rule is on", () => {
    const input = signals({
      now: at("2026-08-10T06:00:00+02:00"),
      birthdays: [{ id: "b1", name: "Nora", date: at("2026-08-10T00:00:00+02:00"), daysUntil: 0 }],
    });
    expect(evaluate(input, RULES, {}).some((i) => i.ruleId === "birthday-today")).toBe(true);
  });

  test("per-family config overrides the rule's default", () => {
    const input = signals({
      now: at("2026-08-10T06:00:00+02:00"),
      birthdays: [{ id: "b1", name: "Femke", date: at("2026-08-24T00:00:00+02:00"), daysUntil: 14 }],
    });
    expect(evaluate(input, RULES).some((i) => i.ruleId === "birthday-soon")).toBe(false);

    const earlier = evaluate(input, RULES, {
      ruleState: { "birthday-soon": { enabled: true, config: { daysAhead: 14 } } },
    });
    expect(earlier.some((i) => i.ruleId === "birthday-soon")).toBe(true);
  });
});

test.describe("every item can be explained and traced", () => {
  test("each carries the rule that raised it", () => {
    const input = signals({
      now: at("2026-08-10T19:00:00+02:00"),
      lessons: [
        { personId: "p1", personName: "Henrik", dayOfWeek: 2, period: 1, subject: "Sport", packList: ["Sportzeug"] },
      ],
    });
    const items = evaluate(input, RULES);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(RULES_BY_ID[item.ruleId], `unknown rule ${item.ruleId}`).toBeTruthy();
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.evidence).toBeTruthy();
    }
  });
});

test.describe("a family without Home Assistant still gets value", () => {
  test("no weather and no home signals is silence, not an error", () => {
    const input = signals({
      now: at("2026-08-10T19:00:00+02:00"),
      lessons: [
        { personId: "p1", personName: "Henrik", dayOfWeek: 2, period: 1, subject: "Sport", packList: ["Sportzeug"] },
      ],
    });
    const items = evaluate(input, RULES);
    expect(items.some((i) => i.ruleId === "pack-the-school-bag")).toBe(true);
    expect(items.some((i) => i.ruleId === "take-an-umbrella")).toBe(false);
    expect(items.some((i) => i.ruleId === "lock-up-before-bed")).toBe(false);
  });

  test("most of the shipped rules need nothing beyond Tiedenwerk's own data", () => {
    const needsIntegration = ["take-an-umbrella", "lock-up-before-bed", "plug-in-reminder", "door-open-long", "low-battery", "unavailable-long"];
    expect(RULES.length).toBe(15);
    expect(RULES.filter((r) => !needsIntegration.includes(r.id)).length).toBe(9);
  });
});

test.describe("shipped rules cannot assume the household's language", () => {
  test("open doors are found by device class, not by English entity ids", () => {
    // Measured against a real installation: matching ids beginning
    // `binary_sensor.door` found ZERO of 944 entities, because the house is
    // named in German — haustur, fenster, terrassentur.
    const input = signals({
      now: at("2026-08-10T22:00:00+02:00"),
      home: {
        states: {
          "binary_sensor.haustur": "on",
          "binary_sensor.terrassenfenster": "off",
          "binary_sensor.bewegung_flur": "on",
        },
        deviceClasses: {
          "binary_sensor.haustur": "door",
          "binary_sensor.terrassenfenster": "window",
          "binary_sensor.bewegung_flur": "motion",
        },
        ...NO_HOME_EXTRAS,
      },
    });

    const item = evaluate(input, RULES).find((i) => i.ruleId === "lock-up-before-bed");
    expect(item, "a German-named open door was not found").toBeTruthy();
    // The motion sensor is on too, and is not a thing you can close.
    expect(item!.evidence).toEqual({ entities: ["binary_sensor.haustur"] });
  });

  test("a family can exclude entities without losing the rule", () => {
    const input = signals({
      now: at("2026-08-10T22:00:00+02:00"),
      home: {
        states: { "binary_sensor.model_y_fahrertur_vorne": "on", "binary_sensor.haustur": "on" },
        deviceClasses: {
          "binary_sensor.model_y_fahrertur_vorne": "door",
          "binary_sensor.haustur": "door",
        },
        ...NO_HOME_EXTRAS,
      },
    });

    const items = evaluate(input, RULES, {
      ruleState: {
        "lock-up-before-bed": {
          enabled: true,
          config: { excludePrefixes: ["binary_sensor.model_y"] },
        },
      },
    });
    const item = items.find((i) => i.ruleId === "lock-up-before-bed");
    expect(item!.evidence).toEqual({ entities: ["binary_sensor.haustur"] });
  });
});

test.describe("one bad rule does not take the board down", () => {
  test("a rule that throws is skipped, the rest still run", () => {
    const exploding = {
      id: "exploding",
      title: "Boom",
      description: "Throws.",
      evaluate: () => {
        throw new Error("boom");
      },
    };
    const input = signals({
      now: at("2026-08-10T06:00:00+02:00"),
      birthdays: [{ id: "b1", name: "Nora", date: at("2026-08-10T00:00:00+02:00"), daysUntil: 0 }],
    });
    const items = evaluate(input, [exploding, ...RULES]);
    expect(items.some((i) => i.ruleId === "birthday-today")).toBe(true);
    expect(items.some((i) => i.ruleId === "exploding")).toBe(false);
  });
});

test.describe("rule ids are a contract", () => {
  test("they are unique and stable-looking", () => {
    const ids = RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      // A family's "off" switch is stored against this string, so it has to be
      // the kind of thing nobody renames casually.
      expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
    }
  });
});

test.describe("a rule can ship switched off", () => {
  const offByDefault = {
    id: "quiet-one",
    title: "Quiet",
    description: "Off until asked for.",
    defaultEnabled: false,
    evaluate: () => [{ key: "quiet-one:1", title: "Hello" }],
  };
  const input = signals();

  test("with no row it raises nothing; a row switching it on does", () => {
    expect(evaluate(input, [offByDefault])).toEqual([]);
    expect(evaluate(input, [offByDefault], { ruleState: { "quiet-one": { enabled: true, config: {} } } })).toHaveLength(1);
    expect(evaluate(input, [offByDefault], { ruleState: { "quiet-one": { enabled: false, config: {} } } })).toEqual([]);
  });
});

test.describe("plug-in reminder", () => {
  const ON = { "plug-in-reminder": { enabled: true, config: {} } };
  const car = (over: Partial<NonNullable<Signals["vehicles"]>[number]> = {}) => ({
    id: "car-1",
    nickname: "Model Y",
    batteryPct: 30,
    pluggedIn: false as boolean | null,
    charging: false,
    ...over,
  });
  const run = (
    vehicles: NonNullable<Signals["vehicles"]>,
    now = "2026-12-07T20:30:00+01:00",
    state: Record<string, { enabled: boolean; config: Record<string, unknown> }> = ON,
  ) =>
    evaluate(signals({ now: at(now), vehicles }), RULES, { ruleState: state }).filter(
      (i) => i.ruleId === "plug-in-reminder",
    );

  test("is off by default, and its defaults are 20:00 and below 50 %", () => {
    const rule = RULES_BY_ID["plug-in-reminder"];
    expect(rule.defaultEnabled).toBe(false);
    expect(rule.defaultConfig).toEqual({ afterHour: 20, belowPercent: 50 });
    expect(rule.contexts).toEqual(["evening", "quiet"]);
    expect(rule.sensitive?.keepParams).toEqual(["level"]);
    expect(rule.settings?.map((s) => [s.key, s.kind, s.min, s.max])).toEqual([
      ["afterHour", "hour", 17, 23],
      ["belowPercent", "percent", 5, 95],
    ]);
    expect(run([car()], undefined, {})).toEqual([]);
  });

  test("an unplugged car below the level at 20:30 is one item, keyed on the day and the car", () => {
    const items = run([car()]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: "plug-in-reminder:2026-12-07:car-1",
      messageKey: "plug-in-reminder",
      params: { name: "Model Y", level: 30 },
      subjectType: "vehicle",
      subjectId: "car-1",
    });
  });

  test("silent before the hour, at or above the level, and whenever a reading is unknown", () => {
    expect(run([car()], "2026-12-07T19:59:00+01:00")).toEqual([]);
    expect(run([car({ batteryPct: 60 })])).toEqual([]);
    expect(run([car({ batteryPct: 50 })])).toEqual([]);
    expect(run([car({ batteryPct: null })])).toEqual([]);
    expect(run([car({ pluggedIn: null })])).toEqual([]);
    expect(run([car({ pluggedIn: true })])).toEqual([]);
    expect(run([car({ charging: true })])).toEqual([]);
    expect(evaluate(signals({ now: at("2026-12-07T20:30:00+01:00") }), RULES, { ruleState: ON })
      .filter((i) => i.ruleId === "plug-in-reminder")).toEqual([]);
  });

  test("the family's own level and hour", () => {
    const higher = { "plug-in-reminder": { enabled: true, config: { belowPercent: 70 } } };
    expect(run([car({ batteryPct: 60 })], undefined, higher)).toHaveLength(1);
    const later = { "plug-in-reminder": { enabled: true, config: { afterHour: 21 } } };
    expect(run([car()], undefined, later)).toEqual([]);
    expect(run([car()], "2026-12-07T21:00:00+01:00", later)).toHaveLength(1);
  });

  test("two unplugged cars are two items", () => {
    const items = run([car(), car({ id: "car-2", nickname: "Zoe", batteryPct: 12 })]);
    expect(items.map((i) => i.key).sort()).toEqual([
      "plug-in-reminder:2026-12-07:car-1",
      "plug-in-reminder:2026-12-07:car-2",
    ]);
  });
});

test.describe("slow hints: door open, low battery, unavailable", () => {
  const NOW = "2026-12-08T12:00:00+01:00";
  const minutesAgo = (m: number) => new Date(at(NOW).getTime() - m * 60000).toISOString();
  const home = (over: Partial<NonNullable<Signals["home"]>>): NonNullable<Signals["home"]> => ({
    states: {}, deviceClasses: {}, ...NO_HOME_EXTRAS, ...over,
  });
  const run = (
    id: string,
    h: Signals["home"],
    config: Record<string, unknown> = {},
    enabled = true,
  ) =>
    evaluate(signals({ now: at(NOW), home: h }), RULES, {
      ruleState: { [id]: { enabled, config } },
    }).filter((i) => i.ruleId === id);

  test("all three are off by default, with the brief's defaults, choices and redaction", () => {
    for (const id of ["door-open-long", "low-battery", "unavailable-long"]) {
      const rule = RULES_BY_ID[id];
      expect(rule.defaultEnabled, id).toBe(false);
      expect(rule.sensitive?.keepParams, id).toEqual(["count"]);
    }
    expect(RULES_BY_ID["door-open-long"].defaultConfig).toEqual({ minutes: 30 });
    expect(RULES_BY_ID["low-battery"].defaultConfig).toEqual({ belowPercent: 20 });
    expect(RULES_BY_ID["unavailable-long"].defaultConfig).toEqual({ days: 1 });
    expect(RULES_BY_ID["door-open-long"].settings).toEqual([{ key: "minutes", kind: "minutes", min: 10, max: 120, step: 10 }]);
    expect(RULES_BY_ID["low-battery"].settings).toEqual([{ key: "belowPercent", kind: "percent", min: 5, max: 50 }]);
    expect(RULES_BY_ID["unavailable-long"].settings).toEqual([{ key: "days", kind: "days", min: 1, max: 7 }]);
    const all = home({
      states: { "binary_sensor.d": "on" }, deviceClasses: { "binary_sensor.d": "door" },
      lastChanged: { "binary_sensor.d": minutesAgo(600) },
      batteries: { "sensor.b": 3 }, unavailable: { "light.x": minutesAgo(5000) },
    });
    for (const id of ["door-open-long", "low-battery", "unavailable-long"]) {
      expect(evaluate(signals({ now: at(NOW), home: all }), RULES, { ruleState: {} }).filter((i) => i.ruleId === id), id).toEqual([]);
      expect(run(id, all), id).toHaveLength(1);
    }
  });

  test("all three are silent when Home Assistant gave no reading", () => {
    for (const id of ["door-open-long", "low-battery", "unavailable-long"]) expect(run(id, undefined), id).toEqual([]);
  });

  test("door-open-long fires at the threshold and not a minute before", () => {
    const door = (m: number | null, extra: Partial<NonNullable<Signals["home"]>> = {}) =>
      home({
        states: { "binary_sensor.haustur": "on" },
        deviceClasses: { "binary_sensor.haustur": "door" },
        lastChanged: m === null ? {} : { "binary_sensor.haustur": minutesAgo(m) },
        ...extra,
      });
    expect(run("door-open-long", door(30))).toHaveLength(1);
    expect(run("door-open-long", door(29))).toEqual([]);
    expect(run("door-open-long", door(60), { minutes: 90 })).toEqual([]);
    expect(run("door-open-long", door(90), { minutes: 90 })).toHaveLength(1);
    // Missing, future and unreadable times are silence.
    expect(run("door-open-long", door(null))).toEqual([]);
    expect(run("door-open-long", door(-5))).toEqual([]);
    expect(run("door-open-long", door(0, { lastChanged: { "binary_sensor.haustur": "not a date" } }))).toEqual([]);
    // Closed, and classes that are not doors, windows or garage doors.
    expect(run("door-open-long", door(60, { states: { "binary_sensor.haustur": "off" } }))).toEqual([]);
    expect(run("door-open-long", door(60, { deviceClasses: { "binary_sensor.haustur": "motion" } }))).toEqual([]);
    expect(run("door-open-long", door(60, { deviceClasses: { "binary_sensor.haustur": "opening" } }))).toEqual([]);
    expect(run("door-open-long", door(60, { deviceClasses: { "binary_sensor.haustur": "garage_door" } }))).toHaveLength(1);
    expect(run("door-open-long", door(60, { deviceClasses: { "binary_sensor.haustur": "window" } }))).toHaveLength(1);
  });

  test("door-open-long is one item keyed on the day and the doors, with evidence of names and numbers only", () => {
    const h = home({
      states: { "binary_sensor.b": "on", "binary_sensor.a": "on" },
      deviceClasses: { "binary_sensor.a": "door", "binary_sensor.b": "window" },
      lastChanged: { "binary_sensor.a": minutesAgo(45), "binary_sensor.b": minutesAgo(100) },
    });
    const [item] = run("door-open-long", h);
    expect(item.key).toMatch(/^door-open-long:2026-12-08:[0-9a-z]+$/);
    expect(item.params).toMatchObject({ count: 2 });
    expect(item.evidence).toEqual({ entities: ["binary_sensor.a", "binary_sensor.b"], minutes: 30 });
    const one = run("door-open-long", { ...h, states: { "binary_sensor.a": "on" } })[0];
    expect(one.key).not.toBe(item.key);
    expect(run("door-open-long", h)[0].key).toBe(item.key);
  });

  test("low-battery fires below the level, once a day", () => {
    const b = (pct: number) => home({ batteries: { "sensor.door_battery": pct } });
    expect(run("low-battery", b(19))).toHaveLength(1);
    expect(run("low-battery", b(20))).toEqual([]);
    expect(run("low-battery", b(24), { belowPercent: 25 })).toHaveLength(1);
    expect(run("low-battery", b(25), { belowPercent: 25 })).toEqual([]);
    const two = run("low-battery", home({ batteries: { "sensor.a": 5, "sensor.b": 10, "sensor.c": 90 } }));
    expect(two).toHaveLength(1);
    expect(two[0].key).toBe("low-battery:2026-12-08");
    expect(two[0].params).toMatchObject({ count: 2 });
    expect(two[0].evidence).toEqual({ entities: ["sensor.a", "sensor.b"], belowPercent: 20 });
  });

  test("unavailable-long fires at the number of days and not a day short", () => {
    const u = (m: number | null) => home({ unavailable: m === null ? {} : { "light.hall": minutesAgo(m) } });
    expect(run("unavailable-long", u(24 * 60))).toHaveLength(1);
    expect(run("unavailable-long", u(24 * 60 - 1))).toEqual([]);
    expect(run("unavailable-long", u(2 * 24 * 60 - 1), { days: 2 })).toEqual([]);
    expect(run("unavailable-long", u(2 * 24 * 60), { days: 2 })).toHaveLength(1);
    expect(run("unavailable-long", u(null))).toEqual([]);
    expect(run("unavailable-long", u(-60))).toEqual([]);
    expect(run("unavailable-long", home({ unavailable: { "light.hall": "garbage" } }))).toEqual([]);
    const [item] = run("unavailable-long", u(3 * 24 * 60));
    expect(item.key).toBe("unavailable-long:2026-12-08");
    expect(item.evidence).toEqual({ entities: ["light.hall"], days: 1 });
  });
});
