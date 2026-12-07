"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Quote } from "lucide-react";
import { SectionLabel } from "@/components/screensaver-rows";
import {
  DEFAULT_QUOTES_BANK_LANGUAGE,
  quotesBankSource,
  type QuotesBankSource,
} from "@/lib/quotes/banks";

interface FamousQuote {
  q: string;
  a: string;
  w?: string;
  /** The bank this quote came from — under the Mix choice, each quote in a batch can carry a different one. */
  source?: QuotesBankSource;
}

/** How long one quote stays up — the trivia card's pace. */
const QUOTE_MS = 24_000;
const BATCH = 12;

/**
 * A rotating famous quote on the screensaver, in the block under the
 * news (or in its place, when the news is off) — the block the family
 * picked instead of the trivia quiz in Settings -> Screensaver ->
 * Trivia or quotes; the two never show at once. Quotes come from
 * /api/quotes, which samples the bank for the family's quotes language
 * — or, on the Mix choice, all four banks in turn (the registry and
 * the rule are lib/quotes/banks.ts), baked into the app, so the
 * screensaver needs no internet for them.
 *
 * Mounted only while the block is the family's pick, so a family
 * without it fetches nothing for the screensaver.
 */
export function ScreensaverQuotes({ large }: { large: boolean }) {
  const t = useTranslations("components.screensaver");
  const [quotes, setQuotes] = useState<FamousQuote[]>([]);
  const [index, setIndex] = useState(0);
  const fetching = useRef(false);

  const loadBatch = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const res = await fetch(`/api/quotes?count=${BATCH}`);
      if (!res.ok) return;
      const data = (await res.json()) as { quotes?: FamousQuote[] };
      if (data.quotes && data.quotes.length > 0) {
        setQuotes(data.quotes);
        setIndex(0);
      }
    } catch {
      // No quotes, no card: the screensaver carries on without one.
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetches the first batch; its quotes are set when the answer arrives
    void loadBatch();
  }, [loadBatch]);

  const current = quotes[index];

  useEffect(() => {
    if (!current) return;
    const nextTimer = setTimeout(() => {
      if (index + 1 < quotes.length) {
        setIndex(index + 1);
      } else {
        void loadBatch();
      }
    }, QUOTE_MS);
    return () => clearTimeout(nextTimer);
  }, [current, index, quotes.length, loadBatch]);

  if (!current) return null;

  // The credit names the bank the quote on screen came from — under
  // the Mix choice that is the quote's own bank, not the batch's; the
  // English bank is the fallback for a quote that doesn't name one.
  const credit = current.source ?? quotesBankSource(DEFAULT_QUOTES_BANK_LANGUAGE);

  return (
    <div className="flex flex-col gap-2 landscape:lg:gap-3" data-testid="screensaver-quotes">
      <SectionLabel icon={Quote} label={t("quotesLabel")} scale={large ? "large" : "normal"} />
      {/* The screensaver's shared panel: its fill, opacity and text colour
          follow Settings -> Screensaver like every other card here. */}
      <div className="screensaver-panel rounded-lg px-3 py-2 landscape:lg:px-4 landscape:lg:py-3 gpu-blur">
        <p className={`panel-fg ${large ? "text-xl" : "text-sm"}`}>{current.q}</p>
        <p className={`mt-2 panel-fg-90 ${large ? "text-lg" : "text-sm"}`}>
          — {current.a}
          {current.w && <span className="panel-fg-60">, {current.w}</span>}
        </p>
        {/* The banks are CC BY-SA 4.0: their source is credited wherever a quote shows —
            the bank the quote on screen actually came from, which travels with it. */}
        <p className={`mt-2 panel-fg-60 ${large ? "text-sm" : "text-[10px]"}`}>
          {t("quotesCredit", { source: credit.name, url: credit.url, licence: credit.licence })}
        </p>
      </div>
    </div>
  );
}
