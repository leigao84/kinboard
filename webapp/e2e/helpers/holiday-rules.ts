import { test } from "@playwright/test";
import { COUNTRY_FILES } from "../../src/lib/holidays/country-files";
import { OFFERED_COUNTRIES } from "../../src/lib/holidays/region";
import { loadHolidayRules } from "../../src/lib/holidays/rules";

/**
 * The app loads a country's holiday rules with `import()` of a JSON file, when
 * they are needed. The bundler does that; the runner's Node refuses it. So
 * here the same files are read with `require`.
 */
export function countryFilesFromDisk(): void {
  const files = COUNTRY_FILES as Record<string, () => Promise<unknown>>;
  for (const country of OFFERED_COUNTRIES) {
    files[country] = async () => require(`../../src/lib/holidays/data/countries/${country}.json`);
  }
}

/** For a spec that computes holidays at once: every country's rules are there before its first test. */
export function withHolidayRules(): void {
  test.beforeAll(async () => {
    countryFilesFromDisk();
    await Promise.all(OFFERED_COUNTRIES.map(loadHolidayRules));
  });
}
