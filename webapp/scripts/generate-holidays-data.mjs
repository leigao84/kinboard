#!/usr/bin/env node
// Generates webapp/src/lib/holidays/data/{countries/*.json,offered.json,LICENSE}
// and webapp/src/lib/holidays/country-files.ts
// from the pinned date-holidays package (RFC-014 §4.1, §4.3).
//
//   node scripts/generate-holidays-data.mjs           write the files
//   node scripts/generate-holidays-data.mjs --check   exit 1 if they are stale
//
// It uses date-holidays' own builder (scripts/holidays2json.cjs) in-process
// and calls build() only. Never save(): it writes into node_modules. Never
// --min: it rewrites date-holidays-parser's source files in node_modules
// (prepin), which a clean `npm ci` would not reproduce.

import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = join(here, "..", "src", "lib", "holidays", "data");
export const COUNTRIES_DIR = join(DATA_DIR, "countries");

/**
 * RFC-014 §4.3: every country date-holidays covers that either has school
 * holidays in OpenHolidays (its /Countries list, read 2026-10-02) or had a
 * hand-written list in Tiedenwerk (GB, US). Change it only with the RFC.
 */
export const OFFERED_COUNTRIES = Object.freeze([
  "AD", "AL", "AT", "BE", "BG", "BR", "BY", "CH", "CZ", "DE", "EE", "ES", "FR",
  "GB", "HR", "HU", "IE", "IT", "LI", "LT", "LU", "LV", "MC", "MD", "MT", "MX",
  "NL", "PL", "PT", "RO", "RS", "SE", "SI", "SK", "SM", "US", "VA", "ZA",
]);

/**
 * Offered because Tiedenwerk listed them by hand before RFC-014, not because
 * OpenHolidays has their school holidays: it has none for these two.
 */
const HAND_WRITTEN_ONLY = Object.freeze(["GB", "US"]);

/** A zone two offered countries both list, settled by where the zone's city is. */
const ZONE_OWNER = Object.freeze({
  "Europe/Zurich": "CH",
  "Europe/Belgrade": "RS",
  "Europe/Rome": "IT",
});

/** A subdivision is offered only if it changes a day somewhere in these years. */
const PROBE_YEARS = Array.from({ length: 10 }, (_, i) => 2026 + i);

const DANGLING = /unknown path for _days: holidays\.([A-Z]+)\.days/;

function packageDir() {
  return dirname(require.resolve("date-holidays/package.json"));
}

function build(pick) {
  const Holidays2json = require(join(packageDir(), "scripts", "holidays2json.cjs"));
  const out = new Holidays2json({ pick: [...pick].sort() }).getList().build().holidays;
  // build() stamps today's date here, which would make every regeneration differ.
  delete out.version;
  // js-yaml's default schema turns ISO-looking date scalars (e.g. an `active`
  // rule's `to: 2006-01-17`) into Date objects. The committed JSON is
  // the only thing the real adapter ever reads, and JSON.parse never produces a
  // Date -- so round-trip here too. Without it, date-holidays-parser's toDate()
  // is handed Date.prototype.toString() output (it only accepts a string
  // starting with the 4-digit year) and throws constructing MX/BR/etc.
  return JSON.parse(JSON.stringify(out));
}

function makeParser(Holidays, data, country, state) {
  const hd = state
    ? new Holidays(data, country, state, { languages: ["en"] })
    : new Holidays(data, country, { languages: ["en"] });
  hd.setTimezone(undefined);
  return hd;
}

function signature(hd) {
  return PROBE_YEARS.flatMap((y) => hd.getHolidays(y).map((h) => `${h.date}|${h.type}|${h.name}`)).join("\n");
}

/** The countries whose days `country` borrows, itself included. */
function withBorrowed(Holidays, data, country) {
  const need = new Set([country]);
  const states = [null, ...Object.keys(new Holidays(data).getStates(country) ?? {})];
  for (;;) {
    const part = { ...data, holidays: Object.fromEntries([...need].map((c) => [c, data.holidays[c]])) };
    const missing = new Set();
    for (const state of states) {
      try {
        makeParser(Holidays, part, country, state).getHolidays(2026);
      } catch (err) {
        const m = DANGLING.exec(String(err && err.message));
        if (!m || need.has(m[1])) throw err;
        missing.add(m[1]);
      }
    }
    if (missing.size === 0) return [...need].sort();
    for (const c of missing) need.add(c);
  }
}

/** The shared names a country's rules point to (`_name`), by key. */
function namesUsed(node, out = new Set()) {
  if (!node || typeof node !== "object") return out;
  for (const [key, value] of Object.entries(node)) {
    if (key === "_name") out.add(value);
    else namesUsed(value, out);
  }
  return out;
}

/** The languages the app is shown in: it has a catalogue for each. */
const APP_LANGUAGES = readdirSync(join(here, "..", "messages"))
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.slice(0, -".json".length));

/** One country's file: its own rules, what they borrow, and the names they use, in the app's languages and the country's own. */
function countryFile(Holidays, data, country) {
  const holidays = Object.fromEntries(withBorrowed(Holidays, data, country).map((c) => [c, data.holidays[c]]));
  const used = namesUsed(holidays);
  const languages = new Set([...APP_LANGUAGES, ...Object.values(holidays).flatMap((c) => c.langs ?? [])]);
  const names = {};
  for (const [key, entry] of Object.entries(data.names)) {
    // The parser itself appends the word for a substitute day.
    if (!used.has(key) && key !== "substitutes") continue;
    const kept = Object.entries(entry.name).filter(([language]) => languages.has(language));
    names[key] = kept.length > 0 ? { ...entry, name: Object.fromEntries(kept) } : entry;
  }
  return JSON.stringify({ holidays, names }) + "\n";
}

/** A literal import() per country, so each file is a chunk of its own. */
function countryFilesModule() {
  const lines = OFFERED_COUNTRIES.map((c) => `  ${c}: () => import("./data/countries/${c}.json").then((m) => m.default),`);
  return `// Written by scripts/generate-holidays-data.mjs. Do not edit.
import type { HolidayData } from "date-holidays-parser";

/** Each offered country's holiday rules, a file of its own that is loaded when the country is asked for. */
export const COUNTRY_FILES: Readonly<Record<string, () => Promise<HolidayData>>> = {
${lines.join("\n")}
};
`;
}

export function buildHolidayData() {
  const Holidays = require("date-holidays-parser").default;

  // Some subdivisions borrow another country's days: ES-CN reads IC, and the
  // French overseas departments read YT, MQ, GP, GF, RE, MF and BL. Picking
  // only the offered countries leaves those references dangling, so the
  // countries they name are added to the data -- as data, not as offered
  // countries -- until every offered country and subdivision constructs.
  const pick = new Set(OFFERED_COUNTRIES);
  let data;
  for (;;) {
    data = build(pick);
    const missing = new Set();
    for (const country of OFFERED_COUNTRIES) {
      if (!data.holidays[country]) throw new Error(`date-holidays has no data for offered country ${country}`);
      const states = Object.keys(new Holidays(data).getStates(country) ?? {});
      for (const state of [null, ...states]) {
        try {
          makeParser(Holidays, data, country, state).getHolidays(2026);
        } catch (err) {
          const m = DANGLING.exec(String(err && err.message));
          if (!m) throw err;
          missing.add(m[1]);
        }
      }
    }
    if (missing.size === 0) break;
    for (const c of missing) {
      if (pick.has(c)) throw new Error(`date-holidays: ${c} is picked but still unresolved`);
      pick.add(c);
    }
  }

  const base = new Holidays(data);
  const countries = {};
  for (const country of OFFERED_COUNTRIES) {
    const whole = makeParser(Holidays, data, country, null);
    const wholeSignature = signature(whole);
    const subdivisions = Object.keys(base.getStates(country) ?? {}).filter(
      (state) => signature(makeParser(Holidays, data, country, state)) !== wholeSignature,
    );
    const zones = whole.getTimezones().filter((zone) => (ZONE_OWNER[zone] ?? country) === country);
    countries[country] = { zones, subdivisions, openHolidays: !HAND_WRITTEN_ONLY.includes(country) };
  }

  return {
    /** Everything in one: only for the specs, which compare the parts with it. */
    all: data,
    countryJson: Object.fromEntries(OFFERED_COUNTRIES.map((c) => [c, countryFile(Holidays, data, c)])),
    countryFiles: countryFilesModule(),
    offeredJson: JSON.stringify({ countries }, null, 2) + "\n",
    license: readFileSync(join(packageDir(), "LICENSE"), "utf8"),
  };
}

/** Every generated file: its path and what it must hold. */
export function generatedFiles(built) {
  return new Map([
    ...Object.entries(built.countryJson).map(([c, json]) => [join(COUNTRIES_DIR, `${c}.json`), json]),
    [join(DATA_DIR, "offered.json"), built.offeredJson],
    [join(DATA_DIR, "LICENSE"), built.license],
    [join(DATA_DIR, "..", "country-files.ts"), built.countryFiles],
  ]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = generatedFiles(buildHolidayData());
  const check = process.argv.includes("--check");
  let stale = false;
  mkdirSync(COUNTRIES_DIR, { recursive: true });
  for (const [path, wanted] of files) {
    if (check) {
      let current = null;
      try {
        current = readFileSync(path, "utf8");
      } catch {
        current = null;
      }
      if (current !== wanted) {
        console.error(`stale: ${path}`);
        stale = true;
      }
    } else {
      writeFileSync(path, wanted);
    }
  }
  // A country that is no longer offered leaves no file behind.
  for (const name of readdirSync(COUNTRIES_DIR)) {
    const path = join(COUNTRIES_DIR, name);
    if (files.has(path)) continue;
    if (check) {
      console.error(`stale: ${path}`);
      stale = true;
    } else {
      rmSync(path);
    }
  }
  if (stale) process.exit(1);
  console.log(check ? "holiday data is up to date" : `wrote ${files.size} files to ${DATA_DIR}`);
}
