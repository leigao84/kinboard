"use client";

import { useGrowthPoints } from "@/hooks/use-point-rewards";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBrowserValue } from "@/hooks/use-browser-value";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarClock, Palette, PiggyBank, Plus, Settings2, ShoppingBag, Star } from "lucide-react";
import { ChildChips } from "@/components/child-chips";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import type { PocketMoneyGoal } from "@/types/database";
import { Skeleton } from "@/components/ui/skeleton";
import { ReactingCreature } from "@/components/pocket-money/creature-reaction";
import type { StageUp } from "@/lib/pocket-money/creature-reactions";
import { CreatureLookEditor } from "@/components/pocket-money/creature-look-editor";
import { hasDrawnArt, readLook, type AvatarStyle, type CreatureLook } from "@/lib/pocket-money/creatures";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET, SHEET_HEADING } from "@/components/ui/sheet-placement";
import { MoneyRequests } from "@/components/pocket-money/money-requests";
import { HISTORY_MAX, HISTORY_PAGE, MoneyHistory } from "@/components/pocket-money/money-history";
import { BalanceDisplay } from "@/components/pocket-money/balance-display";
import { GoalCard } from "@/components/pocket-money/goal-card";
import { GoalAddDialog } from "@/components/pocket-money/goal-add-dialog";
import { CelebrationOverlay } from "@/components/pocket-money/celebration-overlay";
import { StagesSheet } from "@/components/pocket-money/stages-sheet";
import { useCreatureMood } from "@/hooks/use-creature-mood";
import {
  useUpdatePocketMoneyGoal,
  useDeletePocketMoneyGoal,
  usePocketMoneyAccounts,
  usePocketMoneyGoals,
  usePocketMoneyAccountTransactions,
  useCreateWithdrawalRequest,
  useWithdrawalRequests,
  usePeople,
  usePointTotals,
  useOwnedItems,
  useCreatures,
  activeCreatureOf,
  useUpdateCreature,
} from "@/hooks";
import { RewardsPanel } from "@/components/pocket-money/rewards-panel";
import { pointsStageWrites } from "@/lib/pocket-money/points";
import { creatureStage } from "@/lib/creatures/stage";
import { AmountDialog } from "@/components/pocket-money/amount-dialog";
import { allowanceSchedule, nextAllowanceDay, daysUntil, formatPayDay } from "@/lib/pocket-money/allowance";
import { formatCents } from "@/lib/pocket-money/format";
import { useFestivalLook } from "@/hooks/use-festival";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { useFamilyTime } from "@/hooks/use-family-time";
import {
  createInFlightGuard,
  pickAccount,
  requestedGoalIds,
  todayInterestCents as interestToday,
} from "@/lib/pocket-money/money-page";

type CelebrationKind = "evolution" | "goal-reached" | "interest-pay";

export default function PocketMoneyPage() {
  const t = useTranslations("pocketMoney");
  const intlLocale = useIntlLocale();
  const router = useRouter();
  const accountsQuery = usePocketMoneyAccounts();
  const { data: accounts = [], isPending } = accountsQuery;
  const familyTime = useFamilyTime();
  const { data: people = [] } = usePeople();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [goalDialogOpen, setGoalDialogOpen] = useState(false);
  // Non-null while editing; the dialog doubles as the editor.
  const [editingGoal, setEditingGoal] = useState<PocketMoneyGoal | null>(null);
  const [goalPendingDelete, setGoalPendingDelete] = useState<PocketMoneyGoal | null>(null);
  const [stagesSheetOpen, setStagesSheetOpen] = useState(false);
  const [spendDialogOpen, setSpendDialogOpen] = useState(false);
  const [celebration, setCelebration] = useState<CelebrationKind | null>(null);
  // The stage the avatar grew from, for the hatching scene a drawn look plays.
  const [celebrationFrom, setCelebrationFrom] = useState(1);
  // …and to. A tick on another screen announces the new stage before this
  // screen's points have caught up, so it is not always the stage shown.
  const [celebrationTo, setCelebrationTo] = useState<number | null>(null);
  // The stage last celebrated, and when: a stage-up reached by a tick arrives
  // twice -- with the tick (the creature's reaction) and once the points
  // refetch (the effect below) -- and plays once.
  const lastCelebrated = useRef<{ personId: string; to: number; at: number } | null>(null);
  const [lookSheetOpen, setLookSheetOpen] = useState(false);

  const celebrateStage = useCallback((personId: string, from: number, to: number) => {
    const last = lastCelebrated.current;
    if (last && last.personId === personId && last.to === to && Date.now() - last.at < 30_000) return;
    lastCelebrated.current = { personId, to, at: Date.now() };
    setCelebrationFrom(from);
    setCelebrationTo(to);
    setCelebration("evolution");
  }, []);

  // ?child=<person id>: the shortcut on a child's profile opens their tab.
  // Read from the address rather than with useSearchParams, which would
  // need a Suspense boundary around the whole page.
  const wantedChild = useBrowserValue(() => new URLSearchParams(window.location.search).get("child"), null);

  // The tab picked here, else the child the address asks for (Home's cards
  // link with it), else the first.
  const active = pickAccount(accounts, activeId, wantedChild);
  const { data: goals = [] } = usePocketMoneyGoals(active?.id);
  // The history: the newest HISTORY_PAGE, "Mehr" adds as many again. One more
  // than shown is asked for, to know whether "Mehr" has anything to show.
  const [historyShown, setHistoryShown] = useState(HISTORY_PAGE);
  const historyQuery = usePocketMoneyAccountTransactions(active?.id, Math.min(historyShown + 1, HISTORY_MAX));
  const transactions = historyQuery.data ?? [];
  const createWithdrawalRequest = useCreateWithdrawalRequest();
  const updateCreature = useUpdateCreature();
  const updateGoal = useUpdatePocketMoneyGoal();
  const deleteGoal = useDeletePocketMoneyGoal();
  // The account's money requests: every waiting one (Zurückziehen, a
  // parent's Ja / Nein) and the last five answered, rather than every request
  // the account ever had.
  const pendingQuery = useWithdrawalRequests(active?.id, "pending");
  const decidedQuery = useWithdrawalRequests(active?.id, "decided", 5);
  const requests = [...(pendingQuery.data ?? []), ...(decidedQuery.data ?? [])];
  // Not loaded is not "none": the nav badge would still count them.
  const requestsFailed = (pendingQuery.isError && !pendingQuery.data) || (decidedQuery.isError && !decidedQuery.data);
  const pendingRequests = requests.filter((r) => r.status === "pending");
  const requestedGoals = requestedGoalIds(requests);
  // A double tap on "Das kannst du dir kaufen!" asks once (it made two requests).
  const [goalGuard] = useState(createInFlightGuard);
  const [askingGoal, setAskingGoal] = useState<string | null>(null);

  // The child's creature (RFC-017): its own row, switched on by a parent,
  // growing with the task points the child has earned or -- as before, for a
  // child whose creature was set to it -- with the money in this account.
  // Points buy rewards. A child without a creature sees the money only.
  // Waits for the creatures before the first paint, so a child's creature does
  // not pop in after their money; a failed read shows the money alone.
  const { data: creatures, isPending: creaturesPending } = useCreatures();
  const creature = activeCreatureOf(creatures, active?.person_id);
  const { ready: pointsReady, totalsFor } = usePointTotals();
  const { ready: ownedReady, ownedFor } = useOwnedItems();
  // During a festival, its outfit instead of the child's own item (RFC-020 §2.3).
  const festive = useFestivalLook();
  // Sleepy at night, happy once today's tasks are done: one answer for the
  // creature and the stages sheet's current stage.
  const mood = useCreatureMood(active?.person_id);
  const pointThresholds = useGrowthPoints();
  const points = active ? totalsFor(active.person_id) : null;
  const stage = creatureStage({
    creature: creature ?? { grows_with: "money", best_tier: 1 },
    account: active,
    earnedPoints: points?.earned ?? 0,
    pointThresholds,
  });
  const pointsMode = Boolean(creature) && stage.mode === "points";

  // Celebrate a promotion, and record the high-water mark.
  //
  // The stage now follows the balance, so it can go down as well as up.
  // `last_seen_tier` gates the celebration and must therefore track the
  // stage in both directions — otherwise a kid who reaches stage 6,
  // spends down to 4 and saves back to 6 would get no celebration the
  // second time. `best_tier` only ever climbs; that's the whole point of
  // it.
  //
  // In points mode the stage follows the points earned and never shows less
  // than best_tier, so it waits for the points to load -- "not loaded yet"
  // read as "no points" would drop the stage and celebrate it coming back --
  // and a switch from money to points that only brings back a stage reached
  // before is recorded without a celebration.
  useEffect(() => {
    if (!active || !creature) return;
    if (pointsMode && !pointsReady) return;
    // best_tier is written in money mode only: in points mode the stage is
    // the points' own and must be able to go back down (pointsStageWrites).
    const { celebrate, update } = pointsStageWrites({
      stage,
      lastSeenTier: creature.last_seen_tier,
      storedBestTier: creature.best_tier,
    });
    if (celebrate) celebrateStage(active.person_id, creature.last_seen_tier ?? stage.tier - 1, stage.tier);

    if (Object.keys(update).length > 0) {
      updateCreature.mutateAsync({ personId: creature.person_id, change: update }).catch(console.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, creature?.person_id, active?.balance_cents, stage.tier, pointsMode, pointsReady]);

  // Stable callback so re-renders don't reset CelebrationOverlay's
  // dismissal timer mid-animation.
  const handleCelebrationDone = useCallback(() => {
    setCelebration(null);
    setCelebrationTo(null);
  }, []);

  // Today's interest for the "+ N heute" tag, by the family's day (it was
  // UTC: yesterday's interest counted as today's until 01:00 in Berlin).
  const todayInterestCents = interestToday(transactions, new Date(), familyTime.zone);

  // Stage + high-water mark: the balance's in money mode, the points' in
  // points mode (avatarStage).
  const currentTier = stage.tier;
  const bestTier = stage.best;
  const showBestBadge = bestTier > currentTier;

  // When the next allowance lands. Previously nowhere in the UI, which
  // is why a fortnightly allowance that was working perfectly got
  // reported as broken — ten quiet days look identical to a dead cron.
  const nextAllowance =
    active && active.weekly_allowance_cents > 0
      ? nextAllowanceDay(allowanceSchedule(active), familyTime.todayKey())
      : null;

  // Ask a parent to release money for a goal. Previously inline on the
  // primary goal only, with errors going to the console — so a child
  // tapping "ready to buy" on a failure saw no response at all.
  const requestGoalPurchase = (goal: { id: string; name: string; target_amount_cents: number }) => {
    if (!active) return;
    const accountId = active.id;
    // A second tap while the first is on its way does nothing; the server
    // refuses a second waiting request for the same goal as well.
    const run = goalGuard.run(goal.id, () =>
      createWithdrawalRequest.mutateAsync({
        accountId,
        input: {
          amount_cents: goal.target_amount_cents,
          reason: goal.name,
          related_goal_id: goal.id,
        },
      }),
    );
    if (!run) return;
    setAskingGoal(goal.id);
    run
      .then(() => toast.success(t("goalRequestSent")))
      .catch((err: unknown) => {
        if (err instanceof Error && err.message === "already_requested") {
          toast.info(t("goalAlreadyRequested"));
          return;
        }
        console.error("pocket money: goalRequestFailed", err);
        toast.error(t("goalRequestFailed"));
      })
      .finally(() => setAskingGoal((g) => (g === goal.id ? null : g)));
  };

  const openGoalEditor = (goal: PocketMoneyGoal) => {
    setEditingGoal(goal);
    setGoalDialogOpen(true);
  };

  const makeGoalPrimary = (goal: PocketMoneyGoal) => {
    if (!active) return;
    updateGoal
      .mutateAsync({ id: goal.id, accountId: active.id, update: { is_primary: true } })
      .catch((err) => {
        console.error("pocket money: goalUpdateFailed", err);
        toast.error(t("goalUpdateFailed"));
      });
  };

  const confirmDeleteGoal = () => {
    if (!goalPendingDelete || !active) return;
    const goal = goalPendingDelete;
    setGoalPendingDelete(null);
    deleteGoal
      .mutateAsync({ id: goal.id, accountId: active.id })
      .then(() => toast.success(t("goalDeleted", { name: goal.name })))
      .catch((err) => {
        console.error("pocket money: goalDeleteFailed", err);
        toast.error(t("goalDeleteFailed"));
      });
  };

  const primaryGoal = goals.find((g) => g.is_primary && g.status === "active");
  const secondaryGoals = goals.filter((g) => !g.is_primary && g.status === "active");

  const manage = (
    // One row on a phone: the title and a 44 px icon button, not "Verwalten"
    // dropped onto a row of its own (as on the Rewards page).
    <Button asChild variant="outline" size="icon" className="size-11">
      <Link href="/settings/pocket-money" aria-label={t("manage")} title={t("manage")} data-testid="pocket-money-manage">
        <Settings2 className="size-5" aria-hidden="true" />
      </Link>
    </Button>
  );
  const header = (
    <PageHeader
      backHref="/"
      title={t("title")}
      icon={PiggyBank}
      className="max-sm:flex-row max-sm:items-center max-sm:justify-between max-sm:[&>div:last-child]:w-auto max-sm:[&>div:last-child]:shrink-0"
      actions={manage}
    />
  );
  const column = "mx-auto w-full max-w-3xl space-y-6 p-4 md:p-8 safe-area-inset";

  // A failed load is not "no accounts": that told a family with money in
  // the bank to go and set an account up. Said as a failure, with a retry.
  if (accountsQuery.isError && !accountsQuery.data) {
    return (
      <main id="main-content" className={column} data-testid="pocket-money-error">
        {header}
        <ErrorState message={t("accountsLoadFailed")} onRetry={() => void accountsQuery.refetch()} />
      </main>
    );
  }

  if (isPending || creaturesPending) {
    return (
      <main id="main-content" className={column} data-testid="pocket-money-loading" aria-busy="true">
        {header}
        <div className="flex flex-col items-center gap-3">
          <Skeleton className="size-56 rounded-3xl" />
          <Skeleton className="h-14 w-48" />
          <Skeleton className="h-4 w-56" />
        </div>
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </main>
    );
  }

  if (accounts.length === 0) {
    return (
      <main id="main-content" className={column}>
        {header}
        <EmptyState
          icon={PiggyBank}
          title={t("noAccountsYet")}
          description={t("noAccountsHint")}
          action={{ label: t("goToSettings"), onClick: () => router.push("/settings/pocket-money") }}
        />
      </main>
    );
  }

  if (!active) return null;

  const activePerson = people.find((p) => p.id === active.person_id);
  const activeLook = readLook(creature?.look, ownedFor(active.person_id));
  const species = creature?.species ?? "dragon";
  const creatureStyle = creature?.style ?? "classic";

  // A child in points mode needs no money set up: the money part of the page
  // shows only when there is money to show.
  const usesMoney =
    !pointsMode ||
    active.balance_cents > 0 ||
    active.weekly_allowance_cents > 0 ||
    goals.some((g) => g.status === "active") ||
    pendingRequests.length > 0 ||
    requestsFailed;

  const moneySummary = (
    <>
        <BalanceDisplay
          cents={active.balance_cents}
          currency={active.currency}
          todayInterestCents={todayInterestCents}
        />

        {/* When the next allowance lands. The single most-missed piece of
            information on this screen: without it there is no way to tell
            "not due yet" from "the job is broken". */}
        {nextAllowance && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="next-allowance">
            <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
            {(() => {
              const days = daysUntil(nextAllowance, familyTime.todayKey());
              const amount = formatCents(active.weekly_allowance_cents, active.currency, intlLocale);
              if (days === 0) return t("nextAllowanceToday", { amount });
              if (days === 1) return t("nextAllowanceTomorrow", { amount });
              return t("nextAllowanceInDays", {
                amount,
                days,
                date: formatPayDay(nextAllowance, intlLocale),
              });
            })()}
          </p>
        )}
    </>
  );

  return (
    // One column on every screen, the kitchen wall's 1080 × 1920 included:
    // the same type sizes there as everywhere (owner, 2026-12-10), and the
    // history under the goals fills what was its empty lower half.
    <main id="main-content" className={column} data-testid="pocket-money-page" data-child={active.person_id}>
      {header}

      {accounts.length > 1 && (
        <ChildChips
          label={t("chooseChild")}
          value={active.id}
          options={accounts.map((account) => {
            const person = people.find((p) => p.id === account.person_id);
            return {
              id: account.id,
              name: person?.name ?? account.person_id.slice(0, 6),
              color: person?.color ?? "#52736c",
            };
          })}
          onChange={(id) => {
            setActiveId(id);
            setHistoryShown(HISTORY_PAGE);
          }}
        />
      )}

      <div className="flex flex-col items-center text-center space-y-3">
        {/* The creature's name, the child's own, above it -- shown only here,
            on the family's own screens. */}
        {creature && activeLook.name && (
          <p className="max-w-full text-2xl font-bold leading-tight [overflow-wrap:anywhere]" data-testid="creature-name">
            {activeLook.name}
          </p>
        )}
        {/* The child's own avatar: tapping it makes it hop and send up
            hearts (an egg shakes). The look is theirs to change, no PIN.
            It cheers when one of the child's tasks is ticked off anywhere,
            and a new stage reached that way plays the celebration. A child
            without a creature (RFC-017: a parent switches it on) sees their
            money only. */}
        {creature && (
        <ReactingCreature
          personId={active.person_id}
          onStageUp={({ from, to }: StageUp) => celebrateStage(active.person_id, from, to)}
          species={species}
          tier={currentTier}
          style={creatureStyle}
          // The festival's outfit on the avatar only: the editor shows the child's own items.
          look={festive(activeLook)}
          mood={mood}
          size={220}
          tappable
          label={t(`species.${species}.tier${currentTier}` as never)}
          tapLabel={t("tapAvatarAria", { stage: t(`species.${species}.tier${currentTier}` as never) })}
        />
        )}
        {creature && hasDrawnArt(species) && (
          <Button
            variant="ghost"
            size="sm"
            // Waits for the purchases: the editor saves the whole look, and
            // one opened before they load would take worn items off.
            disabled={!ownedReady}
            onClick={() => setLookSheetOpen(true)}
            className="text-muted-foreground"
            data-testid="change-look"
          >
            <Palette className="size-4 mr-1.5" />
            {t("changeLook")}
          </Button>
        )}
        <div className="flex flex-col items-center gap-0.5">
          {activePerson?.name && (
            <p className="text-lg font-semibold text-muted-foreground">{activePerson.name}</p>
          )}
          {/* Stage caption + next-stage hint — explains what the avatar means
              and what saving more will do. Without this the avatar evolution
              isn't legible to a kid (or parent) on first glance. The whole
              caption is tappable; opens the stages sheet so the kid can see
              the full evolution journey + thresholds. */}
          {creature && (
          <button
            type="button"
            onClick={() => setStagesSheetOpen(true)}
            // A visible affordance rather than a 10px instruction telling a
            // child that something is tappable (audit KB-59). The border makes
            // the target legible on its own; the hint text is gone.
            className="flex flex-col items-center gap-0.5 rounded-xl border border-border/70 px-4 py-2 transition hover:bg-white/[0.04] hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-month-primary/50"
            aria-label={t("stagesSheetOpenAria")}
          >
            <p className="text-xl font-bold flex items-center gap-2">
              {t(`species.${species}.tier${currentTier}` as never)}
              {showBestBadge && (
                <span
                  className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-400/15 text-warning-strong"
                  title={t("bestStageTooltip")}
                >
                  <Star className="size-3 fill-current" />
                  {t("bestStageBadge", {
                    stage: t(`species.${species}.tier${bestTier}` as never),
                  })}
                </span>
              )}
            </p>
            {(() => {
              if (stage.next === null) {
                return <p className="text-base font-medium text-muted-foreground">{t("maxStageHint")}</p>;
              }
              const nextStage = t(`species.${species}.tier${stage.next.tier}` as never);
              return (
                <p className="text-base font-medium text-muted-foreground">
                  {stage.mode === "points"
                    ? t("nextStageHintPoints", { stage: nextStage, count: stage.next.at })
                    : t("nextStageHint", {
                        stage: nextStage,
                        amount: formatCents(stage.next.at, active.currency, intlLocale),
                      })}
                </p>
              );
            })()}
          </button>
          )}
        </div>
        {/* The money right here for every child who has some: under the points
            and the rewards it was a screen and a half down a phone, on the
            page named after it. */}
        {usesMoney && moneySummary}
      </div>

      {pointsMode && points && (
        <RewardsPanel personId={active.person_id} personName={activePerson?.name ?? ""} />
      )}

      {usesMoney && (
      <>
      {pointsMode && (
        <h2 className="border-t border-border pt-6 text-center text-lg font-semibold">{t("moneyHeading")}</h2>
      )}

      {/* The child's requests, where the nav badge brings a parent: Ja /
          Nein right here behind the PIN, Zurückziehen for the child. It was
          a banner and a link into Settings. */}
      <MoneyRequests
        requests={requests}
        currency={active.currency}
        personName={activePerson?.name ?? ""}
        failed={requestsFailed}
        onRetry={() => {
          void pendingQuery.refetch();
          void decidedQuery.refetch();
        }}
      />

      {primaryGoal && (
        <GoalCard
          goal={primaryGoal}
          currentBalanceCents={active.balance_cents}
          currency={active.currency}
          variant="primary"
          allowanceCents={active.weekly_allowance_cents}
          allowanceIntervalDays={active.allowance_interval_days ?? 7}
          onReadyToBuy={() => requestGoalPurchase(primaryGoal)}
          requested={requestedGoals.has(primaryGoal.id)}
          asking={askingGoal === primaryGoal.id}
          onEdit={() => openGoalEditor(primaryGoal)}
          onDelete={() => setGoalPendingDelete(primaryGoal)}
        />
      )}

      {/* Stacked, not a sideways strip: the strip cut the names ("Fahrradklinge…")
          and its negative margin panned the whole phone page 8 px sideways. */}
      {secondaryGoals.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2" data-testid="secondary-goals">
          {secondaryGoals.map((g) => (
            <GoalCard
              key={g.id}
              goal={g}
              currentBalanceCents={active.balance_cents}
              currency={active.currency}
              allowanceCents={active.weekly_allowance_cents}
              allowanceIntervalDays={active.allowance_interval_days ?? 7}
              onReadyToBuy={() => requestGoalPurchase(g)}
              requested={requestedGoals.has(g.id)}
              asking={askingGoal === g.id}
              onEdit={() => openGoalEditor(g)}
              onDelete={() => setGoalPendingDelete(g)}
              onMakePrimary={() => makeGoalPrimary(g)}
            />
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Button className="h-auto min-h-11 whitespace-normal" onClick={() => setGoalDialogOpen(true)} data-testid="add-goal">
          <Plus className="size-4 mr-2" />
          {t("addGoal")}
        </Button>
        <Button
          variant="outline"
          className="h-auto min-h-11 whitespace-normal"
          onClick={() => setSpendDialogOpen(true)}
          data-testid="spend"
        >
          <ShoppingBag className="size-4 mr-2" />
          {t("spend")}
        </Button>
      </div>

      <MoneyHistory
        transactions={transactions}
        shown={historyShown}
        currency={active.currency}
        loading={historyQuery.isPending}
        failed={historyQuery.isError && !historyQuery.data}
        onRetry={() => void historyQuery.refetch()}
        onMore={() => setHistoryShown((n) => Math.min(n + HISTORY_PAGE, HISTORY_MAX))}
      />
      </>
      )}

      <GoalAddDialog
        accountId={active.id}
        open={goalDialogOpen}
        goal={editingGoal}
        currency={active.currency}
        onOpenChange={(open) => {
          setGoalDialogOpen(open);
          if (!open) setEditingGoal(null);
        }}
      />

      <ConfirmDestructive
        open={goalPendingDelete !== null}
        onOpenChange={(open) => !open && setGoalPendingDelete(null)}
        title={t("goalDeleteTitle")}
        description={t("goalDeleteDescription", { name: goalPendingDelete?.name ?? "" })}
        confirmLabel={t("goalDelete")}
        onConfirm={confirmDeleteGoal}
      />

      <AmountDialog
        open={spendDialogOpen}
        onOpenChange={setSpendDialogOpen}
        title={t("spend")}
        description={t("spendDialogDescription")}
        amountLabel={t("spendAmountLabel")}
        withReason
        reasonLabel={t("spendReasonLabel")}
        confirmLabel={t("requestSpend")}
        currency={active.currency}
        // More than the balance: said, not refused. The parent decides.
        overBalanceCents={active.balance_cents}
        onConfirm={async (cents, reason) => {
          await createWithdrawalRequest.mutateAsync({
            accountId: active.id,
            input: { amount_cents: cents, reason: reason ?? "" },
          });
          // It closed silently before: say that it went, and to whom.
          toast.success(t("spendSent", { amount: formatCents(cents, active.currency, intlLocale) }));
        }}
        isSubmitting={createWithdrawalRequest.isPending}
      />

      <CelebrationOverlay
        kind={celebration}
        onDone={handleCelebrationDone}
        creature={{
          species,
          style: creatureStyle,
          look: activeLook,
          from: celebrationFrom,
          to: celebrationTo ?? currentTier,
        }}
      />

      {/* A bottom sheet on a phone, the centred dialog from `sm` up (owner, 2026-12-10). */}
      <Dialog open={lookSheetOpen} onOpenChange={setLookSheetOpen}>
        <DialogContent
          className={`flex max-h-[min(90vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] flex-col gap-0 p-0 sm:max-w-2xl ${BOTTOM_SHEET} max-sm:max-h-[min(85vh,var(--bottom-sheet-ceiling))]`}
          data-testid="look-sheet"
        >
          <DialogHeader className={SHEET_HEADING}>
            <DialogTitle>{t("changeLookTitle")}</DialogTitle>
            <DialogDescription>{t("changeLookDescription")}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
            {lookSheetOpen && creature && (
              <CreatureLookEditor
                // A fresh draft each time the sheet opens, or per child.
                key={active.id}
                species={species}
                tier={currentTier}
                style={creatureStyle}
                look={activeLook}
                owned={ownedFor(active.person_id)}
                childName={activePerson?.name ?? ""}
                saving={updateCreature.isPending}
                onCancel={() => setLookSheetOpen(false)}
                onSave={({ style, look }: { style: AvatarStyle; look: CreatureLook }) =>
                  updateCreature
                    .mutateAsync({ personId: creature.person_id, change: { style, look } })
                    .then(() => setLookSheetOpen(false))
                    .catch(() => toast.error(t("avatarStyleSaveFailed")))
                }
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <StagesSheet
        open={stagesSheetOpen}
        onOpenChange={setStagesSheetOpen}
        species={species}
        avatarStyle={creatureStyle}
        look={activeLook}
        stage={stage}
        currency={active.currency}
        mood={mood}
      />
    </main>
  );
}
