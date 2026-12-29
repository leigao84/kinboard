"use client";

import { TYPE } from "@/components/type-scale";
import { useGrowthPoints } from "@/hooks/use-point-rewards";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBrowserValue } from "@/hooks/use-browser-value";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Gift, Palette, PawPrint, Settings2, Sparkles, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ChildChips } from "@/components/child-chips";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET, SHEET_HEADING } from "@/components/ui/sheet-placement";
import { ReactingCreature } from "@/components/pocket-money/creature-reaction";
import { CreatureLookEditor } from "@/components/pocket-money/creature-look-editor";
import { CelebrationOverlay } from "@/components/pocket-money/celebration-overlay";
import { StagesSheet } from "@/components/pocket-money/stages-sheet";
import { PointsSummary, RewardsPanel } from "@/components/pocket-money/rewards-panel";
import { useMediaQuery } from "@/hooks/use-fit-to-width";
import { CreatureShop } from "@/components/pocket-money/creature-shop";
import { ShopCard } from "@/components/pocket-money/shop-card";
import { useCreatureMood } from "@/hooks/use-creature-mood";
import {
  usePeople,
  usePocketMoneyAccounts,
  usePointTotals,
  useOwnedItems,
  useCreatures,
  useUpdateCreature,
  useKeyboardShortcuts,
  useSwipeNavigation,
} from "@/hooks";
import { creatureStage } from "@/lib/creatures/stage";
import { creatureChildren, stageProgress } from "@/lib/creatures/surfaces";
import { pointsStageWrites } from "@/lib/pocket-money/points";
import { hasDrawnArt, readLook, SHOP_SLOTS, shopItem, type AvatarStyle, type CreatureLook } from "@/lib/pocket-money/creatures";
import type { StageUp } from "@/lib/pocket-money/creature-reactions";
import { formatCents } from "@/lib/pocket-money/format";
import { formatDay } from "@/lib/format-day";
import type { Creature, Person, PocketMoneyAccount } from "@/types/database";
import { useFestival, useFestivalLook } from "@/hooks/use-festival";
import { useIntlLocale } from "@/hooks/use-intl-locale";

/**
 * Rewards (RFC-017 §4): each child's creature, large, and what their task
 * points buy. One child at a time, chosen at the top; `?child=<person id>`
 * opens a child's tab (the Creatures widget, a profile, a child's own device
 * at start -- lib/device-owner.ts).
 *
 * Only children with a creature switched on are here, and none of it needs a
 * pocket-money account: the points are the child's own (point_person_totals),
 * a reward request needs no PIN, and the creature grows with points unless a
 * parent set it to grow with the money in an account that exists.
 *
 * Redesigned after the page audit of 2026-12-09: on a phone the creature,
 * then the points (what can be spent now), the child's requests (withdraw;
 * a parent's Yes / No behind the settings PIN), the rewards, and the shop as
 * one card whose whole shop opens in a sheet (RFC-017 §5). From `lg` (a
 * tablet in landscape, a desktop, the 1080×1920 wall panel) the creature and
 * the points stand on the left and the rest on the right, with no text under
 * 16 px there.
 */
export default function RewardsPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();
  const t = useTranslations("rewardsPage");
  const router = useRouter();
  const people = usePeople();
  const creatures = useCreatures();
  const children = creatureChildren(people.data, creatures.data);
  const [activeId, setActiveId] = useState<string | null>(null);

  // ?child=<person id>: read from the address, as the pocket-money page
  // does, rather than with useSearchParams and a Suspense boundary around the
  // whole page.
  const wantedChild = useBrowserValue(() => new URLSearchParams(window.location.search).get("child"), null);

  // A failed load is not "no creatures": that would offer a parent the setup
  // for creatures that exist. Said as a failure, with a retry.
  const failed = (people.isError && !people.data) || (creatures.isError && !creatures.data);
  if (failed) {
    return (
      <main id="main-content" className="mx-auto w-full max-w-2xl space-y-6 p-4 md:p-8 safe-area-inset" data-testid="rewards-error">
        <PageHeader backHref="/" className="mb-6" title={t("title")} icon={Gift} />
        <ErrorState
          message={t("loadFailed")}
          onRetry={() => {
            if (people.isError) void people.refetch();
            if (creatures.isError) void creatures.refetch();
          }}
        />
      </main>
    );
  }

  if (people.isPending || creatures.isPending) {
    return (
      <main id="main-content" className="mx-auto w-full max-w-3xl space-y-4 p-4 md:p-8 safe-area-inset lg:max-w-6xl" data-testid="rewards-loading" aria-busy="true">
        <Skeleton className="h-11 w-48" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex flex-col items-center gap-3">
            <Skeleton className="size-56 rounded-3xl" />
            <Skeleton className="h-16 w-full max-w-sm" />
            <Skeleton className="h-14 w-40" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        </div>
      </main>
    );
  }

  if (children.length === 0) {
    return (
      <main id="main-content" className="mx-auto w-full max-w-2xl space-y-6 p-4 md:p-8 safe-area-inset">
        <PageHeader backHref="/" className="mb-6" title={t("title")} icon={Gift} />
        <EmptyState
          icon={PawPrint}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
          action={{ label: t("emptyCta"), onClick: () => router.push("/settings/creatures") }}
        />
      </main>
    );
  }

  // The tab picked here, else the child the address asks for, else the first.
  const active =
    children.find((c) => c.person.id === activeId) ??
    children.find((c) => c.person.id === wantedChild) ??
    children[0];

  return (
    <main
      id="main-content"
      className="mx-auto w-full max-w-3xl space-y-5 p-4 md:p-8 safe-area-inset lg:max-w-6xl"
      data-testid="rewards-page"
      data-child={active.person.id}
    >
      <PageHeader
        backHref="/"
        title={t("title")}
        icon={Gift}
        // One row on a phone too: the title and a 44 px icon button, not
        // "Verwalten" dropped onto a row of its own.
        className="max-sm:flex-row max-sm:items-center max-sm:justify-between max-sm:[&>div:last-child]:w-auto max-sm:[&>div:last-child]:shrink-0"
        actions={
          <Button asChild variant="outline" size="icon" className="size-11">
            <Link href="/settings/creatures" aria-label={t("manage")} title={t("manage")} data-testid="rewards-manage">
              <Settings2 className="size-5" aria-hidden="true" />
            </Link>
          </Button>
        }
      />

      {children.length > 1 && (
        <ChildChips
          label={t("chooseChild")}
          options={children.map(({ person }) => person)}
          value={active.person.id}
          onChange={setActiveId}
        />
      )}

      {/* Keyed by child: the sheets, the draft look and the celebration
          belong to one child and start over for the next. */}
      <ChildRewards key={active.person.id} person={active.person} creature={active.creature} />
    </main>
  );
}

type CelebrationKind = "evolution";

function ChildRewards({ person, creature }: { person: Person; creature: Creature }) {
  const t = useTranslations("rewardsPage");
  const intlLocale = useIntlLocale();
  const tPM = useTranslations("pocketMoney");
  const tShop = useTranslations("shop");
  const { data: accounts = [] } = usePocketMoneyAccounts();
  const account: PocketMoneyAccount | undefined = accounts.find((a) => a.person_id === person.id);
  const { ready: pointsReady, totalsFor } = usePointTotals();
  const { ready: ownedReady, ownedFor } = useOwnedItems();
  const owned = ownedFor(person.id);
  const updateCreature = useUpdateCreature();
  const mood = useCreatureMood(person.id);
  const pointThresholds = useGrowthPoints();

  const totals = totalsFor(person.id);
  const stage = creatureStage({ creature, account, earnedPoints: totals.earned, pointThresholds });
  const pointsMode = stage.mode === "points";
  const species = creature.species;
  const style = creature.style ?? "classic";
  const look = readLook(creature.look, owned);
  const festive = useFestivalLook();
  const festival = useFestival();
  const stageName = (tier: number) => tPM(`species.${species}.tier${tier}` as never);
  const currency = account?.currency ?? "EUR";
  const shopOn = creature.shop_enabled && hasDrawnArt(species);

  const [lookOpen, setLookOpen] = useState(false);
  const [stagesOpen, setStagesOpen] = useState(false);
  const inlineShop = useMediaQuery("(min-width: 768px)");
  const [shopOpen, setShopOpen] = useState(false);
  const [celebration, setCelebration] = useState<CelebrationKind | null>(null);
  const [celebrationFrom, setCelebrationFrom] = useState(1);
  const [celebrationTo, setCelebrationTo] = useState<number | null>(null);
  // A stage-up reached by a tick arrives twice -- with the tick (the
  // creature's reaction) and once the points refetch (the effect below) --
  // and plays once, as on the pocket-money page.
  const lastCelebrated = useRef<{ to: number; at: number } | null>(null);

  const celebrateStage = useCallback((from: number, to: number) => {
    const last = lastCelebrated.current;
    if (last && last.to === to && Date.now() - last.at < 30_000) return;
    lastCelebrated.current = { to, at: Date.now() };
    setCelebrationFrom(from);
    setCelebrationTo(to);
    setCelebration("evolution");
  }, []);

  // Record the stage shown and celebrate a new one: the same rule as the
  // pocket-money page (pointsStageWrites), so the two pages agree on what was
  // seen. Waits for the points in points mode -- "not loaded yet" read as "no
  // points" would drop the stage and celebrate it coming back.
  useEffect(() => {
    if (pointsMode && !pointsReady) return;
    const { celebrate, update } = pointsStageWrites({
      stage,
      lastSeenTier: creature.last_seen_tier,
      storedBestTier: creature.best_tier,
    });
    if (celebrate) celebrateStage(creature.last_seen_tier ?? stage.tier - 1, stage.tier);
    if (Object.keys(update).length > 0) {
      updateCreature.mutateAsync({ personId: person.id, change: update }).catch(console.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person.id, account?.balance_cents, stage.tier, pointsMode, pointsReady]);

  const handleCelebrationDone = useCallback(() => {
    setCelebration(null);
    setCelebrationTo(null);
  }, []);

  const progressValue = pointsMode ? totals.earned : (account?.balance_cents ?? 0);
  const progress = stageProgress(stage, progressValue);
  const shownLook = festive(look);

  // A festival outfit over something the child bought and wears: say so,
  // with the way to switch it off for this creature (look.festive = "off",
  // the same switch as in Change look), so "Kappe ✓ Angezogen" in the shop
  // and a Santa hat on the avatar do not contradict each other unexplained.
  const covered = ownedReady
    ? SHOP_SLOTS.filter((slot) => look[slot] && shownLook[slot] !== look[slot] && shopItem(look[slot]))
        .map((slot) => tShop(`items.${look[slot]}` as never))
    : [];
  const creatureName = look.name || person.name;
  const festiveEnd = festival?.end ? formatDay(new Date(`${festival.end}T12:00:00Z`), intlLocale, "dayMonth", "UTC") : null;
  const festiveOff = () => {
    const next: CreatureLook = { ...look, festive: "off" };
    updateCreature
      .mutateAsync({ personId: person.id, change: { look: next } })
      .catch(() => toast.error(t("festiveOffFailed")));
  };

  return (
    <>
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="space-y-5">
          <section className="flex flex-col items-center space-y-3 text-center" aria-labelledby="creature-heading" data-testid="rewards-creature">
            {look.name && (
              <p className="max-w-full text-2xl font-bold leading-tight [overflow-wrap:anywhere]" data-testid="creature-name">
                {look.name}
              </p>
            )}
            <ReactingCreature
              personId={person.id}
              onStageUp={({ from, to }: StageUp) => celebrateStage(from, to)}
              species={species}
              tier={stage.tier}
              style={style}
              // The festival's outfit on the avatar only: the editor and the shop show the child's own items.
              look={festive(look)}
              mood={mood}
              size={220}
              tappable
              label={stageName(stage.tier)}
              tapLabel={tPM("tapAvatarAria", { stage: stageName(stage.tier) })}
            />
            {covered.length > 0 && (
              <p className={`max-w-sm ${TYPE.meta}`} data-testid="festive-covers">
                <Sparkles className="mr-1.5 inline size-4 -translate-y-px text-month-primary" aria-hidden="true" />
                <span>
                  {festiveEnd
                    ? t("festiveCovers", { date: festiveEnd, name: creatureName, items: covered.join(", ") })
                    : t("festiveCoversNow", { name: creatureName, items: covered.join(", ") })}
                </span>
                <Button
                  variant="link"
                  className="h-auto min-h-11 px-1 py-0 align-middle"
                  disabled={updateCreature.isPending}
                  onClick={festiveOff}
                  data-testid="festive-off"
                >
                  {t("festiveOff", { name: creatureName })}
                </Button>
              </p>
            )}
            {hasDrawnArt(species) && (
              <Button
                variant="ghost"
                // Waits for the purchases: the editor saves the whole look, and
                // one opened before they load would take worn items off.
                disabled={!ownedReady}
                onClick={() => setLookOpen(true)}
                className="min-h-11 text-muted-foreground"
                data-testid="change-look"
              >
                <Palette className="size-4 mr-1.5" />
                {tPM("changeLook")}
              </Button>
            )}
            <h2 id="creature-heading" className={`${TYPE.section} text-muted-foreground`}>
              {person.name}
            </h2>
            <button
              type="button"
              onClick={() => setStagesOpen(true)}
              className="flex w-full max-w-sm flex-col items-center gap-1.5 rounded-2xl border border-border/70 bg-card px-4 py-3 transition-colors hover:bg-accent/50 hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-month-primary/50"
              // The visible stage and next step are the button's name; what it
              // opens is said after them, not instead of them.
              aria-haspopup="dialog"
              aria-describedby="stage-button-hint"
              data-testid="stage-button"
            >
              <span className="text-xl font-bold flex items-center gap-2" data-testid="stage-name">
                {stageName(stage.tier)}
                {stage.best > stage.tier && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${TYPE.chip} bg-amber-400/15 text-warning-strong`}
                    title={tPM("bestStageTooltip")}
                  >
                    <Star className="size-3 fill-current" aria-hidden="true" />
                    {tPM("bestStageBadge", { stage: stageName(stage.best) })}
                  </span>
                )}
              </span>
              <Progress
                value={progress}
                className="h-2 w-full"
                aria-label={t("stageProgressAria", { percent: progress })}
                data-testid="stage-progress"
              />
              <span className="text-sm font-medium text-muted-foreground">
                {stage.next === null
                  ? tPM("maxStageHint")
                  : pointsMode
                    ? tPM("nextStageHintPoints", { stage: stageName(stage.next.tier), count: stage.next.at })
                    : tPM("nextStageHint", { stage: stageName(stage.next.tier), amount: formatCents(stage.next.at, currency, intlLocale) })}
              </span>
              <span id="stage-button-hint" className="sr-only">{tPM("stagesSheetOpenAria")}</span>
            </button>
          </section>

          <PointsSummary personId={person.id} />
        </div>

        <div className="space-y-6">
          <RewardsPanel personId={person.id} personName={person.name} showPoints={false} />

          {/* The full catalogue is inline again. Keep the dedicated shop dialog
              available without mounting two copies of the purchase controls. */}
          {shopOn && ownedReady && pointsReady && (
            <ShopCard
              showIdeas={!inlineShop}
              name={creatureName}
              species={species}
              tier={stage.tier}
              style={style}
              look={look}
              owned={owned}
              available={totals.available}
              onOpen={() => setShopOpen(true)}
            />
          )}
          {shopOn && ownedReady && pointsReady && inlineShop && !shopOpen && (
            <CreatureShop
              personId={person.id}
              name={creatureName}
              species={species}
              tier={stage.tier}
              style={style}
              look={look}
              owned={owned}
              totals={totals}
              showHeading={false}
            />
          )}
          {shopOn && !(ownedReady && pointsReady) && <Skeleton className="h-48 w-full" data-testid="creature-shop-loading" />}
        </div>
      </div>

      {shopOn && (
        <Dialog open={shopOpen} onOpenChange={setShopOpen}>
          <DialogContent
            className={`flex max-h-[min(85vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] flex-col gap-0 p-0 sm:max-w-2xl ${BOTTOM_SHEET}`}
            data-testid="shop-sheet"
            // A purchase toast offers "Anziehen": tapping it must not count as
            // a tap outside the sheet (globals.css lets the toast take the tap).
            data-toasts-reachable=""
            onInteractOutside={(e) => {
              if ((e.target as Element | null)?.closest?.("[data-sonner-toaster]")) e.preventDefault();
            }}
          >
            <DialogHeader className={SHEET_HEADING}>
              <DialogTitle>{t("shopSheetTitle", { name: creatureName })}</DialogTitle>
              <DialogDescription>{tShop("intro", { name: creatureName })}</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 sm:px-6">
              {/* It waits for the purchases (and the points), as Change look does:
                  before they load every item would offer "Buy", an owned one too. */}
              {ownedReady && pointsReady && (
                <CreatureShop
                  personId={person.id}
                  name={creatureName}
                  species={species}
                  tier={stage.tier}
                  style={style}
                  look={look}
                  owned={owned}
                  totals={totals}
                  showHeading={false}
                />
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      <CelebrationOverlay
        kind={celebration}
        onDone={handleCelebrationDone}
        creature={{ species, style, look, from: celebrationFrom, to: celebrationTo ?? stage.tier }}
      />

      {/* A bottom sheet on a phone, the centred dialog from `sm` up (owner, 2026-12-10), as on the Taschengeld page. */}
      <Dialog open={lookOpen} onOpenChange={setLookOpen}>
        <DialogContent
          className={`flex max-h-[min(90vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] flex-col gap-0 p-0 sm:max-w-2xl ${BOTTOM_SHEET} max-sm:max-h-[min(85vh,var(--bottom-sheet-ceiling))]`}
          data-testid="look-sheet"
        >
          <DialogHeader className={SHEET_HEADING}>
            <DialogTitle>{tPM("changeLookTitle")}</DialogTitle>
            <DialogDescription>{tPM("changeLookDescription")}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
            {lookOpen && (
              <CreatureLookEditor
                species={species}
                tier={stage.tier}
                style={style}
                look={look}
                owned={owned}
                childName={person.name}
                saving={updateCreature.isPending}
                onCancel={() => setLookOpen(false)}
                onSave={({ style: nextStyle, look: nextLook }: { style: AvatarStyle; look: CreatureLook }) =>
                  updateCreature
                    .mutateAsync({ personId: person.id, change: { style: nextStyle, look: nextLook } })
                    .then(() => setLookOpen(false))
                    .catch(() => toast.error(tPM("avatarStyleSaveFailed")))
                }
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <StagesSheet
        open={stagesOpen}
        onOpenChange={setStagesOpen}
        species={species}
        avatarStyle={style}
        look={look}
        stage={stage}
        currency={currency}
        mood={mood}
      />
    </>
  );
}
