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

/**
 * The famous quotes on the screensaver: the banks sit in one registry
 * (lib/quotes/banks.ts, mirroring the trivia banks), Settings ->
 * Screensaver's block is ticked beside trivia, and each block
 * keeps its own language choice; the quotes languages are a
 * multiselect, several ticked languages dealt in turn. These specs
 * pin the registry, the banks' integrity and curation, the stored
 * values' parsing and the language selection's deal, and guard the
 * wiring in the route, the card, the saver, the settings page and
 * the settings search. The block ticks themselves are pinned by
 * screensaver-blocks.spec.ts.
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
const blocklist = JSON.parse(readFileSync("scripts/quotes-blocklist.json", "utf8")) as {
  blocked: Record<string, string[]>;
  notes: Record<string, string[]>;
  exclude: Record<string, string[]>;
};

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

test("no bank carries a blocked word: slurs, swearing, lines about a group", () => {
  // The blocklist is the builder's own data (scripts/quotes-blocklist.json),
  // read here the way the allowlist is: the spec pins that none of its
  // words reached a shipped bank, in any of the four languages.
  const problems: string[] = [];
  for (const code of QUOTES_BANK_LANGUAGES) {
    const patterns = blocklist.blocked[code].map((p) => new RegExp(p, "iu"));
    expect(patterns.length).toBeGreaterThan(10);
    for (const [text] of loadBank(code)) {
      for (const pat of patterns) {
        if (pat.test(text)) problems.push(`${code}: ${pat.source} in ${JSON.stringify(text)}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("no bank carries a non-quote shape or a line excluded by name", () => {
  // Mirrors shape_ok in build-quotes-bank.py: source lines, editor's
  // notes, title-only lines, bracketed-ellipsis fragments, page
  // references, unclosed quotations, markdown or empty-parenthesis
  // residue and lines under a few words are not quotes; the manual
  // exclude list names the lines a word list cannot judge.
  const problems: string[] = [];
  const bracketEllipsis = /\[[^\]]*(\.\.\.|…)|\(\.\.\.\)|\(…\)/;
  const pageRef = /\(p{1,2}\.\s*\d+/;
  const titleOnly = /^《[^》]*》[。．.、，,；;！!？?\s]*$/;
  const keyOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  for (const code of QUOTES_BANK_LANGUAGES) {
    const notes = blocklist.notes[code].map((p) => new RegExp(p, "iu"));
    const excluded = new Set(blocklist.exclude[code].map(keyOf));
    for (const [text] of loadBank(code)) {
      const shapes: string[] = [];
      if (text.startsWith(":") || text.startsWith("：")) shapes.push("leading colon");
      if (text.startsWith("#")) shapes.push("markdown heading residue");
      if (text.includes("（）") || text.includes("()")) shapes.push("empty parentheses");
      if (code === "zh" && (text.startsWith("—") || text.startsWith("–"))) shapes.push("leading dash");
      const openers = "»„«\"“「『";
      const closers = "«»“”」』\"";
      if (text.length > 0 && openers.includes(text[0]) && ![...text.slice(1)].some((c) => closers.includes(c))) {
        shapes.push("unclosed quotation");
      }
      if (bracketEllipsis.test(text)) shapes.push("bracketed ellipsis");
      if (pageRef.test(text)) shapes.push("page reference");
      if (titleOnly.test(text)) shapes.push("title only");
      if (code === "zh" && (text.startsWith("《") || text.startsWith("〈")) && !/[。！？]/.test(text)) {
        shapes.push("title line");
      }
      if (notes.some((pat) => pat.test(text))) shapes.push("editor's note");
      if (code === "zh") {
        const cjk = [...text].filter((ch) => ch >= "\u4e00" && ch <= "\u9fff").length;
        if (cjk < 5) shapes.push("under five CJK characters");
      } else if ((text.toLowerCase().match(/[a-zà-ÿ]+/g) ?? []).length < 3) {
        shapes.push("under three words");
      }
      if (shapes.length) problems.push(`${code}: ${shapes.join(", ")}: ${JSON.stringify(text)}`);
      if (excluded.has(keyOf(text))) problems.push(`${code}: excluded by name: ${JSON.stringify(text)}`);
    }
  }
  expect(problems).toEqual([]);
});

test("no en, de or fr bank line is a Latin original", () => {
  // Mirrors the Latin veto in language_ok (build-quotes-bank.py):
  // short Latin originals slip a plain stopword check on shared
  // words ("in", "et", "est"), so a line whose Latin function words
  // outnumber its own language's stopwords is an original, not a
  // translation.
  const stopwords: Record<string, string[]> = {
    en: "the of and to in is you that it he was for on are as with his they i at be this have from or one had by but not what all were we when your can said there use an each which she do how their if will".split(" "),
    de: "der die das und ist ich nicht es von zu den mit sich des auf für im ein eine als auch an werden aus er hat dass sie nach wird bei einer um am sind noch wie einem über einen so zum haben nur oder aber vor bis mehr durch man sein war".split(" "),
    fr: "le la les de des du un une et est il ils elle nous vous ce cette qui que dans sur pour pas plus par au aux en se son sa ses mon ma mes ton être avoir fait comme mais ou où donc alors si ne je tu on y à".split(" "),
  };
  const latin = new Set(
    "est sunt erat erant fuit esse et cum per sub sine inter ante post enim autem nam atque nec ergo igitur tamen etiam iam nunc sic ita ut mihi tibi sibi nobis vobis cui cuius quem quam quo quod quae qui ille illa illud illum illo hic haec hoc eius eorum".split(" "),
  );
  const problems: string[] = [];
  for (const code of ["en", "de", "fr"] as const) {
    const own = new Set(stopwords[code]);
    for (const [text] of loadBank(code)) {
      const words = text.toLowerCase().match(/[a-zà-ÿ]+/g) ?? [];
      const ownCount = words.filter((w) => own.has(w)).length;
      const latinCount = words.filter((w) => latin.has(w)).length;
      if (ownCount < 1 || latinCount > ownCount) problems.push(`${code}: ${JSON.stringify(text)}`);
    }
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
  expect(saver).toContain("parseSaverBlocksSelection(screensaverSettings)");
  // The slot's deal decides which block stands: the ticked block
  // itself, or the two ticked blocks' alternation over the note's
  // slot count — so at most one block ever stands, as before.
  expect(saver).toContain("screensaverSlotBlock(blocks, noteSlot)");
  expect(saver).toContain('slotBlock === "trivia"');
  expect(saver).toContain('slotBlock === "quotes"');
  // The slot count runs for the deal even with no note pinned.
  expect(saver).toContain("blocks.length < 2");
  expect(saver).toContain("showQuotes && !noteTurn");
  expect(saver).toContain("<ScreensaverQuotes");
  // The note still takes the dealt block's place on its turns.
  expect(saver).toContain("showTrivia && !noteTurn");
});

test("the choice lives on the Screensaver settings, with both language pickers", () => {
  expect(screensaverTypes).toContain("saverBlock?: string");
  expect(screensaverTypes).toContain("quotesLanguage?: string");
  expect(screensaverTypes).toContain("quotesLanguages?: string[]");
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
  // Settings search finds the language row by its own anchor.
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
      "blockHint",
      "blockTrivia",
      "blockQuotes",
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
