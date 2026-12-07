import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { requireSession } from "@/lib/require-session";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n/locales";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  loadQuotesBank,
  resolveQuotesBankLanguages,
  sampleQuotesAcrossBanks,
} from "@/lib/quotes/banks";
import type { ScreensaverSettings } from "@/types/screensaver";

// The banks never change at runtime, but every call samples anew.
export const dynamic = "force-dynamic";

/**
 * A random handful of famous quotes for the screensaver's quotes card,
 * from the banks for the family's quotes languages: the languages
 * ticked in Settings -> Screensaver when the family ticked any, else
 * the language this request is being read in, else English (the one
 * rule is resolveQuotesBankLanguages in lib/quotes/banks.ts). With
 * several languages ticked the handful is dealt across those banks,
 * consecutive quotes in different languages. The banks are baked
 * into the app
 * (sources, licences and the curation in lib/quotes/NOTICE.md), so
 * this works with no internet and never touches an outside service.
 * Each quote travels as its text and its author, with the work it
 * comes from when the bank names one — and with its own bank's
 * source, so the card credits the bank the quote on screen actually
 * came from.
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
  const languages = resolveQuotesBankLanguages(settings, locale);
  const banks = await Promise.all(
    languages.map(async (language) => ({
      language,
      quotes: (await loadQuotesBank(language)).quotes,
    })),
  );

  const raw = parseInt(request.nextUrl.searchParams.get("count") ?? "10", 10);
  const count = Number.isFinite(raw) ? Math.min(25, Math.max(1, raw)) : 10;
  return NextResponse.json({ quotes: sampleQuotesAcrossBanks(banks, count) });
}
