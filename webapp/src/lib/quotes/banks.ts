/**
 * The famous-quotes banks, one per language the app speaks, and the one
 * rule that chooses between them. The screensaver's quotes card is the
 * only reader (through /api/quotes), and it resolves through here, so
 * the choice lives in exactly one place — the same arrangement as the
 * trivia banks (lib/trivia/banks.ts), whose registry this mirrors.
 *
 * Adding a language is a data job, not a code change: pack the bank as
 * `bank.<code>.json` in this folder (same packed shape as the English
 * bank, its source credited in NOTICE.md) and add one entry to BANKS
 * below. The Settings picker, the resolver and the card pick it up
 * from the registry.
 */

export interface QuotesBank {
  /** [quote, author] rows; a third element names the work, when the source states it plainly. */
  quotes: ([string, string] | [string, string, string])[];
}

/**
 * Where a bank comes from. The banks are CC BY-SA, so the source is
 * credited wherever a quote shows: the card takes this entry for the
 * bank it actually served, never a fixed name.
 */
export interface QuotesBankSource {
  name: string;
  url: string;
  licence: string;
}

interface QuotesBankEntry {
  source: QuotesBankSource;
  load: () => Promise<QuotesBank>;
}

const BANKS = {
  en: {
    source: { name: "Wikiquote", url: "en.wikiquote.org", licence: "CC BY-SA 4.0" },
    load: async () => {
      const mod = (await import("./bank.json")) as { default?: unknown };
      return (mod.default ?? mod) as QuotesBank;
    },
  },
  de: {
    source: { name: "Wikiquote", url: "de.wikiquote.org", licence: "CC BY-SA 4.0" },
    load: async () => {
      const mod = (await import("./bank.de.json")) as { default?: unknown };
      return (mod.default ?? mod) as QuotesBank;
    },
  },
  fr: {
    source: { name: "Wikiquote", url: "fr.wikiquote.org", licence: "CC BY-SA 4.0" },
    load: async () => {
      const mod = (await import("./bank.fr.json")) as { default?: unknown };
      return (mod.default ?? mod) as QuotesBank;
    },
  },
  zh: {
    source: { name: "Wikiquote", url: "zh.wikiquote.org", licence: "CC BY-SA 4.0" },
    load: async () => {
      const mod = (await import("./bank.zh.json")) as { default?: unknown };
      return (mod.default ?? mod) as QuotesBank;
    },
  },
} as const satisfies Record<string, QuotesBankEntry>;

export type QuotesBankLanguage = keyof typeof BANKS;

/** The bank the quotes fall back to when nothing better applies. */
export const DEFAULT_QUOTES_BANK_LANGUAGE: QuotesBankLanguage = "en";

/**
 * Every language with a bank, in registry order (the default first) —
 * what Settings offers beside Automatic. Derived from BANKS, never a
 * second list kept in step by hand.
 */
export const QUOTES_BANK_LANGUAGES = Object.keys(BANKS) as QuotesBankLanguage[];

export function isQuotesBankLanguage(value: unknown): value is QuotesBankLanguage {
  return typeof value === "string" && (QUOTES_BANK_LANGUAGES as readonly string[]).includes(value);
}

export function quotesBankSource(language: QuotesBankLanguage): QuotesBankSource {
  return BANKS[language].source;
}

const loadedBanks = new Map<QuotesBankLanguage, Promise<QuotesBank>>();

/**
 * A bank's quotes, loaded on demand — a screen downloads only the bank
 * it shows — and kept once loaded: the bank never changes at runtime.
 */
export function loadQuotesBank(language: QuotesBankLanguage): Promise<QuotesBank> {
  let bank = loadedBanks.get(language);
  if (!bank) {
    bank = BANKS[language].load();
    loadedBanks.set(language, bank);
  }
  return bank;
}

/**
 * The family's quotes-language selection as Settings stores it: the
 * bank codes ticked beside the block picker, in `quotesLanguages` on
 * the screensaver settings. The interface is the two stored fields
 * the reader understands, nothing more.
 */
export interface QuotesLanguagesSource {
  quotesLanguages?: unknown;
  quotesLanguage?: unknown;
}

/**
 * The ticked banks, read strictly, in registry order. A stored
 * `quotesLanguages` array wins outright — even an empty one, which is
 * how Settings writes no ticks — and anything in it that is not the
 * code of a bank the app ships is dropped. Without an array, the
 * single choice the setting was before the multiselect decides: a
 * bank's code is that one bank ticked, "mix" — a choice offered only
 * briefly — is every bank ticked, and anything else is no ticks. No
 * ticks is Automatic. So a stale or hand-edited value can never
 * strand a family on a bank that isn't there.
 */
export function parseQuotesLanguagesSelection(
  source: QuotesLanguagesSource | null | undefined,
): QuotesBankLanguage[] {
  if (Array.isArray(source?.quotesLanguages)) {
    const ticked = new Set(source.quotesLanguages.filter(isQuotesBankLanguage));
    return QUOTES_BANK_LANGUAGES.filter((code) => ticked.has(code));
  }
  if (source?.quotesLanguage === "mix") return [...QUOTES_BANK_LANGUAGES];
  return isQuotesBankLanguage(source?.quotesLanguage) ? [source.quotesLanguage] : [];
}

/**
 * The banks a batch is drawn from: the ticked ones, in registry
 * order; with none ticked, the one bank for the request's negotiated
 * locale (the board's language), with English for a language that
 * has no bank. Every language the app speaks has a quotes bank, so
 * the fallback is for locales the app doesn't speak at all. With
 * more than one bank the batch is dealt across them
 * (sampleQuotesAcrossBanks), and the card still shows one bank's
 * quote at a time and credits that bank.
 */
export function resolveQuotesBankLanguages(
  source: QuotesLanguagesSource | null | undefined,
  negotiatedLocale: string | null | undefined,
): QuotesBankLanguage[] {
  const ticked = parseQuotesLanguagesSelection(source);
  if (ticked.length > 0) return ticked;
  const base = (negotiatedLocale ?? "").toLowerCase().split(/[-_]/)[0];
  return [isQuotesBankLanguage(base) ? base : DEFAULT_QUOTES_BANK_LANGUAGE];
}

/** A quote sampled for the card, with the source of the bank it came from. */
export interface SampledQuote {
  q: string;
  a: string;
  w?: string;
  source: QuotesBankSource;
}

/**
 * A batch of `count` quotes sampled across the given banks. Each
 * bank's own sample is drawn without replacement; the batch is then
 * dealt out round-robin from a bank picked at random, so with more
 * than one bank consecutive quotes always come from different banks.
 * Every quote carries its bank's source with it, so the card credits
 * the edition the quote on screen actually came from. With one bank
 * this is a plain sample of that bank, as it always was.
 */
export function sampleQuotesAcrossBanks(
  banks: ReadonlyArray<{ language: QuotesBankLanguage; quotes: QuotesBank["quotes"] }>,
  count: number,
): SampledQuote[] {
  const batch: SampledQuote[] = [];
  if (banks.length === 0 || count < 1) return batch;
  const perBank = banks.map(({ language, quotes }) => {
    const wanted = Math.min(Math.ceil(count / banks.length), quotes.length);
    const picked = new Set<number>();
    while (picked.size < wanted) {
      picked.add(Math.floor(Math.random() * quotes.length));
    }
    const source = quotesBankSource(language);
    return [...picked].map((i) => {
      const [q, a, w] = quotes[i];
      return w ? { q, a, w, source } : { q, a, source };
    });
  });
  let bank = Math.floor(Math.random() * perBank.length);
  while (batch.length < count) {
    let dealt = false;
    for (let step = 0; step < perBank.length && batch.length < count; step++) {
      const next = perBank[bank].shift();
      if (next) {
        batch.push(next);
        dealt = true;
      }
      bank = (bank + 1) % perBank.length;
    }
    if (!dealt) break;
  }
  return batch;
}
