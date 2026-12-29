import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  OFFERED_COUNTRIES,
  countryForTimeZone,
  hasOpenHolidays,
  isOfferedRegion,
  parseRegionSetting,
  regionCode,
  resolveRegion,
  subdivisionsOf,
} from "../src/lib/holidays/region";
import { SUPPORTED_LOCALES } from "../src/i18n/locales";

/**
 * RFC-014 §4.1/§4.3/§4.6: the bundled holiday data is exactly what the pinned
 * date-holidays generates, and the region model reads it.
 *
 * The generator is loaded with a dynamic import(), not a static one: Playwright
 * 1.59.1 loads this .ts file through its CommonJS require() hook, and that hook
 * force-transforms any nested .mjs it reaches to CommonJS while Node still
 * evaluates the file as a real ES module (the .mjs extension is unconditionally
 * ESM to Node) -- the transform's injected `exports.x = ...` then throws
 * "exports is not defined in ES module scope". A dynamic import() goes through
 * Node's native loader directly and is unaffected. Reproduced independently of
 * this repo's generator with a two-line .mjs using only `import.meta.url`.
 */
const generatorModule = import("../scripts/generate-holidays-data.mjs");

test("the committed holiday data is what the pinned date-holidays generates", async () => {
  const { buildHolidayData, generatedFiles, COUNTRIES_DIR } = await generatorModule;
  const built = buildHolidayData();
  const files = generatedFiles(built) as Map<string, string>;
  for (const [path, wanted] of files) expect(readFileSync(path, "utf8"), path).toBe(wanted);
  expect(readdirSync(COUNTRIES_DIR).map((file) => join(COUNTRIES_DIR, file)).filter((path) => !files.has(path))).toEqual([]);

  // A country's file alone says exactly what the rules of all countries together say.
  type Rules = { holidays: object; names: object };
  const Parser = (await import("date-holidays-parser")).default;
  const says = (data: Rules, country: string, state: string | null, language: string) => {
    const languages = [language, "en"];
    const parser = state ? new Parser(data, country, state, { languages }) : new Parser(data, country, { languages });
    parser.setTimezone(undefined);
    const days = [2026, 2027].flatMap((year) => parser.getHolidays(year).map((h) => [h.date, h.name, h.type, h.rule, h.substitute]));
    return JSON.stringify([days, parser.getStates(country, language)]);
  };
  for (const country of OFFERED_COUNTRIES) {
    const own = JSON.parse(built.countryJson[country]) as Rules;
    for (const state of [null, ...subdivisionsOf(country)]) {
      for (const language of SUPPORTED_LOCALES) {
        expect(says(own, country, state, language), `${country} ${state ?? ""} ${language}`).toBe(says(built.all, country, state, language));
      }
    }
  }
});

/** lib/holidays with nothing loaded yet: an earlier spec in this worker may have loaded every country. */
function freshHolidays() {
  for (const id of Object.keys(require.cache)) {
    if (/\/src\/lib\/holidays\/|\/helpers\/holiday-rules/.test(id)) delete require.cache[id];
  }
  (require("./helpers/holiday-rules") as typeof import("./helpers/holiday-rules")).countryFilesFromDisk();
  return {
    ...(require("../src/lib/holidays") as typeof import("../src/lib/holidays")),
    ...(require("../src/lib/holidays/rules") as typeof import("../src/lib/holidays/rules")),
    files: (require("../src/lib/holidays/country-files") as typeof import("../src/lib/holidays/country-files")).COUNTRY_FILES as Record<
      string,
      () => Promise<unknown>
    >,
  };
}

test("a family loads its own country's rules, and no other's", async () => {
  const { getHolidays, holidayRules, holidayRulesState, loadHolidayRules } = freshHolidays();
  expect(holidayRulesState("DE")).toBe("missing");
  // Not loaded is not "no holidays": that would call a day off a school day.
  expect(() => getHolidays("DE-NI", 2026)).toThrow("not loaded");
  await loadHolidayRules("DE-NI");
  expect(getHolidays("DE-NI", 2026).length).toBeGreaterThan(5);
  expect(Object.keys(holidayRules("DE").data.holidays)).toEqual(["DE"]);
  expect(holidayRulesState("AT")).toBe("missing");
  // Spain's Canary Islands borrow a list; it comes with Spain's.
  await loadHolidayRules("ES-CN");
  expect(getHolidays("ES-CN", 2026).length).toBeGreaterThan(5);
  // Nothing to load, nothing to fail.
  await loadHolidayRules(null);
  await loadHolidayRules("JP");
});

test("rules that cannot be loaded are said to have failed, and load at the next attempt", async () => {
  const { files, holidayRulesState, loadHolidayRules } = freshHolidays();
  const working = files.NL;
  files.NL = async () => {
    throw new Error("offline");
  };
  await expect(loadHolidayRules("NL")).rejects.toThrow("offline");
  expect(holidayRulesState("NL")).toBe("failed");
  files.NL = working;
  await loadHolidayRules("NL");
  expect(holidayRulesState("NL")).toBe("ready");
});

test("the data carries no build date, so regenerating it tomorrow changes nothing", async () => {
  const { COUNTRIES_DIR } = await generatorModule;
  const data = JSON.parse(readFileSync(join(COUNTRIES_DIR, "DE.json"), "utf8"));
  expect(data.version).toBeUndefined();
  expect(Object.keys(data)).toEqual(expect.arrayContaining(["holidays", "names"]));
});

test("the 38 offered countries, and only those, are offered (RFC-014 §4.3)", async () => {
  const { OFFERED_COUNTRIES: GENERATOR_COUNTRIES } = await generatorModule;
  expect([...OFFERED_COUNTRIES]).toEqual([...GENERATOR_COUNTRIES].sort());
  expect(OFFERED_COUNTRIES).toHaveLength(38);
  for (const c of ["AT", "CH", "DE", "FR", "GB", "NL", "US"]) expect(OFFERED_COUNTRIES).toContain(c);
  // Data the subdivisions borrow (ES-CN reads IC) is bundled but not offered.
  expect(OFFERED_COUNTRIES).not.toContain("IC");
});

test("regions are state or canton level, with ISO codes", () => {
  expect(subdivisionsOf("DE")).toHaveLength(16);
  expect(subdivisionsOf("AT")).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  expect(subdivisionsOf("CH")).toHaveLength(26);
  expect(subdivisionsOf("GB")).toContain("SCT");
  // NL's date-holidays "states" change no day in 2026-2035: no state picker.
  expect(subdivisionsOf("NL")).toEqual([]);
  expect(resolveRegion("AT-9")).toEqual({ code: "AT-9", country: "AT", state: "9" });
  expect(resolveRegion("CH-ZH")).toEqual({ code: "CH-ZH", country: "CH", state: "ZH" });
  expect(resolveRegion("NL")).toEqual({ code: "NL", country: "NL", state: null });
  // Sub-regions are a documented gap, not offered.
  expect(resolveRegion("DE-BY-A")).toBeNull();
  expect(resolveRegion("DE-XX")).toBeNull();
  expect(resolveRegion("JP")).toBeNull();
  expect(regionCode("AT", "9")).toBe("AT-9");
  expect(regionCode("NL", null)).toBe("NL");
});

test("#319's five codes are accepted as aliases for what they meant", () => {
  expect(resolveRegion("de")?.code).toBe("DE-NI");
  expect(resolveRegion("uk")?.code).toBe("GB-ENG");
  expect(resolveRegion("us")?.code).toBe("US");
  expect(resolveRegion("nl")?.code).toBe("NL");
  expect(resolveRegion("fr")?.code).toBe("FR");
  expect(isOfferedRegion("de")).toBe(true);
  expect(isOfferedRegion(42)).toBe(false);
});

test("the setting is validated, and a bad code reads as no region", () => {
  expect(parseRegionSetting({ code: "DE-BY", chosen: true })).toEqual({ code: "DE-BY", chosen: true });
  expect(parseRegionSetting({ code: null, chosen: false })).toEqual({ code: null, chosen: false });
  expect(parseRegionSetting({ code: "XX-1", chosen: true })).toEqual({ code: null, chosen: false });
  expect(parseRegionSetting(null)).toBeNull();
  expect(parseRegionSetting("DE-NI")).toBeNull();
});

test("OpenHolidays covers every offered country except the two Tiedenwerk listed by hand", () => {
  expect(hasOpenHolidays("DE")).toBe(true);
  expect(hasOpenHolidays("NL")).toBe(true);
  expect(hasOpenHolidays("GB")).toBe(false);
  expect(hasOpenHolidays("US")).toBe(false);
  expect(hasOpenHolidays("JP")).toBe(false);
  expect(OFFERED_COUNTRIES.filter(hasOpenHolidays)).toHaveLength(36);
});

test("a timezone suggests a country, never the language", () => {
  expect(countryForTimeZone("Europe/Vienna")).toBe("AT");
  expect(countryForTimeZone("Europe/Zurich")).toBe("CH");
  expect(countryForTimeZone("Europe/Berlin")).toBe("DE");
  expect(countryForTimeZone("Europe/London")).toBe("GB");
  expect(countryForTimeZone("America/Chicago")).toBe("US");
  expect(countryForTimeZone("Asia/Tokyo")).toBeNull();
  expect(countryForTimeZone(null)).toBeNull();
});
