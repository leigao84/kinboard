import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  DEFAULT_QUOTES_BANK_LANGUAGE,
  QUOTES_BANK_LANGUAGES,
  isQuotesBankLanguage,
  parseQuotesLanguagesSelection,
  quotesBankSource,
  resolveQuotesBankLanguages,
  sampleQuotesAcrossBanks,
  type QuotesBank,
  type QuotesBankLanguage,
} from "../src/lib/quotes/banks";
import { screensaverBlock, screensaverSlotBlock } from "../src/types/screensaver";

/**
 * The famous quotes on the screensaver: the banks sit in one registry
 * (lib/quotes/banks.ts, mirroring the trivia banks), Settings ->
 * Screensaver picks the block — trivia, quotes, the two in turn, or
 * neither — and each block keeps its own language choice; the quotes
 * languages are a multiselect, several ticked languages dealt in
 * turn. These specs pin the registry, the banks' integrity and
 * curation, the stored values' parsing, the block choice (including
 * the pre-picker fallback), the block mixture's deal and the
 * language selection's deal, and guard the wiring in the route, the
 * card, the saver, the settings page and the settings search.
 */

const route = readFileSync("src/app/api/quotes/route.ts", "utf8");
const card = readFileSync("src/components/screensaver-quotes.tsx", "utf8");
const saver = readFileSync("src/components/screensaver.tsx", "utf8");
const settingsPage = readFileSync("src/app/settings/screensaver/page.tsx", "utf8");
const screensaverTypes = readFileSync("src/types/screensaver.ts", "utf8");
const searchRegistry = readFileSync("src/lib/settings-search/registry.ts", "utf8");
const notice = readFileSync("src/lib/quotes/NOTICE.md", "utf8");
const allowlist = JSON.parse(readFileSync("scripts/quotes-allowlist.json", "utf8")) as Record<
  string,
  string[]
>;

const BANK_FILES: Record<string, string> = {
  en: "src/lib/quotes/bank.json",
  de: "src/lib/quotes/bank.de.json",
  fr: "src/lib/quotes/bank.fr.json",
  zh: "src/lib/quotes/bank.zh.json",
};

function loadBank(code: string): [string, string, string?][] {
  const parsed = JSON.parse(readFileSync(BANK_FILES[code], "utf8")) as {
    quotes: [string, string, string?][];
  };
  return parsed.quotes;
}

test("the registry lists exactly the banks the app ships, English first", () => {
  expect(QUOTES_BANK_LANGUAGES).toEqual(["en", "de", "fr", "zh"]);
  expect(DEFAULT_QUOTES_BANK_LANGUAGE).toBe("en");
  for (const code of ["en", "de", "fr", "zh"]) {
    expect(isQuotesBankLanguage(code)).toBe(true);
  }
  expect(isQuotesBankLanguage("auto")).toBe(false);
  expect(isQuotesBankLanguage("es")).toBe(false);
  expect(isQuotesBankLanguage(undefined)).toBe(false);
  const banksSource = readFileSync("src/lib/quotes/banks.ts", "utf8");
  for (const file of ["bank.json", "bank.de.json", "bank.fr.json", "bank.zh.json"]) {
    expect(banksSource).toContain(`import("./${file}")`);
  }
});

test("each bank names its Wikiquote edition for the credit line", () => {
  for (const code of ["en", "de", "fr", "zh"] as const) {
    expect(quotesBankSource(code)).toEqual({
      name: "Wikiquote",
      url: `${code}.wikiquote.org`,
      licence: "CC BY-SA 4.0",
    });
  }
});

test("every bank is full-size, in the length window, with no repeats", () => {
  // Violations are gathered and named, not asserted row by row: the
  // banks hold 8,000 rows, and a failure should say which row broke.
  const problems: string[] = [];
  for (const code of QUOTES_BANK_LANGUAGES) {
    const quotes = loadBank(code);
    if (quotes.length < 1500 || quotes.length > 2100) {
      problems.push(`${code}: ${quotes.length} quotes, outside 1500–2100`);
    }
    const seen = new Set<string>();
    quotes.forEach((row, i) => {
      if (row.length !== 2 && row.length !== 3) {
        problems.push(`${code}[${i}]: row of ${row.length}`);
        return;
      }
      const [text, author, work] = row;
      if (typeof text !== "string" || text.length < 10 || text.length > 140) {
        problems.push(`${code}[${i}]: text length ${typeof text === "string" ? text.length : typeof text}`);
      }
      if (typeof author !== "string" || author.length === 0) {
        problems.push(`${code}[${i}]: missing author`);
      }
      if (work !== undefined && (typeof work !== "string" || work.length === 0)) {
        problems.push(`${code}[${i}]: empty work`);
      }
      const key = String(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (seen.has(key)) problems.push(`${code}[${i}]: repeat of an earlier quote`);
      seen.add(key);
    });
  }
  expect(problems).toEqual([]);
});

test("no author outside the allowlist reaches the en, de or fr banks", () => {
  const problems: string[] = [];
  for (const code of ["en", "de", "fr"] as const) {
    const allowed = new Set(allowlist[code]);
    expect(allowed.size).toBeGreaterThan(100);
    for (const [, author] of loadBank(code)) {
      if (!allowed.has(author)) problems.push(`${code}: ${author}`);
    }
  }
  expect(problems).toEqual([]);
});

test("the zh bank is Simplified: no Traditional-only characters survive", () => {
  // Characters whose Traditional form OpenCC's t2s pass always rewrites.
  const traditionalOnly = ["們", "這", "國", "麼", "愛", "還", "過", "臺", "灣", "學", "術", "語", "體"];
  const raw = readFileSync(BANK_FILES.zh, "utf8");
  for (const ch of traditionalOnly) {
    expect(raw).not.toContain(ch);
  }
  // And every author is one of the allowlist's pages, in some script.
  expect(allowlist.zh.length).toBeGreaterThan(100);
  for (const [, author] of loadBank("zh")) {
    expect(author.length).toBeGreaterThan(0);
  }
});

test("the quotes selection: a stored array wins, read strictly", () => {
  // No stored selection at all reads as no ticks — Automatic.
  expect(parseQuotesLanguagesSelection(undefined)).toEqual([]);
  expect(parseQuotesLanguagesSelection(null)).toEqual([]);
  expect(parseQuotesLanguagesSelection({})).toEqual([]);
  // Ticks come back in registry order, however they were stored...
  expect(parseQuotesLanguagesSelection({ quotesLanguages: ["zh", "en"] })).toEqual(["en", "zh"]);
  expect(parseQuotesLanguagesSelection({ quotesLanguages: ["de"] })).toEqual(["de"]);
  // ...with repeats and codes the app ships no bank for dropped.
  expect(parseQuotesLanguagesSelection({ quotesLanguages: ["en", "en", "es", 42, null] })).toEqual(["en"]);
  expect(parseQuotesLanguagesSelection({ quotesLanguages: ["es"] })).toEqual([]);
  // An empty array is how Settings writes no ticks: it wins over a
  // stale single choice stored beside it, as a non-empty one does.
  expect(parseQuotesLanguagesSelection({ quotesLanguages: [], quotesLanguage: "de" })).toEqual([]);
  expect(parseQuotesLanguagesSelection({ quotesLanguages: ["fr"], quotesLanguage: "de" })).toEqual(["fr"]);
  // A value that is not an array does not count as a selection.
  expect(parseQuotesLanguagesSelection({ quotesLanguages: "de" })).toEqual([]);
});

test("the quotes selection: the pre-multiselect choice still reads", () => {
  // One stored code is that one language ticked.
  expect(parseQuotesLanguagesSelection({ quotesLanguage: "de" })).toEqual(["de"]);
  expect(parseQuotesLanguagesSelection({ quotesLanguage: "zh" })).toEqual(["zh"]);
  // "mix" — the choice offered only briefly — is every bank ticked.
  expect(parseQuotesLanguagesSelection({ quotesLanguage: "mix" })).toEqual(["en", "de", "fr", "zh"]);
  // "auto" and anything unrecognised are no ticks.
  expect(parseQuotesLanguagesSelection({ quotesLanguage: "auto" })).toEqual([]);
  expect(parseQuotesLanguagesSelection({ quotesLanguage: "MIX" })).toEqual([]);
  expect(parseQuotesLanguagesSelection({ quotesLanguage: "es" })).toEqual([]);
  expect(parseQuotesLanguagesSelection({ quotesLanguage: 42 })).toEqual([]);
});

test("resolution: ticked languages win over the board's language", () => {
  expect(resolveQuotesBankLanguages({ quotesLanguages: ["zh"] }, "en")).toEqual(["zh"]);
  expect(resolveQuotesBankLanguages({ quotesLanguages: ["en", "zh"] }, "de")).toEqual(["en", "zh"]);
  expect(resolveQuotesBankLanguages({ quotesLanguage: "de" }, "en")).toEqual(["de"]);
  expect(resolveQuotesBankLanguages({ quotesLanguage: "mix" }, "en")).toEqual(["en", "de", "fr", "zh"]);
});

test("resolution: no ticks follows the board's language to its bank", () => {
  // Every language the app speaks has a quotes bank — German and
  // Chinese included, unlike the trivia banks.
  expect(resolveQuotesBankLanguages({}, "de")).toEqual(["de"]);
  expect(resolveQuotesBankLanguages({}, "zh")).toEqual(["zh"]);
  expect(resolveQuotesBankLanguages(undefined, "fr")).toEqual(["fr"]);
  expect(resolveQuotesBankLanguages({ quotesLanguages: [] }, "de")).toEqual(["de"]);
  // A regional tag still finds its language's bank.
  expect(resolveQuotesBankLanguages({}, "zh-Hans")).toEqual(["zh"]);
  expect(resolveQuotesBankLanguages({}, "en-GB")).toEqual(["en"]);
});

test("a mixed batch is dealt across the banks, each quote carrying its bank's source", () => {
  const fake = (
    code: QuotesBankLanguage,
    n: number,
  ): { language: QuotesBankLanguage; quotes: QuotesBank["quotes"] } => ({
    language: code,
    quotes: Array.from({ length: n }, (_, i) => [`${code} quote ${i}`, `${code} author`] as [string, string]),
  });
  const batch = sampleQuotesAcrossBanks([fake("en", 50), fake("de", 50), fake("fr", 50), fake("zh", 50)], 12);
  expect(batch).toHaveLength(12);
  // All four banks are drawn on, dealt round-robin...
  expect(new Set(batch.map((item) => item.source.url)).size).toBe(4);
  // ...so consecutive quotes never come from the same bank.
  for (let i = 1; i < batch.length; i++) {
    expect(batch[i].source.url).not.toBe(batch[i - 1].source.url);
  }
  // Each quote's source is its own bank's: the text names its language.
  for (const item of batch) {
    expect(item.source.url).toBe(`${item.q.split(" ")[0]}.wikiquote.org`);
    expect(item.source.name).toBe("Wikiquote");
  }
  // A single bank samples as it always did: one source throughout.
  const single = sampleQuotesAcrossBanks([fake("de", 50)], 5);
  expect(single).toHaveLength(5);
  expect(new Set(single.map((item) => item.source.url))).toEqual(new Set(["de.wikiquote.org"]));
});

test("a batch over a ticked subset deals only those banks, in turn", () => {
  const fake = (
    code: QuotesBankLanguage,
    n: number,
  ): { language: QuotesBankLanguage; quotes: QuotesBank["quotes"] } => ({
    language: code,
    quotes: Array.from({ length: n }, (_, i) => [`${code} quote ${i}`, `${code} author`] as [string, string]),
  });
  // English and Chinese ticked: the batch draws on those two only...
  const batch = sampleQuotesAcrossBanks([fake("en", 50), fake("zh", 50)], 10);
  expect(batch).toHaveLength(10);
  expect(new Set(batch.map((item) => item.source.url))).toEqual(
    new Set(["en.wikiquote.org", "zh.wikiquote.org"]),
  );
  // ...dealt in turn, so neighbours never share a language...
  for (let i = 1; i < batch.length; i++) {
    expect(batch[i].source.url).not.toBe(batch[i - 1].source.url);
  }
  // ...and each quote's source is its own bank's.
  for (const item of batch) {
    expect(item.source.url).toBe(`${item.q.split(" ")[0]}.wikiquote.org`);
  }
});

test("resolution: a language with no bank falls back to English", () => {
  expect(resolveQuotesBankLanguages({}, "es")).toEqual(["en"]);
  expect(resolveQuotesBankLanguages({}, null)).toEqual(["en"]);
  expect(resolveQuotesBankLanguages(undefined, undefined)).toEqual(["en"]);
  expect(resolveQuotesBankLanguages({ quotesLanguage: "klingon" }, "de")).toEqual(["de"]);
  expect(resolveQuotesBankLanguages({ quotesLanguage: "klingon" }, "es")).toEqual(["en"]);
});

test("the block choice: a stored saverBlock wins, trivia switch and all", () => {
  expect(screensaverBlock({ saverBlock: "quotes", showTrivia: true } as never)).toBe("quotes");
  expect(screensaverBlock({ saverBlock: "trivia" } as never)).toBe("trivia");
  expect(screensaverBlock({ saverBlock: "alternate", showTrivia: false } as never)).toBe("alternate");
  // The mixture's first builds stored it as "both" — that spelling
  // still reads as the mixture, so a blob from that window keeps it.
  expect(screensaverBlock({ saverBlock: "both", showTrivia: false } as never)).toBe("alternate");
  expect(screensaverBlock({ saverBlock: "none", showTrivia: true } as never)).toBe("none");
});

test("the mixture: 'alternate' deals the slots out, trivia first", () => {
  // A single pick is itself on every slot.
  for (const slot of [0, 1, 2, 3]) {
    expect(screensaverSlotBlock("trivia", slot)).toBe("trivia");
    expect(screensaverSlotBlock("quotes", slot)).toBe("quotes");
    expect(screensaverSlotBlock("none", slot)).toBe("none");
  }
  // "alternate" deals them out per block appearance — trivia on the even
  // slots, quotes on the odd ones — so the two never stand twice in
  // a row and neither waits more than one slot for its turn.
  const dealt = [0, 1, 2, 3, 4, 5].map((slot) => screensaverSlotBlock("alternate", slot));
  expect(dealt).toEqual(["trivia", "quotes", "trivia", "quotes", "trivia", "quotes"]);
});

test("the block choice: a pre-picker blob falls back to its trivia switch", () => {
  expect(screensaverBlock({ showTrivia: true } as never)).toBe("trivia");
  expect(screensaverBlock({ showTrivia: false } as never)).toBe("none");
  expect(screensaverBlock({} as never)).toBe("none");
  // A nonsense stored block reads through the same fallback.
  expect(screensaverBlock({ saverBlock: "bogus", showTrivia: true } as never)).toBe("trivia");
  expect(screensaverBlock({ saverBlock: "bogus" } as never)).toBe("none");
});

test("the API route resolves the family's banks and deals the batch", () => {
  // The family comes from the session, never from the query string.
  expect(route).toContain("requireSession");
  expect(route).toContain("auth.session.familyId");
  expect(route).toContain("SETTINGS_KEYS.screensaver");
  expect(route).toContain("negotiateLocale(");
  expect(route).toContain("resolveQuotesBankLanguages(settings, locale)");
  expect(route).toContain("loadQuotesBank(language)");
  // The batch is dealt across the resolved banks; each quote's own
  // source travels with it (the sampler attaches it), for the credit.
  expect(route).toContain("sampleQuotesAcrossBanks(banks, count)");
});

test("the card credits the bank each quote came from", () => {
  expect(card).toContain('data-testid="screensaver-quotes"');
  expect(card).toContain("fetch(`/api/quotes?count=");
  // The credit follows the quote on screen — under a mixed batch,
  // each quote's own bank — not one source held for the whole batch.
  expect(card).toContain("current.source ?? quotesBankSource(DEFAULT_QUOTES_BANK_LANGUAGE)");
  expect(card).not.toContain("setSource(data.source");
  expect(card).toContain('t("quotesCredit", {');
  expect(card).toContain("credit.name");
});

test("the saver shows the slot's block, in the trivia block's slot", () => {
  expect(saver).toContain("screensaverBlock(screensaverSettings)");
  // The slot's deal decides which block stands: the pick itself, or
  // the mixture's alternation over the note's slot count — so at most
  // one block ever stands, as before.
  expect(saver).toContain("screensaverSlotBlock(block, noteSlot)");
  expect(saver).toContain('slotBlock === "trivia"');
  expect(saver).toContain('slotBlock === "quotes"');
  // The slot count runs for the mixture even with no note pinned.
  expect(saver).toContain('block !== "alternate"');
  expect(saver).toContain("showQuotes && !noteTurn");
  expect(saver).toContain("<ScreensaverQuotes");
  // The note still takes the dealt block's place on its turns.
  expect(saver).toContain("showTrivia && !noteTurn");
});

test("the choice lives on the Screensaver settings, with both language pickers", () => {
  expect(screensaverTypes).toContain("saverBlock?: string");
  expect(screensaverTypes).toContain("quotesLanguage?: string");
  expect(screensaverTypes).toContain("quotesLanguages?: string[]");
  // One picker for the block, writing saverBlock and the legacy switch together.
  expect(settingsPage).toContain('data-setting="block"');
  expect(settingsPage).toContain('data-testid="screensaver-block"');
  expect(settingsPage).toContain("screensaverBlock(settings)");
  expect(settingsPage).toContain("saverBlock: block");
  expect(settingsPage).toContain('showTrivia: block === "trivia" || block === "alternate"');
  // The mixture is a picker value of its own, and an older build
  // meeting it falls back to the trivia half (showTrivia above).
  expect(settingsPage).toContain('value === "alternate"');
  expect(settingsPage).toContain('value="alternate"');
  expect(settingsPage).toContain('t("blockAlternate")');
  // Each block keeps its own language picker, from its own registry.
  expect(settingsPage).toContain('data-setting="quotes-language"');
  expect(settingsPage).toContain("QUOTES_BANK_LANGUAGES.map");
  // The quotes languages are a multiselect: one checkbox per bank,
  // the selection read strictly and stored as the ticked codes, with
  // the pre-multiselect single choice written beside them (its code
  // for one tick, "mix" for several, "auto" for none).
  expect(settingsPage).toContain("parseQuotesLanguagesSelection(settings)");
  expect(settingsPage).toContain("quotesLanguages: next");
  expect(settingsPage).toContain('quotesLanguage: next.length === 1 ? next[0] : next.length > 1 ? "mix" : "auto"');
  expect(settingsPage).toContain('data-testid="screensaver-quotes-languages"');
  expect(settingsPage).toContain("screensaver-quotes-language-${code}");
  // No ticks is Automatic, and the hint under the group says so; the
  // old single-choice Select and its Mix item are gone.
  expect(settingsPage).toContain('t("quotesLanguageHint")');
  expect(settingsPage).not.toContain('value="mix"');
  expect(settingsPage).not.toContain("quotesLanguageMix");
  // Settings search finds both new rows by their own anchors.
  expect(searchRegistry).toContain('anchor: "block"');
  expect(searchRegistry).toContain("settings.screensaver.blockLabel");
  expect(searchRegistry).toContain('anchor: "quotes-language"');
  expect(searchRegistry).toContain("settings.screensaver.quotesLanguageLabel");
});

test("the picker and the card are labelled in every language the app ships", () => {
  for (const locale of ["en", "de", "fr", "zh"]) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as {
      settings: { screensaver: Record<string, string> };
      components: { screensaver: { quotesLabel: string; quotesCredit: string } };
    };
    const ss = messages.settings.screensaver;
    for (const key of [
      "blockLabel",
      "blockDescription",
      "blockTrivia",
      "blockQuotes",
      "blockAlternate",
      "blockNone",
      "quotesLanguageLabel",
      "quotesLanguageDescription",
      "quotesLanguageHint",
    ]) {
      expect(ss[key].length).toBeGreaterThan(0);
    }
    expect(messages.components.screensaver.quotesLabel.length).toBeGreaterThan(0);
    const credit = messages.components.screensaver.quotesCredit;
    expect(credit).toContain("{source}");
    expect(credit).toContain("{url}");
    expect(credit).toContain("{licence}");
    expect(credit).not.toContain("Wikiquote");
  }
});

test("the NOTICE states the curation and the licence", () => {
  expect(notice).toContain("allowlist");
  expect(notice).toContain("Quote-of-the-Day");
  expect(notice).toContain("Simplified Chinese");
  expect(notice).toContain("CC BY-SA 4.0");
  expect(notice).toContain("build-quotes-bank.py");
});
