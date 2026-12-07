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

/** The family's quotes-language choice as Settings stores it. */
export type QuotesLanguageSetting = "auto" | "mix" | QuotesBankLanguage;

/**
 * A stored quotes-language value, read strictly: "auto", "mix", or
 * the code of a bank the app ships. Anything else — absent, a
 * language whose bank has since gone, a value from before this
 * setting existed — reads as "auto", so a stale value can never
 * strand a family on a bank that isn't there.
 */
export function parseQuotesLanguageSetting(value: unknown): QuotesLanguageSetting {
  if (value === "auto" || value === "mix") return value;
  return isQuotesBankLanguage(value) ? value : "auto";
}

/**
 * The one resolution rule: an explicit choice in Settings wins; on
 * Automatic the bank follows the request's negotiated locale (the
 * board's language); a language with no bank gets the English one.
 * Every language the app speaks has a quotes bank, so the fallback is
 * for locales the app doesn't speak at all.
 */
export function resolveQuotesBankLanguage(
  setting: unknown,
  negotiatedLocale: string | null | undefined,
): QuotesBankLanguage {
  const parsed = parseQuotesLanguageSetting(setting);
  if (parsed !== "auto" && parsed !== "mix") return parsed;
  const base = (negotiatedLocale ?? "").toLowerCase().split(/[-_]/)[0];
  return isQuotesBankLanguage(base) ? base : DEFAULT_QUOTES_BANK_LANGUAGE;
}

/**
 * The banks a batch is drawn from: the one resolved bank, or — on
 * "mix" — every bank there is, in registry order. The mix is a
 * sampling choice, not a bank of its own, so it is settled here and
 * nowhere else; the card still shows one bank's quote at a time and
 * credits that bank (sampleQuotesAcrossBanks keeps each quote's
 * source with it).
 */
export function resolveQuotesBankLanguages(
  setting: unknown,
  negotiatedLocale: string | null | undefined,
): QuotesBankLanguage[] {
  if (parseQuotesLanguageSetting(setting) === "mix") return [...QUOTES_BANK_LANGUAGES];
  return [resolveQuotesBankLanguage(setting, negotiatedLocale)];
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
