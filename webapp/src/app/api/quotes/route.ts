import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { requireSession } from "@/lib/require-session";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n/locales";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  loadQuotesBank,
  quotesBankSource,
  resolveQuotesBankLanguage,
} from "@/lib/quotes/banks";
import type { ScreensaverSettings } from "@/types/screensaver";

// The banks never change at runtime, but every call samples anew.
export const dynamic = "force-dynamic";

/**
 * A random handful of famous quotes for the screensaver's quotes card,
 * from the bank for the family's quotes language: the choice in
 * Settings -> Screensaver when the family made one, else the language
 * this request is being read in, else English (the one rule is
 * resolveQuotesBankLanguage in lib/quotes/banks.ts). The banks are
 * baked into the app (sources, licences and the curation in
 * lib/quotes/NOTICE.md), so this works with no internet and never
 * touches an outside service. Each quote travels as its text and its
 * author, with the work it comes from when the bank names one; the
 * bank's source travels too, so the card credits the bank the quotes
 * actually came from.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const db = createAdminClient();
  const { data } = await db
    .from("settings")
    .select("value")
    .eq("family_id", auth.session.familyId)
    .eq("key", SETTINGS_KEYS.screensaver)
    .maybeSingle();
  const settings = (data as { value: ScreensaverSettings | null } | null)?.value ?? null;

  const locale = negotiateLocale(
    request.cookies.get(LOCALE_COOKIE)?.value,
    request.headers.get("accept-language"),
  );
  const language = resolveQuotesBankLanguage(settings?.quotesLanguage, locale);
  const { quotes } = await loadQuotesBank(language);

  const raw = parseInt(request.nextUrl.searchParams.get("count") ?? "10", 10);
  const count = Number.isFinite(raw) ? Math.min(25, Math.max(1, raw)) : 10;
  const picked = new Set<number>();
  while (picked.size < Math.min(count, quotes.length)) {
    picked.add(Math.floor(Math.random() * quotes.length));
  }
  const sampled = [...picked].map((i) => {
    const [q, a, w] = quotes[i];
    return w ? { q, a, w } : { q, a };
  });
  return NextResponse.json({ quotes: sampled, source: quotesBankSource(language) });
}
