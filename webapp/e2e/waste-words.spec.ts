import { test, expect } from "@playwright/test";
import { detectWasteType, detectWasteTypes, readWasteTitle, unknownWasteWord } from "../src/lib/waste-types";
import { isWasteWords, MAX_WASTE_WORDS, parseWasteWords, withoutWasteWord, withWasteWord } from "../src/lib/waste-words";
import { unknownCollections } from "../src/lib/waste-unknown";
import { wasteCollections } from "../src/components/widgets/waste-collection-widget";

/**
 * The family's own words for its bins (#799): beside the built-in ones, on
 * the board and in the family summary, and the entries that still name none.
 */

test("a word counts for its bin beside the built-in ones", () => {
  const words = { recyclable: ["LVP"], rest: ["Windel"] };
  expect(detectWasteTypes("Restmüll, LVP")).toEqual(["rest"]);
  expect(readWasteTitle("Restmüll, LVP", words)).toEqual({ types: ["rest", "recyclable"], other: false });
  expect(detectWasteType("lvp Tour 4", words)?.id).toBe("recyclable");
  expect(detectWasteTypes("Biotonne", words)).toEqual(["bio"]);
  expect(readWasteTitle("Glas & Metall, Papier", { recyclable: ["Glas & Metall"] })).toEqual({ types: ["recyclable", "paper"], other: false });
});

test("a short word is not found inside another one, a longer one at a word's start", () => {
  const words = { rest: ["Rest", "Windel"], bio: ["bin"], recyclable: ["LVP"] };
  for (const title of ["Restaurant mit Oma", "Kabine buchen", "Arrest", "Mullwindel kaufen", "LVPX", "Everest"]) {
    expect(detectWasteTypes(title, words), title).toEqual([]);
  }
  for (const title of ["Rest", "Rest-Tonne", "Abholung: Rest (Bezirk 2)", "Windeltonne", "LVP-Sack"]) {
    expect(detectWasteTypes(title, words), title).toHaveLength(1);
  }
});

test("the family's word decides over a built-in one as long, not over a longer one", () => {
  expect(detectWasteTypes("Blaue Tonne", { rest: ["Blaue Tonne"] })).toEqual(["rest"]);
  expect(detectWasteTypes("Gelbe Tonne", { rest: ["Tonne"] })).toEqual(["recyclable"]);
});

test("a word matches however the feed writes its umlaut, and Chinese without spaces", () => {
  expect(detectWasteTypes("Grüngut".normalize("NFD"), { bio: ["Grüngut"] })).toEqual(["bio"]);
  expect(detectWasteTypes("厨余收集", { bio: ["厨余"] })).toEqual(["bio"]);
  // A line break separates two bins, as before.
  expect(detectWasteTypes("Restmüll\nBiotonne")).toEqual(["rest", "bio"]);
});

test("what is stored is read safely", () => {
  expect(parseWasteWords(null)).toEqual({});
  expect(parseWasteWords({ rest: ["LVP", " lvp ", 3, "x", "12", "a".repeat(61)], bio: ["LVP"], other: ["y"], paper: "no" })).toEqual({ rest: ["LVP"] });
  expect(parseWasteWords({ rest: Array.from({ length: 500 }, (_, i) => `Wort ${i}`) }).rest).toHaveLength(MAX_WASTE_WORDS);
  expect(isWasteWords({ rest: ["LVP"], bio: [] })).toBe(true);
  for (const bad of [null, [], { rest: "LVP" }, { glass: ["LVP"] }, { rest: ["LVP", "lvp"] }, { rest: ["x"] }, { rest: [""] }]) {
    expect(isWasteWords(bad), JSON.stringify(bad)).toBe(false);
  }
  expect(withWasteWord({ rest: ["LVP"] }, "recyclable", "lvp")).toEqual({ recyclable: ["lvp"] });
  expect(withoutWasteWord({ rest: ["LVP", "Windel"] }, "lvp")).toEqual({ rest: ["Windel"] });
});

test("an entry without a bin offers the word that is missing, and giving it makes the entry known", () => {
  const cases: [string, string][] = [
    ["Restmüll, LVP Tour 4", "LVP"],
    ["Sperrmüll", "Sperrmüll"],
    ["Restmüll (Sperrmüll)", "Sperrmüll"],
    ["Abholung Glascontainer Bezirk 3", "Glascontainer"],
    ["Schadstoffmobil - Marktplatz", "Schadstoffmobil"],
    ["Abfuhr", "Abfuhr"],
    ["Glas und Metall", "Glas und Metall"],
  ];
  for (const [title, word] of cases) {
    expect(unknownWasteWord(title, {}, true), title).toBe(word);
    expect(unknownWasteWord(title, { packaging: [word] }, true), `${title} with ${word}`).toBeNull();
    expect(detectWasteTypes(title, { packaging: [word] }), title).toContain("packaging");
  }
  for (const title of ["Restmüll", "Restmüll und Biotonne", "Gelbe und blaue Tonne", "Restmüll - Hauptstraße 5", ""]) {
    expect(unknownWasteWord(title, {}, true), title).toBeNull();
  }
});

test("beside a bin the app knows, a place is not offered as a missing word", () => {
  for (const title of ["Restmüll, Musterstadt", "Restmüll, Müllheim", "Papier / Glashütte", "Biotonne, OT Süd", "Restmüll und Oma anrufen", "RESTMÜLL, ULM"]) {
    expect(unknownWasteWord(title, {}, true), title).toBeNull();
  }
  const cases: [string, string][] = [
    ["Restmüll, Musterstadt, LVP", "LVP"],
    ["Papier und Glas", "Glas"],
    ["Restmüll, Windelsack", "Windelsack"],
    ["Biotonne, Grünschnitt", "Grünschnitt"],
    ["Restmüll, Altkleidersammlung", "Altkleidersammlung"],
  ];
  for (const [title, word] of cases) expect(unknownWasteWord(title, {}, true), title).toBe(word);
});

test("without a waste calendar only what sounds like a collection is asked about", () => {
  expect(unknownWasteWord("Sperrmüll", {}, false)).toBe("Sperrmüll");
  expect(unknownWasteWord("Bulky waste", {}, false)).toBe("Bulky waste");
  for (const title of ["Dr. Müller", "Rucksack packen", "Zahnarzt, Kind mitnehmen", "Cabin week", "Restmüll und Oma anrufen"]) {
    expect(unknownWasteWord(title, {}, false), title).toBeNull();
  }
});

const event = (id: string, title: string, day: string, waste = true) => ({
  id, title, all_day: true, starts_on: day, ends_on: day, start_at: `${day}T00:00:00Z`, end_at: `${day}T23:59:59Z`,
  calendar: { is_waste_collection: waste },
}) as never;

test("the board's list uses the words, and the settings list each missing word once", () => {
  const today = new Date(2026, 11, 1).getTime();
  const events = [event("a", "LVP", "2026-12-16"), event("b", "LVP", "2026-12-02"), event("c", "Sperrmüll", "2026-12-04"), event("d", "Restmüll", "2026-12-03"), event("e", "Altkleider", "2026-12-05", false), event("f", "Altglas", "2026-11-20")];
  expect(wasteCollections(events, today, "UTC", true, { recyclable: ["LVP"] }).map((c) => c.type)).toEqual(["recyclable", "rest", null]);
  expect(unknownCollections(events, today, "UTC", true, {}).map((u) => [u.word, u.daysUntil])).toEqual([["LVP", 1], ["Sperrmüll", 3]]);
  expect(unknownCollections(events, today, "UTC", true, { recyclable: ["LVP"] }).map((u) => u.word)).toEqual(["Sperrmüll"]);
  expect(unknownCollections(events, today, "UTC", false, {}).map((u) => u.word)).toEqual(["Sperrmüll", "Altkleider"]);
});
