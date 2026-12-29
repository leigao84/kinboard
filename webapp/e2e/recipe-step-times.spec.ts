import { expect, test } from "@playwright/test";
import { MAX_STEP_SECONDS, stepTimerLabel, stepTimes } from "../src/lib/recipe-step-times";
import { MAX_TIMER_LABEL, MAX_TIMER_SECONDS } from "../src/lib/timers";

/** Which times cooking mode finds in a step, to offer a timer for each. */
const MIN = 60;
const H = 3600;

const FOUND: [string, number[]][] = [
  ["Die Nudeln 8 Minuten kochen.", [8 * MIN]],
  ["Zugedeckt 20–25 Min. köcheln lassen", [20 * MIN]],
  ["ca. 20 bis 25 Minuten backen", [20 * MIN]],
  ["1 1/2 Stunden schmoren", [1.5 * H]],
  ["1½ Std. ruhen lassen", [1.5 * H]],
  ["1,5 Stunden bei 180 °C", [1.5 * H]],
  ["½ Stunde ziehen lassen", [H / 2]],
  ["1 Stunde und 20 Minuten im Ofen", [80 * MIN]],
  ["1 Stunde ruhen und 20 Minuten backen", [H, 20 * MIN]],
  ["Eine halbe Stunde kühl stellen, dann eine Stunde gehen lassen", [H / 2, H]],
  ["Dreiviertelstunde backen, eine Viertelstunde ruhen", [45 * MIN, 15 * MIN]],
  ["30 Sekunden mixen, nach 1 Min. 30 Sek. wenden", [30, 90]],
  ["Je Seite 3 Minuten braten, dann nochmal 3 Minuten", [3 * MIN]],
  ["Bake for 10-12 minutes, then rest 5 mins", [10 * MIN, 5 * MIN]],
  ["Simmer 1 hour and 15 minutes; after half an hour, stir", [75 * MIN, H / 2]],
  ["Let the 10-minute dough rest", [10 * MIN]],
  ["Cuire 1 h 30 à 180 °C, puis 10 à 15 minutes", [90 * MIN, 10 * MIN]],
  ["Cuire 1h30.", [90 * MIN]],
  ["Laisser reposer une demi-heure", [H / 2]],
  ["煮10分钟，再焖1小时30分", [10 * MIN, 90 * MIN]],
  ["冷藏半小时", [H / 2]],
  // Minutes and halves after a written-out hour.
  ["Cuire 1 heure 30 à 180 °C", [90 * MIN]],
  ["Cuire une heure 30.", [90 * MIN]],
  ["Bake for 1 hour 30", [90 * MIN]],
  ["1 Std. 30 backen", [90 * MIN]],
  ["1 heure et demie", [90 * MIN]],
  ["une heure et demie", [90 * MIN]],
  ["2 heures et demie", [150 * MIN]],
  ["1 heure et quart", [75 * MIN]],
  ["1 minute et demie", [90]],
  ["1 hour and a half", [90 * MIN]],
  ["an hour and a half", [90 * MIN]],
  ["2 and a half hours, or one and a half hours", [150 * MIN, 90 * MIN]],
  ["Eine Stunde und 20 Minuten", [80 * MIN]],
  ["une heure et 20 minutes", [80 * MIN]],
  ["an hour and half an hour", [90 * MIN]],
  ["1 hour 20-25 minutes", [80 * MIN]],
  ["1h30min, 5 min 30 s", [90 * MIN, 330]],
  ["1 heure 30 à 2 heures", [90 * MIN, 2 * H]],
  ["1 à 2 heures et demie", [H]],
  ["1:15 Stunden", [75 * MIN]],
  ["1:30 Minuten", [90]],
  ["three quarters of an hour", [45 * MIN]],
  ["trois quarts d’heure", [45 * MIN]],
  ["3/4 of an hour", [45 * MIN]],
  ["half a minute", [30]],
  ["eine halbe Minute", [30]],
  ["anderthalb Minuten", [90]],
  ["10～15分钟", [10 * MIN]],
  ["炖1个半小时", [90 * MIN]],
  ["1小时半", [90 * MIN]],
  ["1小时零5分", [65 * MIN]],
  // A number after the hour that is not its minutes.
  ["Mijoter 1 heure 30 g de beurre", [H]],
  ["After 1 hour 12 oz of cheese", [H]],
  ["After 1 hour 10 ounces of milk", [H]],
  ["Nach 1 Stunde 50 Milliliter Wasser zugeben", [H]],
  ["Nach 1 Stunde 10 Esslöffel Wasser zugeben", [H]],
  ["Après 1 heure 10 cuillères de lait", [H]],
  ["Simmer 1 hour and a half cup of milk", [H]],
  ["Am nächsten Tag 20 Minuten backen", [20 * MIN]],
  ["Laisser 1 heure. 30 minutes plus tard, servir", [H, 30 * MIN]],
];
for (const [text, seconds] of FOUND) test(`"${text}"`, () => expect(stepTimes(text)).toEqual(seconds));

const NOT_A_TIME = [
  "Bei 180 °C Umluft backen",
  "2 Minutensteaks anbraten",
  "4 Eier und 200 g Mehl mischen",
  "3 Handvoll Spinat, 1/2 TL Salz",
  "Um 18 Uhr servieren",
  "0 Minuten",
  "99 Stunden",
  // Only a part of these can be read, so none of it is.
  "zwei Stunden und 20 Minuten",
  "two hours 15 minutes",
  "2 days and 4 hours",
  "两小时30分",
  "两个半小时",
  "a third of an hour",
  "twenty-one and a half minutes",
  "3分之1杯糖，牛排7分熟",
  "a 1930s recipe",
  "",
];
for (const text of NOT_A_TIME) test(`no time in "${text}"`, () => expect(stepTimes(text)).toEqual([]));

test("not more buttons than a step can carry, and quick on any text", () => {
  expect(stepTimes("1 min 2 min, 3 min, 4 min, 5 min, 6 min")).toHaveLength(4);
  const started = Date.now();
  stepTimes(`1${" ".repeat(50_000)}x ${"1-".repeat(20_000)} ${"9".repeat(20_000)}`);
  expect(Date.now() - started).toBeLessThan(2_000);
});

test("the limits are the timers' own", () => {
  expect(MAX_STEP_SECONDS).toBe(MAX_TIMER_SECONDS);
  expect(stepTimerLabel("Schritt 3", "Lasagne", MAX_TIMER_LABEL)).toBe("Schritt 3 · Lasagne");
  const long = stepTimerLabel("Schritt 3", "Sehr lange Lasagne ".repeat(9), MAX_TIMER_LABEL);
  expect([...long].length).toBeLessThanOrEqual(MAX_TIMER_LABEL);
  expect(long).toMatch(/^Schritt 3 · Sehr lange.*…$/);
});
