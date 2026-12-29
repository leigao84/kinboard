"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, Clock, Gift, Lock, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/error-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useSettingsPinPrompt } from "@/components/settings/settings-pin-retry";
import type { PinCheck } from "@/lib/sign-in-failures";
import {
  useDecideRedemption,
  usePointRedemptions,
  usePointRewards,
  usePointTotals,
  useRequestRedemption,
  useWithdrawRedemption,
} from "@/hooks/use-point-rewards";
import { useFamilyTimeZone } from "@/hooks/use-family-time";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatDay } from "@/lib/format-day";
import { rewardProgress } from "@/lib/pocket-money/points";
import {
  decideErrorKey,
  redeemErrorKey,
  requestDay,
  rewardCardState,
  withdrawErrorKey,
} from "@/lib/pocket-money/reward-requests";
import type { PointRedemption, PointReward } from "@/types/database";

/** The reward's emoji, or a gift when it has none. */
export function RewardIcon({ icon, className = "" }: { icon: string | null; className?: string }) {
  if (icon) return <span className={`leading-none ${className}`} aria-hidden="true">{icon}</span>;
  return <Gift className={`size-6 text-month-primary ${className}`} aria-hidden="true" />;
}

/** Big enough for a child's finger, on every screen (the shop's buttons already were). */
const TARGET = "min-h-11 lg:text-base";

const errorCode = (err: unknown) => (err instanceof Error ? err.message : "");

/**
 * A child's points, one honest number: what they can spend now. What waits
 * for a parent's yes is under it, and what is owed after that -- the big
 * number used to be the balance with the waiting points still in it, which
 * the reward cards (working from what is free) never added up to.
 *
 * Waits for the points: "not loaded yet" is not "0 points" (and not "30
 * points still to make up"), and a failed load says so with a retry.
 */
export function PointsSummary({ personId }: { personId: string }) {
  const t = useTranslations("pocketMoney");
  const { ready, failed, retry, totalsFor } = usePointTotals();
  if (failed) {
    return <ErrorState message={t("loadFailed")} onRetry={retry} className="w-full py-6" />;
  }
  if (!ready) {
    return (
      <div className="flex w-full flex-col items-center gap-2" data-testid="points-loading" aria-busy="true">
        <Skeleton className="h-14 w-40" />
        <Skeleton className="h-4 w-48" />
      </div>
    );
  }
  const totals = totalsFor(personId);
  return (
    <div className="flex flex-col items-center gap-1 text-center" data-testid="points-summary">
      <p className="text-5xl font-bold tabular-nums lg:text-6xl" data-testid="points-balance">
        <span aria-hidden="true">⭐ </span>
        {totals.available}
      </p>
      <p className="text-base font-medium">{t("pointsFree", { count: totals.available })}</p>
      {totals.pending > 0 && (
        <p className="flex items-center gap-1.5 text-sm font-medium text-warning-strong lg:text-base" data-testid="points-pending">
          <Clock className="size-4 shrink-0" aria-hidden="true" />
          {t("pointsWaiting", { count: totals.pending })}
        </p>
      )}
      {totals.owed > 0 && (
        // A task was un-ticked after its points were spent: the next points
        // earned pay that back first.
        <p className="text-sm text-warning-strong lg:text-base" data-testid="points-owed">
          {t("pointsOwedLabel", { count: totals.owed })}
        </p>
      )}
      <p className="text-sm text-muted-foreground lg:text-base">{t("pointsEarnedLabel", { count: totals.earned })}</p>
    </div>
  );
}

/**
 * What a child's points buy, and what they asked for (discussion #349; the
 * page audit of 2026-12-09). The child's requests, each with its day and
 * status: a waiting one can be withdrawn by the child (no PIN, their own held
 * points come back) and answered Yes / No by a parent, who is asked for the
 * settings PIN first, every time -- the decide route checks it again on the
 * server. Then every active reward with how far the child is toward it, and
 * "Einlösen", which asks a parent; a reward already asked for says so
 * instead. Nothing is spent until a parent says yes.
 *
 * `showPoints` puts PointsSummary at the top; the Rewards page draws it
 * beside the creature instead.
 */
export function RewardsPanel({
  personId,
  personName,
  showPoints = true,
}: {
  /** The child (RFC-017: rewards are per child, no pocket-money account needed). */
  personId: string;
  personName: string;
  showPoints?: boolean;
}) {
  const t = useTranslations("pocketMoney");
  const uid = useId();
  const intlLocale = useIntlLocale();
  const timeZone = useFamilyTimeZone();
  const catalogue = usePointRewards();
  const requests = usePointRedemptions();
  const { ready: pointsReady, failed: pointsFailed, retry: retryPoints, totalsFor } = usePointTotals();
  const request = useRequestRedemption();
  const withdraw = useWithdrawRedemption();
  const decide = useDecideRedemption();
  const { withPin, pinSet, pinPrompt } = useSettingsPinPrompt(t("decidePinDescription"));
  const [confirming, setConfirming] = useState<PointReward | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const totals = totalsFor(personId);
  const active = (catalogue.data ?? []).filter((r) => r.active);
  const mine = (requests.data ?? []).filter((r) => r.person_id === personId);
  const pending = mine.filter((r) => r.status === "pending");
  // The five answered last: the lines say when each was answered, so order by that.
  const decided = mine
    .filter((r) => r.status !== "pending")
    .sort((a, b) => (b.decided_at ?? b.created_at).localeCompare(a.decided_at ?? a.created_at))
    .slice(0, 5);
  const pendingRewardIds = new Set(pending.map((r) => r.reward_id).filter((id): id is string => Boolean(id)));

  const day = (at: string) => {
    const d = requestDay(at, new Date(), timeZone);
    return d.kind === "date" ? formatDay(d.date, intlLocale, "dayMonth", timeZone) : d.kind;
  };
  const statusLine = (r: PointRedemption) => {
    if (r.status === "pending") {
      const d = day(r.created_at);
      return d === "today" ? t("requestWaitingToday") : d === "yesterday" ? t("requestWaitingYesterday") : t("requestWaitingSince", { date: d });
    }
    const d = day(r.decided_at ?? r.created_at);
    if (r.status === "approved") {
      return d === "today" ? t("requestApprovedToday") : d === "yesterday" ? t("requestApprovedYesterday") : t("requestApprovedOn", { date: d });
    }
    return d === "today" ? t("requestDeniedToday") : d === "yesterday" ? t("requestDeniedYesterday") : t("requestDeniedOn", { date: d });
  };

  const redeem = (reward: PointReward) => {
    request
      .mutateAsync({ personId, rewardId: reward.id })
      .then(() => toast.success(t("rewardRequested", { title: reward.title })))
      .catch((err: unknown) => toast.error(t(redeemErrorKey(errorCode(err)))));
  };

  const takeBack = async (r: PointRedemption) => {
    setBusy(r.id);
    try {
      await withdraw.mutateAsync(r.id);
      toast.success(t("withdrawn", { title: r.title }));
    } catch (err) {
      toast.error(t(withdrawErrorKey(errorCode(err))));
    } finally {
      setBusy(null);
    }
  };

  const answer = async (r: PointRedemption, status: "approved" | "denied") => {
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
      toast.success(t(status === "approved" ? "requestApproved" : "requestDenied", { title: r.title }));
    } catch (err) {
      toast.error(t(decideErrorKey(errorCode(err))));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="w-full space-y-6" aria-labelledby={`${uid}-rewards`} data-testid="rewards-panel">
      {showPoints && <PointsSummary personId={personId} />}

      {(pending.length > 0 || decided.length > 0) && (
        <div className="space-y-2" data-testid="reward-requests">
          <h2 className="text-lg font-semibold">{t("requestsHeading")}</h2>
          {pending.length > 0 && (
            <ul className="space-y-2" data-testid="redemptions-pending">
              {pending.map((r) => (
                <li
                  key={r.id}
                  className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3"
                  data-testid="request-pending"
                >
                  <div className="flex items-start gap-3">
                    <RewardIcon icon={r.icon} className="text-2xl" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold">{r.title}</p>
                      <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-200 lg:text-base">
                        <Clock className="size-4 shrink-0" aria-hidden="true" />
                        {statusLine(r)}
                      </p>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">⭐ {r.cost_points}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      variant="ghost"
                      className={`${TARGET} gap-1.5`}
                      disabled={busy === r.id}
                      onClick={() => takeBack(r)}
                      aria-label={t("withdrawAria", { title: r.title })}
                      data-testid="request-withdraw"
                    >
                      <Undo2 className="size-4" aria-hidden="true" />
                      {t("withdraw")}
                    </Button>
                    <div className="ml-auto flex gap-2">
                      <Button
                        variant="outline"
                        className={`${TARGET} min-w-20 gap-1.5`}
                        disabled={busy === r.id}
                        onClick={() => answer(r, "denied")}
                        aria-label={t("denyAria", { title: r.title, name: personName })}
                        aria-describedby={`${uid}-parents`}
                        data-testid="request-deny"
                      >
                        <Lock className="size-3.5 opacity-70" aria-hidden="true" />
                        {t("denyShort")}
                      </Button>
                      <Button
                        className={`${TARGET} min-w-20 gap-1.5`}
                        disabled={busy === r.id}
                        onClick={() => answer(r, "approved")}
                        aria-label={t("approveAria", { title: r.title, name: personName })}
                        aria-describedby={`${uid}-parents`}
                        data-testid="request-approve"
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
            <p id={`${uid}-parents`} className="flex items-center gap-1.5 text-sm text-muted-foreground lg:text-base">
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
              {t("parentsOnly")}
            </p>
          )}
          {decided.length > 0 && (
            <ul className="divide-y divide-border/60 rounded-xl border border-border/60" data-testid="redemptions-history">
              {decided.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2.5" data-testid="request-decided" data-status={r.status}>
                  {r.status === "approved" ? (
                    <Check className="size-5 shrink-0 text-success" aria-hidden="true" />
                  ) : (
                    <X className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <RewardIcon icon={r.icon} className="text-xl" />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words font-medium">{r.title}</p>
                    {/* Said in words, not only by the icon: the status is the line a screen reader reads. */}
                    <p className="text-sm text-muted-foreground lg:text-base">{statusLine(r)}</p>
                  </div>
                  <span className="shrink-0 tabular-nums text-muted-foreground">⭐ {r.cost_points}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="space-y-3">
        <h2 id={`${uid}-rewards`} className="text-lg font-semibold">{t("rewardsHeading")}</h2>
        {catalogue.isError && !catalogue.data ? (
          <ErrorState message={t("rewardsLoadFailed")} onRetry={() => void catalogue.refetch()} className="py-6" />
        ) : pointsFailed ? (
          // The cards need the points to say what is affordable: without them, the reason and a retry.
          <ErrorState message={t("loadFailed")} onRetry={retryPoints} className="py-6" />
        ) : catalogue.isPending || !pointsReady ? (
          <div className="grid gap-3 sm:grid-cols-2" data-testid="rewards-loading" aria-busy="true">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        ) : active.length === 0 ? (
          <Card className="p-4 text-base text-muted-foreground">
            {t("rewardsEmpty")}{" "}
            <Link href="/settings/creatures#rewards" className="inline-flex min-h-11 items-center underline underline-offset-2">
              {t("rewardsEmptyLink")}
            </Link>
          </Card>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {active.map((reward) => {
              const state = rewardCardState(reward, totals, pendingRewardIds);
              const affordable = state.kind === "affordable";
              const noteId = `${uid}-${reward.id}-note`;
              return (
                <li key={reward.id}>
                  <Card className="flex h-full flex-col gap-3 p-4" data-testid="reward-card" data-state={state.kind}>
                    <div className="flex items-center gap-3">
                      <RewardIcon icon={reward.icon} className="text-3xl" />
                      <p className="min-w-0 flex-1 break-words font-semibold">{reward.title}</p>
                      <span className="shrink-0 font-semibold tabular-nums text-month-primary">⭐ {reward.cost_points}</span>
                    </div>
                    <Progress
                      value={state.kind === "requested" ? 100 : rewardProgress(totals.available, reward.cost_points)}
                      className="h-2"
                      aria-label={t("rewardProgressAria", { title: reward.title })}
                    />
                    <div className="mt-auto flex items-center justify-between gap-2">
                      {state.kind === "requested" ? (
                        <p className="flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-200 lg:text-base" data-testid="reward-requested">
                          <Clock className="size-4 shrink-0" aria-hidden="true" />
                          {t("rewardRequestedBadge")}
                        </p>
                      ) : (
                        <>
                          <p id={noteId} className="text-sm text-muted-foreground lg:text-base">
                            {affordable ? t("rewardAffordable") : t("rewardMissing", { count: state.count })}
                          </p>
                          {/* Not affordable: still focusable (aria-disabled, not
                              disabled), so a screen reader reaches it and hears
                              why from the line beside it -- as the shop does. */}
                          <Button
                            className={`${TARGET} shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
                            disabled={request.isPending}
                            aria-disabled={!affordable || undefined}
                            aria-describedby={noteId}
                            onClick={() => affordable && setConfirming(reward)}
                            data-testid="reward-redeem"
                          >
                            {t("redeem")}
                          </Button>
                        </>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t("redeemConfirmTitle", { title: confirming?.title ?? "" })}
        description={t("redeemConfirmDescription", { count: confirming?.cost_points ?? 0 })}
        confirmLabel={t("redeem")}
        onConfirm={() => {
          if (confirming) redeem(confirming);
          setConfirming(null);
        }}
      />
      {pinPrompt}
    </section>
  );
}

