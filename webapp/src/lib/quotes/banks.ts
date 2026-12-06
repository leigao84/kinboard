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
export type QuotesLanguageSetting = "auto" | QuotesBankLanguage;

/**
 * A stored quotes-language value, read strictly: "auto", or the code
 * of a bank the app ships. Anything else — absent, a language whose
 * bank has since gone, a value from before this setting existed —
 * reads as "auto", so a stale value can never strand a family on a
 * bank that isn't there.
 */
export function parseQuotesLanguageSetting(value: unknown): QuotesLanguageSetting {
  if (value === "auto") return "auto";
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
  if (parsed !== "auto") return parsed;
  const base = (negotiatedLocale ?? "").toLowerCase().split(/[-_]/)[0];
  return isQuotesBankLanguage(base) ? base : DEFAULT_QUOTES_BANK_LANGUAGE;
}
