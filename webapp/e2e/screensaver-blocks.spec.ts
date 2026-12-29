import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  SCREENSAVER_BLOCK_IDS,
  parseSaverBlocksSelection,
  screensaverSlotBlock,
} from "../src/types/screensaver";

/**
 * The blocks under the screensaver's news — trivia and famous
 * quotes — are ticked, not picked: one checkbox per block in
 * Settings -> Screensaver, the ticks stored as saverBlocks and
 * dealt by screensaverSlotBlock. These specs pin the stored
 * values' parsing (the ticks, and every shape the setting had
 * before them: the single saverBlock choice, its first "both"
 * spelling, and the pre-picker trivia switch), the deal across
 * zero, one and two ticked blocks, and the wiring in the saver,
 * the settings page, the settings search and the catalogues.
 */

const saver = readFileSync("src/components/screensaver.tsx", "utf8");
const triviaCard = readFileSync("src/components/screensaver-trivia.tsx", "utf8");
const settingsPage = readFileSync("src/app/settings/screensaver/page.tsx", "utf8");
const screensaverTypes = readFileSync("src/types/screensaver.ts", "utf8");
const searchRegistry = readFileSync("src/lib/settings-search/registry.ts", "utf8");
const changelog = readFileSync("../CHANGELOG.md", "utf8");

test("the registry deals trivia before quotes", () => {
  expect(SCREENSAVER_BLOCK_IDS).toEqual(["trivia", "quotes"]);
});

test("a stored saverBlocks array wins, read strictly", () => {
  // The array beats every older shape stored beside it.
  expect(parseSaverBlocksSelection({ saverBlocks: ["quotes"], saverBlock: "trivia", showTrivia: true } as never)).toEqual(["quotes"]);
  expect(parseSaverBlocksSelection({ saverBlocks: ["trivia", "quotes"], saverBlock: "none" } as never)).toEqual(["trivia", "quotes"]);
  // An empty array is a family's real "none of them" — it does not
  // fall through to the legacy values.
  expect(parseSaverBlocksSelection({ saverBlocks: [], saverBlock: "alternate", showTrivia: true } as never)).toEqual([]);
  // Ticks come back in deal order, each once, unknown ids dropped.
  expect(parseSaverBlocksSelection({ saverBlocks: ["quotes", "trivia", "quotes"] } as never)).toEqual(["trivia", "quotes"]);
  expect(parseSaverBlocksSelection({ saverBlocks: ["bogus", "quotes"] } as never)).toEqual(["quotes"]);
  expect(parseSaverBlocksSelection({ saverBlocks: ["bogus"] } as never)).toEqual([]);
  // A non-array saverBlocks is hand-edited nonsense: the legacy
  // values behind it decide, as if it were absent.
  expect(parseSaverBlocksSelection({ saverBlocks: "quotes", saverBlock: "trivia" } as never)).toEqual(["trivia"]);
});

test("the single choice from before the checkboxes reads as its ticks", () => {
  expect(parseSaverBlocksSelection({ saverBlock: "trivia", showTrivia: false } as never)).toEqual(["trivia"]);
  expect(parseSaverBlocksSelection({ saverBlock: "quotes", showTrivia: true } as never)).toEqual(["quotes"]);
  expect(parseSaverBlocksSelection({ saverBlock: "alternate", showTrivia: true } as never)).toEqual(["trivia", "quotes"]);
  // The mixture's first builds stored it as "both" — that spelling
  // still reads as the two together, so a blob from that window
  // keeps the mixture its family picked.
  expect(parseSaverBlocksSelection({ saverBlock: "both", showTrivia: false } as never)).toEqual(["trivia", "quotes"]);
  expect(parseSaverBlocksSelection({ saverBlock: "none", showTrivia: true } as never)).toEqual([]);
});

test("a pre-picker blob falls back to its trivia switch", () => {
  expect(parseSaverBlocksSelection({ showTrivia: true } as never)).toEqual(["trivia"]);
  expect(parseSaverBlocksSelection({ showTrivia: false } as never)).toEqual([]);
  expect(parseSaverBlocksSelection({} as never)).toEqual([]);
  // A nonsense stored choice reads through the same fallback.
  expect(parseSaverBlocksSelection({ saverBlock: "bogus", showTrivia: true } as never)).toEqual(["trivia"]);
  expect(parseSaverBlocksSelection({ saverBlock: "bogus" } as never)).toEqual([]);
});

test("the deal: zero, one and two ticked blocks", () => {
  const slots = [0, 1, 2, 3, 4, 5];
  // None ticked: no block on any slot.
  expect(slots.map((slot) => screensaverSlotBlock([], slot))).toEqual([
    "none", "none", "none", "none", "none", "none",
  ]);
  // One ticked: itself on every slot.
  expect(slots.map((slot) => screensaverSlotBlock(["trivia"], slot))).toEqual([
    "trivia", "trivia", "trivia", "trivia", "trivia", "trivia",
  ]);
  expect(slots.map((slot) => screensaverSlotBlock(["quotes"], slot))).toEqual([
    "quotes", "quotes", "quotes", "quotes", "quotes", "quotes",
  ]);
  // Both ticked: dealt out in turn, trivia first — the two never
  // stand twice in a row and neither waits more than one slot.
  expect(slots.map((slot) => screensaverSlotBlock(["trivia", "quotes"], slot))).toEqual([
    "trivia", "quotes", "trivia", "quotes", "trivia", "quotes",
  ]);
});

test("the saver deals the ticked blocks over the note's slots", () => {
  expect(saver).toContain("parseSaverBlocksSelection(screensaverSettings)");
  expect(saver).toContain("screensaverSlotBlock(blocks, noteSlot)");
  // The slot count runs while two blocks are ticked, even with no
  // note pinned — it is the deal's metronome, not only the note's.
  expect(saver).toContain("blocks.length < 2");
});

test("a slot tick never cuts a trivia question short", () => {
  // The deal ticks at the photo pace, a question runs 24 s of its
  // own: the tick that lands mid-run is held, and spent only when
  // the card reports the run's end — so the correct answer is always
  // revealed, and left standing, before the deal moves to a quote.
  expect(saver).toContain("triviaDealt.current && triviaBusy.current");
  expect(saver).toContain("heldSlotTick.current = true");
  expect(saver).toContain("onQuestionCycleEnd={spendHeldSlotTick}");
  expect(saver).toContain("onBusyChange={noteTriviaBusy}");
  // The card reports the run's end from the timer that advances the
  // question (use-rotating-batch.ts; screensaver-refill.spec.ts runs
  // it), so the two cannot drift apart — and its busyness from whether
  // a question is on stage, so a card with no question never holds the deal.
  expect(triviaCard).toContain("useRotatingBatch(loadQuestions, QUESTION_MS, onQuestionCycleEnd)");
  expect(triviaCard).toContain("const busy = Boolean(current && round)");
  expect(triviaCard).toContain("onBusyChange?.(busy)");
});

test("the ticks live on the Screensaver settings, beside the language groups", () => {
  expect(screensaverTypes).toContain("saverBlocks?: string[]");
  expect(screensaverTypes).toContain("saverBlock?: string");
  // One checkbox per block, the ticks read strictly and stored in
  // deal order, with the pre-checkbox single choice written beside
  // them (its value for one tick, "alternate" for both, "none" for
  // none) and the pre-picker switch beside that.
  expect(settingsPage).toContain('data-setting="block"');
  expect(settingsPage).toContain('data-testid="screensaver-blocks"');
  expect(settingsPage).toContain("screensaver-block-${id}");
  expect(settingsPage).toContain("SCREENSAVER_BLOCK_IDS.map");
  expect(settingsPage).toContain("parseSaverBlocksSelection(settings)");
  expect(settingsPage).toContain("saverBlocks: next");
  expect(settingsPage).toContain('saverBlock: next.length === 2 ? "alternate" : next.length === 1 ? next[0] : "none"');
  expect(settingsPage).toContain('showTrivia: next.includes("trivia")');
  // No ticks is no block, and the hint under the group says so; the
  // old single-choice Select and its Alternate/Neither items are gone.
  expect(settingsPage).toContain('t("blockHint")');
  expect(settingsPage).not.toContain('data-testid="screensaver-block"');
  expect(settingsPage).not.toContain('value="alternate"');
  expect(settingsPage).not.toContain("blockAlternate");
  expect(settingsPage).not.toContain("blockNone");
  // Each block keeps its own language control, as it was.
  expect(settingsPage).toContain('data-setting="trivia-language"');
  expect(settingsPage).toContain('data-setting="quotes-language"');
  // Settings search finds the group by its own anchor.
  expect(searchRegistry).toContain('anchor: "block"');
  expect(searchRegistry).toContain("settings.screensaver.blockLabel");
});

test("the group is labelled in every language the app ships, with no mixture left", () => {
  // The mixture's search terms went with the value, per language.
  const mixtureTerms: Record<string, string[]> = {
    en: ["alternate", "mixture", "taking turns"],
    de: ["abwechselnd"],
    fr: ["alternance", "tour de rôle"],
    zh: ["交替", "轮流"],
  };
  for (const locale of ["en", "de", "fr", "zh"]) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as {
      settings: { screensaver: Record<string, string> };
      settingsSearch: { keywords: Record<string, string> };
    };
    const ss = messages.settings.screensaver;
    for (const key of ["blockLabel", "blockDescription", "blockHint", "blockTrivia", "blockQuotes"]) {
      expect(ss[key].length).toBeGreaterThan(0);
    }
    expect(ss).not.toHaveProperty("blockAlternate");
    expect(ss).not.toHaveProperty("blockNone");
    const keywords = messages.settingsSearch.keywords["screensaver_block"];
    for (const term of mixtureTerms[locale]) {
      expect(keywords).not.toContain(term);
    }
  }
});

test("the changelog describes the blocks as ticked", () => {
  expect(changelog).toContain("*Trivia or quotes* checkboxes");
});
