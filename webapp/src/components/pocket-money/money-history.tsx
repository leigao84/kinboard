"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/error-state";
import { useFamilyTimeZone } from "@/hooks/use-family-time";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { formatCents } from "@/lib/pocket-money/format";
import { historyEntry, txTypeKey } from "@/lib/pocket-money/money-page";
import { requestDay } from "@/lib/pocket-money/reward-requests";
import type { PocketMoneyTransaction } from "@/types/database";

/** How many bookings the list shows at first, and how many more each "Mehr" adds. */
export const HISTORY_PAGE = 20;
/** The most the server hands out at once (transactions route). */
export const HISTORY_MAX = 200;

/**
 * "Was ist passiert": the account's bookings, newest first, as a passbook
 * reads -- what it was for ("Kino mit Mia", "Geburtstag Oma", else the kind
 * of booking), the day, and the signed amount. It is on the page of every
 * screen, the kitchen's too, so that a child can see why the balance is what
 * it is.
 *
 * `transactions` holds one more than `shown` when there are more: that one is
 * not drawn, it only says "Mehr" has something to show.
 */
export function MoneyHistory({
  transactions,
  shown,
  currency,
  loading,
  failed,
  onRetry,
  onMore,
}: {
  transactions: PocketMoneyTransaction[];
  shown: number;
  currency: string;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onMore: () => void;
}) {
  const t = useTranslations("pocketMoney");
  const uid = useId();
  const intlLocale = useIntlLocale();
  const timeZone = useFamilyTimeZone();
  const rows = transactions.slice(0, shown);
  const more = transactions.length > shown && shown < HISTORY_MAX;

  const day = (at: string) => {
    const d = requestDay(at, new Date(), timeZone);
    if (d.kind === "today") return t("historyToday");
    if (d.kind === "yesterday") return t("historyYesterday");
    return formatDay(d.date, intlLocale, "dayMonth", timeZone);
  };
  const signed = (cents: number) =>
    `${cents < 0 ? "−" : "+"}${formatCents(Math.abs(cents), currency, intlLocale)}`;

  return (
    <section className="space-y-2" aria-labelledby={`${uid}-heading`} data-testid="money-history">
      <h2 id={`${uid}-heading`} className="font-display text-lg font-medium">
        {t("historyHeading")}
      </h2>
      {failed ? (
        <ErrorState message={t("historyLoadFailed")} onRetry={onRetry} className="py-6" />
      ) : loading ? (
        <div className="space-y-2" aria-busy="true" data-testid="money-history-loading">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground" data-testid="money-history-empty">
          {t("historyEmpty")}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border/60 rounded-xl border border-border/60">
            {rows.map((tx) => {
              const entry = historyEntry(tx);
              const label = "note" in entry.label ? entry.label.note : t(entry.label.key);
              return (
                <li key={tx.id} className="flex items-center gap-3 px-3 py-2.5" data-testid="money-history-row" data-type={tx.type}>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words text-base font-medium">{label}</p>
                    <p className="text-sm text-muted-foreground">
                      {"note" in entry.label ? `${t(txTypeKey(tx.type))} · ` : ""}
                      {day(tx.created_at)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-base font-semibold tabular-nums ${entry.cents < 0 ? "text-foreground" : "text-success-strong"}`}
                    data-testid="money-history-amount"
                  >
                    {signed(entry.cents)}
                  </span>
                </li>
              );
            })}
          </ul>
          {more && (
            <Button variant="outline" className="min-h-11 w-full" onClick={onMore} data-testid="money-history-more">
              {t("historyMore")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
