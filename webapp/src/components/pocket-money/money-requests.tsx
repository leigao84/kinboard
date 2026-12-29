"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ErrorState } from "@/components/error-state";
import { toast } from "sonner";
import { Check, Clock, Lock, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSettingsPinPrompt } from "@/components/settings/settings-pin-retry";
import type { PinCheck } from "@/lib/sign-in-failures";
import { useDecideMoneyRequest, useWithdrawMoneyRequest } from "@/hooks";
import { useFamilyTimeZone } from "@/hooks/use-family-time";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { formatCents } from "@/lib/pocket-money/format";
import { requestDay, withdrawErrorKey } from "@/lib/pocket-money/reward-requests";
import { moneyDecideErrorKey } from "@/lib/pocket-money/money-page";
import type { PocketMoneyWithdrawalRequest } from "@/types/database";

const errorCode = (err: unknown) => (err instanceof Error ? err.message : "");

/**
 * A child's money requests on the Taschengeld page (page audit 2026-12-11),
 * the way the Rewards page lists reward requests: each with its amount,
 * what it is for, its day and its status. A waiting one can be taken back by
 * the child ("Zurückziehen", no PIN: nothing was booked) and answered Ja /
 * Nein by a parent, who is asked for the settings PIN first, every time --
 * the decide route checks it again on the server and stores no unlock. The
 * five answered last stay below, so "Diesmal nicht" is seen and not just a
 * banner that disappeared.
 *
 * Type sizes are the shared scale's (the HA surfaces): section 18/500
 * display, row title 16/500, meta 14.
 */
export function MoneyRequests({
  requests,
  currency,
  personName,
  failed = false,
  onRetry,
}: {
  /** The account's waiting requests and the last answered ones. */
  requests: PocketMoneyWithdrawalRequest[];
  currency: string;
  personName: string;
  /** The requests could not be loaded: said, with a retry, not an empty list. */
  failed?: boolean;
  onRetry?: () => void;
}) {
  const t = useTranslations("pocketMoney");
  const uid = useId();
  const intlLocale = useIntlLocale();
  const timeZone = useFamilyTimeZone();
  const withdraw = useWithdrawMoneyRequest();
  const decide = useDecideMoneyRequest();
  const { withPin, pinSet, pinPrompt } = useSettingsPinPrompt(t("decidePinDescription"));
  const [busy, setBusy] = useState<string | null>(null);

  const pending = requests.filter((r) => r.status === "pending");
  const decided = requests
    .filter((r) => r.status !== "pending")
    .sort((a, b) => (b.parent_decided_at ?? b.created_at).localeCompare(a.parent_decided_at ?? a.created_at))
    .slice(0, 5);
  if (failed) {
    return (
      <section className="space-y-2" data-testid="money-requests-error">
        <h2 className="font-display text-lg font-medium">{t("moneyRequestsHeading")}</h2>
        <ErrorState message={t("requestsLoadFailed")} onRetry={onRetry} className="py-6" />
      </section>
    );
  }
  if (pending.length === 0 && decided.length === 0) return <>{pinPrompt}</>;

  const amount = (r: PocketMoneyWithdrawalRequest) => formatCents(r.amount_cents, currency, intlLocale);
  const what = (r: PocketMoneyWithdrawalRequest) => r.reason?.trim() || t("noReason");
  const day = (at: string) => {
    const d = requestDay(at, new Date(), timeZone);
    return d.kind === "date" ? formatDay(d.date, intlLocale, "dayMonth", timeZone) : d.kind;
  };
  const statusLine = (r: PocketMoneyWithdrawalRequest) => {
    if (r.status === "pending") {
      const d = day(r.created_at);
      return d === "today" ? t("requestWaitingToday") : d === "yesterday" ? t("requestWaitingYesterday") : t("requestWaitingSince", { date: d });
    }
    const d = day(r.parent_decided_at ?? r.created_at);
    if (r.status === "approved") {
      return d === "today" ? t("requestApprovedToday") : d === "yesterday" ? t("requestApprovedYesterday") : t("requestApprovedOn", { date: d });
    }
    return d === "today" ? t("requestDeniedToday") : d === "yesterday" ? t("requestDeniedYesterday") : t("requestDeniedOn", { date: d });
  };

  const takeBack = async (r: PocketMoneyWithdrawalRequest) => {
    setBusy(r.id);
    try {
      await withdraw.mutateAsync(r.id);
      toast.success(t("moneyRequestWithdrawn", { amount: amount(r) }));
    } catch (err) {
      toast.error(t(withdrawErrorKey(errorCode(err))));
    } finally {
      setBusy(null);
    }
  };

  const answer = async (r: PocketMoneyWithdrawalRequest, status: "approved" | "denied") => {
    setBusy(r.id);
    // The PIN goes with the decision itself: the route checks it (rate
    // limited as /api/pin) and stores no unlock, so typing it here opens
    // this one decision, not Settings.
    const send = (pin?: string) => decide.mutateAsync({ id: r.id, status, pin });
    const withTypedPin = async (pin: string): Promise<PinCheck> => {
      try {
        await send(pin);
        return "valid";
      } catch (err) {
        if (errorCode(err) === "pin_wrong") return "wrong";
        // Too many tries (PinLimitedError): the PIN dialog says how long to wait.
        throw err;
      }
    };
    try {
      if (pinSet === false) {
        // No PIN in this family: nothing to ask -- unless one was set since.
        try {
          await send();
        } catch (err) {
          if (errorCode(err) !== "pin_required") throw err;
          if (!(await withPin(withTypedPin))) return;
        }
      } else if (!(await withPin(withTypedPin))) {
        // Asked every time on this screen, even where a Settings unlock is left over.
        return;
      }
      toast.success(t(status === "approved" ? "moneyRequestApproved" : "moneyRequestDenied", { amount: amount(r), title: what(r) }));
    } catch (err) {
      toast.error(t(moneyDecideErrorKey(errorCode(err))));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-2" aria-labelledby={`${uid}-heading`} data-testid="money-requests">
      <h2 id={`${uid}-heading`} className="font-display text-lg font-medium">
        {t("moneyRequestsHeading")}
      </h2>
      {pending.length > 0 && (
        <ul className="space-y-2" aria-live="polite">
          {pending.map((r) => (
            <li key={r.id} className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3" data-testid="money-request-pending" data-request={r.id}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-base font-medium">{what(r)}</p>
                  <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-200">
                    <Clock className="size-4 shrink-0" aria-hidden="true" />
                    {statusLine(r)}
                  </p>
                </div>
                <span className="shrink-0 text-base font-semibold tabular-nums" data-testid="money-request-amount">
                  {amount(r)}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  className="min-h-11 gap-1.5"
                  disabled={busy === r.id}
                  onClick={() => takeBack(r)}
                  aria-label={t("moneyWithdrawAria", { amount: amount(r), title: what(r) })}
                  data-testid="money-request-withdraw"
                >
                  <Undo2 className="size-4" aria-hidden="true" />
                  {t("withdraw")}
                </Button>
                <div className="ml-auto flex gap-2">
                  <Button
                    variant="outline"
                    className="min-h-11 min-w-20 gap-1.5"
                    disabled={busy === r.id}
                    onClick={() => answer(r, "denied")}
                    aria-label={t("moneyDenyAria", { amount: amount(r), title: what(r), name: personName })}
                    aria-describedby={`${uid}-parents`}
                    data-testid="money-request-deny"
                  >
                    <Lock className="size-3.5 opacity-70" aria-hidden="true" />
                    {t("denyShort")}
                  </Button>
                  <Button
                    className="min-h-11 min-w-20 gap-1.5"
                    disabled={busy === r.id}
                    onClick={() => answer(r, "approved")}
                    aria-label={t("moneyApproveAria", { amount: amount(r), title: what(r), name: personName })}
                    aria-describedby={`${uid}-parents`}
                    data-testid="money-request-approve"
                  >
                    <Lock className="size-3.5 opacity-70" aria-hidden="true" />
                    {t("approveShort")}
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <p id={`${uid}-parents`} className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          {t("parentsOnly")}
        </p>
      )}
      {decided.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-xl border border-border/60" data-testid="money-requests-decided">
          {decided.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2.5" data-testid="money-request-decided" data-status={r.status}>
              {r.status === "approved" ? (
                <Check className="size-5 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <X className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 break-words text-base font-medium">{what(r)}</p>
                {/* Said in words, not only by the icon: the status is the line a screen reader reads. */}
                <p className="text-sm text-muted-foreground">{statusLine(r)}</p>
              </div>
              <span className="shrink-0 tabular-nums text-muted-foreground">{amount(r)}</span>
            </li>
          ))}
        </ul>
      )}
      {pinPrompt}
    </section>
  );
}
