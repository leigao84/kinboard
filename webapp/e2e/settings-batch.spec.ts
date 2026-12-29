import { test, expect } from "@playwright/test";
import { readSettingTogether } from "../src/lib/settings-batch";

/**
 * When the settings read together go out (#908, src/lib/settings-batch.ts):
 * a first read at the end of the step that asked for it, not after a timer
 * that a page busy drawing keeps waiting; one read again after a moment, so
 * that polls and retries on timers of their own stay one request.
 */

const FAMILY = "fam-settings-batch";
let asked: string[][];
let down: boolean;
const db = {
  from: () => ({ select: () => ({ eq: () => ({ in: async (_column: string, keys: string[]) => {
    asked.push(keys);
    return down ? { data: null, error: new Error("down") } : { data: keys.map((key) => ({ key, value: `${key}!` })), error: null };
  } }) }) }),
} as unknown as Parameters<typeof readSettingTogether>[0];
const again = async (key: string) => {
  await new Promise((r) => setTimeout(r, 20));
  return read(key);
};
const read = (key: string) => readSettingTogether<string>(db, FAMILY, key, "default");

test.beforeEach(() => {
  asked = [];
  down = false;
});

test("settings read for the first time in one step are one request, sent before any timer runs", async () => {
  let askedAtFirstTimer = -1;
  const timer = new Promise<void>((resolve) => setTimeout(() => { askedAtFirstTimer = asked.length; resolve(); }, 0));
  expect(await Promise.all([read("week_start"), read("theme")])).toEqual(["week_start!", "theme!"]);
  await timer;
  expect(asked).toEqual([["week_start", "theme"]]);
  expect(askedAtFirstTimer).toBe(1);
});

test("settings read again, each on a timer of its own, are one request, after a failure too", async () => {
  await Promise.all([read("first_day"), read("font")]);
  asked = [];
  expect(await Promise.all([again("first_day"), again("font")])).toEqual(["first_day!", "font!"]);
  expect(asked).toEqual([["first_day", "font"]]);

  down = true;
  const failed = await Promise.allSettled([again("first_day"), again("font")]);
  expect(failed.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  down = false;
  asked = [];
  expect(await Promise.all([again("first_day"), again("font")])).toEqual(["first_day!", "font!"]);
  expect(asked).toEqual([["first_day", "font"]]);
});

test("a first read takes along what is being collected, and nothing is asked for twice", async () => {
  await read("units");
  asked = [];
  expect(await Promise.all([read("units"), read("country")])).toEqual(["units!", "country!"]);
  await new Promise((r) => setTimeout(r, 30));
  expect(asked).toEqual([["units", "country"]]);
});
