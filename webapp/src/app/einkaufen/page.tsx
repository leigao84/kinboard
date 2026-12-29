"use client";

import { useState, useRef, useCallback } from "react";
import { useBrowserValue } from "@/hooks/use-browser-value";
import { motion, AnimatePresence } from "framer-motion";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ShoppingCart,
  Plus,
  Check,
  Package,
  X,
  Loader2,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  RefreshCw,
  Trash2,
  ScanBarcode,
} from "lucide-react";
import { BarcodeScannerDialog } from "@/components/shopping/barcode-scanner-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/error-state";
import { EmptyState } from "@/components/empty-state";
import type { ShoppingItem } from "@/types/database";
import { useShoppingEntry } from "@/components/shopping/use-shopping-entry";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import { useOfflineShopping } from "@/hooks/use-offline-shopping";
import { useIsStandalone } from "@/hooks/use-standalone";
import Link from "next/link";
import { OfflineBanner, OfflineIndicator } from "@/components/offline-banner";
import { CATEGORIES } from "@/lib/shopping-categories";
import { groupByShopOrder, formatAmount } from "@/lib/shopping-list";
import { readEinkaufenEntry } from "@/lib/einkaufen-entry";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useBringLink } from "@/components/shopping/use-bring-link";
import { useShoppingActions } from "@/components/shopping/use-shopping-actions";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { usePageTitle } from "@/hooks/use-page-title";

export default function EinkaufenPage() {
  const t = useTranslations("einkaufen");
  usePageTitle(t("title"));
  // Drives whether the out-of-scope "back" link is rendered at all (see below).
  const isStandalone = useIsStandalone();
  // Where in Tiedenwerk this tab came from, if it came from Tiedenwerk at all.
  // Read after mount: sessionStorage doesn't exist during SSR.
  const enteredFrom = useBrowserValue(readEinkaufenEntry, null);
  const tCommon = useTranslations("common");
  const tShopping = useTranslations("shopping");
  const tCategories = useTranslations("shoppingCategories");
  const intlLocale = useIntlLocale();

  // Fetch items with offline support
  const shopping = useOfflineShopping();
  const { items = [], isLoading, error, refetch, isOnline, isSyncing, isAdding, syncNow, failedItems, discardFailed } = shopping;

  // The shop app is not a Bring! view and never mentions it, but it syncs as
  // it opens and after each change, like /shopping: what a partner adds in
  // the Bring! app is here now, not two minutes later, and what is ticked off
  // here reaches Bring! without anyone opening /shopping.
  // In the shop as on /shopping: a Bring! failure after a change is told once,
  // quietly — the shop app has no status line of its own.
  const bring = useBringLink({
    isOnline,
    onFailure: (state) => toast.warning(state.kind === "signin" ? tShopping("bring.toastSignIn") : tShopping("bring.toastFailed")),
  });

  // Input state
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());

  // Pull-to-refresh state
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const touchStartY = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const PULL_THRESHOLD = 80;

  // Haptic feedback on check (if supported)
  const triggerHaptic = useCallback(() => {
    if ("vibrate" in navigator) {
      navigator.vibrate(10);
    }
  }, []);

  const unitWord = (id: string, count: number) => tShopping(`units.${id}`, { count });
  const actions = useShoppingActions({
    shopping,
    changed: bring.changed,
    done: triggerHaptic,
    messages: {
      addFailed: t("toastAddFailed"),
      toggleFailed: t("toastToggleFailed"),
      deleteFailed: t("toastDeleteFailed"),
      updateFailed: t("toastToggleFailed"),
      itemDeleted: t("itemDeleted"),
      alreadyOnList: (name, amount) => {
        const now = amount && formatAmount(amount.quantity, amount.unit, intlLocale, unitWord);
        return now ? tShopping("alreadyOnListNow", { name, amount: now }) : tShopping("alreadyOnList", { name });
      },
      cleared: (count) => t("toastClearedAll", { count }),
      clearedPartial: () => t("toastClearPartial"),
      undo: tCommon("undo"),
      undoFailed: tCommon("undoFailed"),
    },
  });

  useWakeLock(true);

  // Pull-to-refresh handlers
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (isRefreshing) return;
    const scrollTop = scrollContainerRef.current?.scrollTop ?? 0;
    if (scrollTop <= 0) {
      touchStartY.current = e.touches[0].clientY;
    }
  }, [isRefreshing]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (isRefreshing) return;
    const scrollTop = scrollContainerRef.current?.scrollTop ?? 0;
    if (scrollTop > 0) {
      setPullDistance(0);
      return;
    }

    const currentY = e.touches[0].clientY;
    const diff = currentY - touchStartY.current;

    if (diff > 0) {
      // Apply resistance for more natural feel
      const resistance = 0.4;
      setPullDistance(Math.min(diff * resistance, PULL_THRESHOLD * 1.5));
    }
  }, [isRefreshing]);

  const handleTouchEnd = useCallback(async () => {
    if (isRefreshing) return;

    if (pullDistance >= PULL_THRESHOLD) {
      setIsRefreshing(true);
      setPullDistance(PULL_THRESHOLD);

      try {
        // Bring! first, so what was added or bought there shows in this refresh.
        await bring.syncNow();
        await refetch();
      } finally {
        setIsRefreshing(false);
        setPullDistance(0);
      }
    } else {
      setPullDistance(0);
    }
  }, [pullDistance, isRefreshing, refetch, bring]);

  const entry = useShoppingEntry(actions, 6);
  const { inputRef } = entry;

  const [scannerOpen, setScannerOpen] = useState(false);
  const tScanner = useTranslations("components.barcodeScanner");

  const toggleCategoryCollapse = (categoryKey: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryKey)) {
        next.delete(categoryKey);
      } else {
        next.add(categoryKey);
      }
      return next;
    });
  };

  // Open items by category, in the order of the shop (the same as /shopping):
  // nothing moves while you walk the aisles and somebody adds something.
  const uncheckedItems = items.filter((item) => !item.checked);
  const checkedItems = items.filter((item) => item.checked);
  const groups = groupByShopOrder(uncheckedItems);

  const totalItems = items.length;
  const checkedCount = checkedItems.length;
  const progress = totalItems > 0 ? (checkedCount / totalItems) * 100 : 0;

  const amountLine = (item: ShoppingItem) =>
    [formatAmount(item.quantity, item.unit, intlLocale, unitWord), item.notes?.trim()].filter(Boolean).join(" · ");

  // The back link, when there is somewhere to go back to.
  //
  // This route is the installed shopping app's start_url, and its manifest
  // scopes it to /einkaufen. Following this link from inside the installed
  // app navigates out of that scope, which hands the user to the main
  // Tiedenwerk app and strands them there — the shopping app has no
  // navigation of its own to get back with. In a browser tab the link is
  // still useful, because there the dashboard is where they came from.
  //
  // Standalone alone doesn't mean "the installed shopping app", though: the
  // main Tiedenwerk PWA and kiosk fullscreen browsers match it too, and
  // arriving from the /shopping header there left no way out at all
  // (discussion #289). So a visit entered from inside Tiedenwerk always gets
  // its way back — to the page it came from.
  const backLink = (!isStandalone || enteredFrom !== null) && (
    <Link href={enteredFrom ?? "/"} className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground transition-colors" aria-label={t("backHomeAria")}>
      <ChevronLeft className="size-5" />
    </Link>
  );

  // Loading state — skeleton matching the real page layout
  if (isLoading) {
    return (
      <main id="main-content" className="min-h-page bg-background text-foreground safe-area-inset">
        <header className="sticky top-[var(--safe-top,0px)] z-50 bg-card border-b border-border">
          <div className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3">
              <Skeleton className="size-9 rounded-xl" />
              <div>
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-3 w-20 mt-1" />
              </div>
            </div>
            <Skeleton className="size-9 rounded" />
          </div>
          <div className="h-1 bg-secondary" />
        </header>
        <div className="pt-4 pb-[100px] px-3">
          <div className="flex flex-col gap-4">
            {[1, 2, 3].map((cat) => (
              <div key={cat} className="bg-card/50 rounded-2xl overflow-hidden border border-border/50">
                <div className="flex items-center gap-3 p-3">
                  <Skeleton className="size-9 rounded-xl" />
                  <Skeleton className="h-4 w-24 flex-1" />
                  <Skeleton className="h-5 w-8 rounded-full" />
                </div>
                <div className="px-2 pb-3 flex flex-col gap-2">
                  {[1, 2].map((item) => (
                    <div key={item} className="flex items-center gap-3 py-2">
                      <Skeleton className="size-12 rounded-full" />
                      <div className="flex-1">
                        <Skeleton className="h-5 w-32" />
                        <Skeleton className="h-3 w-20 mt-1" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Skeleton className="h-14 w-full rounded-md" />
        </div>
      </main>
    );
  }

  // Error state: with the header and its way back. It used to be the error
  // card alone, with no way out of an app that has no navigation of its own.
  if (error) {
    return (
      <main id="main-content" className="min-h-page bg-background text-foreground safe-area-inset">
        <header className="sticky top-[var(--safe-top,0px)] z-50 bg-card border-b border-border">
          <div className="flex items-center justify-between gap-2 p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-primary/10">
                <ShoppingCart className="size-5 text-primary" />
              </div>
              <h1 className="text-xl font-medium">{t("title")}</h1>
            </div>
            {backLink}
          </div>
        </header>
        <div className="px-4 py-10">
          <ErrorState icon={ShoppingCart} title={t("errorTitle")} message={t("errorMessage")} onRetry={() => refetch()} />
        </div>
      </main>
    );
  }

  // One row per item, one control to tick it: the round tick, the picture
  // and the name are a single button, so a screen reader hears the item once
  // (it used to hear a tick button and a second "mark as done" button for
  // the same item). The X stays its own control.
  const itemRow = (item: OfflineShoppingItem, done: boolean) => {
    const category = CATEGORIES[item.category ?? ""] ?? CATEGORIES.sonstiges;
    const meta = amountLine(item);
    return (
      <motion.li
        key={item.id}
        layout
        initial={{ opacity: 0, x: -10 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 20, scale: 0.9 }}
        className="flex items-center gap-1 border-b border-border/30 last:border-0"
        data-testid="einkaufen-item"
      >
        <button
          type="button"
          onClick={() => void actions.toggle(item)}
          aria-label={done ? t("uncheckAria", { name: item.name }) : t("checkAria", { name: item.name })}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-2.5 pl-1 pr-2 text-left active:bg-accent/40"
        >
          {done ? (
            <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary" aria-hidden="true">
              <Check className="size-6 text-primary-foreground" />
            </span>
          ) : (
            <span className="flex size-12 shrink-0 items-center justify-center rounded-full border-2 border-muted-foreground/30" aria-hidden="true">
              <span className="size-6 rounded-full border-2" style={{ borderColor: category.color }} />
            </span>
          )}
          {!done && item.image_url && (
            <span className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-muted/30" aria-hidden="true">
              <img
                src={item.image_url}
                alt=""
                className="absolute inset-0 size-full object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                }}
              />
            </span>
          )}
          <span className="min-w-0 flex-1">
            {/* Whole words wrap; a word only breaks when it cannot fit at all
                (overflow-wrap:anywhere split "Geschenkpapi|er"). */}
            <span
              className={`block text-lg font-medium leading-snug [overflow-wrap:break-word] hyphens-auto ${done ? "line-through text-muted-foreground" : ""}`}
              data-testid="einkaufen-item-name"
            >
              {item.name}
            </span>
            {!done && meta && (
              <span className="block text-sm text-muted-foreground tabular-nums [overflow-wrap:break-word]" data-testid="einkaufen-item-quantity">
                {meta}
              </span>
            )}
          </span>
        </button>
        {!done && (
          <button
            type="button"
            onClick={() => void actions.remove(item)}
            aria-label={t("removeAria", { name: item.name })}
            className="shrink-0 size-11 rounded-full flex items-center justify-center text-muted-foreground active:bg-destructive/20 active:text-destructive"
          >
            <X className="size-5" />
          </button>
        )}
      </motion.li>
    );
  };

  return (
    <main id="main-content" className="min-h-page bg-background text-foreground safe-area-inset">
      {/* Sticky, not fixed: the offline banner makes it taller, and the list
          now moves down with it instead of the first category disappearing
          under it — exactly when the shop app is needed, with bad reception
          in a supermarket. */}
      <header className="sticky top-[var(--safe-top,0px)] z-50 bg-card border-b border-border" data-testid="einkaufen-header">
        <div className="flex items-center justify-between gap-2 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="p-2 rounded-xl bg-primary/10">
              <ShoppingCart className="size-5 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-medium">{t("title")}</h1>
                <OfflineIndicator />
              </div>
              <p className="text-sm text-muted-foreground">
                {t("subtitleProgress", { unchecked: uncheckedItems.length, total: totalItems })}
                {progress === 100 && totalItems > 0 && (
                  <span className="text-success-strong ml-1">{t("allDoneSuffix")}</span>
                )}
              </p>
            </div>
          </div>
          {backLink}
        </div>

        <OfflineBanner onSyncClick={syncNow} isSyncing={isSyncing} failedItems={failedItems} onDiscardClick={discardFailed} />

        <div className="h-1 bg-secondary relative">
          <motion.div
            className={`h-full ${progress === 100 ? "bg-success shadow-[0_0_8px_hsl(var(--success)/0.6)]" : "bg-primary"}`}
            initial={{ width: 0 }}
            animate={{ width: `${progress}%` }}
            transition={{ duration: 0.5, ease: "easeOut" }}
          />
        </div>
      </header>

      {/* Pull-to-refresh indicator */}
      <div
        className="fixed top-[calc(88px+var(--safe-top))] left-0 right-0 z-40 flex justify-center pointer-events-none"
        style={{
          transform: `translateY(${Math.min(pullDistance, PULL_THRESHOLD) - 40}px)`,
          opacity: pullDistance > 10 ? 1 : 0,
          transition: pullDistance === 0 ? 'all 0.2s ease-out' : 'none'
        }}
      >
        <div className={`p-3 rounded-full bg-card border border-border elev-md ${isRefreshing ? 'animate-spin' : ''}`}>
          <RefreshCw
            className="size-5 text-primary"
            style={{
              transform: `rotate(${(pullDistance / PULL_THRESHOLD) * 180}deg)`,
              transition: isRefreshing ? 'none' : 'transform 0.1s ease-out'
            }}
          />
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className="pt-3 pb-[calc(100px+var(--safe-bottom,0px))] px-3 min-h-page max-w-2xl mx-auto"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{
          transform: `translateY(${pullDistance}px)`,
          transition: pullDistance === 0 ? 'transform 0.2s ease-out' : 'none'
        }}
      >
        {groups.length === 0 && checkedCount === 0 ? (
          <EmptyState icon={ShoppingCart} title={t("emptyTitle")} description={t("emptyDescription")} className="mt-6" />
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map(({ category: categoryKey, items: categoryItems }) => {
              const category = CATEGORIES[categoryKey];
              const Icon = category.icon;
              const isCollapsed = collapsedCategories.has(categoryKey);
              const listId = `einkaufen-cat-${categoryKey}`;

              return (
                <motion.section
                  key={categoryKey}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-card/50 rounded-2xl overflow-hidden border border-border/50"
                  data-testid="einkaufen-category"
                  data-category={categoryKey}
                >
                  <h2>
                    <button
                      type="button"
                      onClick={() => toggleCategoryCollapse(categoryKey)}
                      aria-expanded={!isCollapsed}
                      aria-controls={listId}
                      className="w-full flex items-center gap-3 p-3 active:bg-accent/50"
                    >
                      <span className="p-2 rounded-xl" style={{ backgroundColor: `${category.color}20` }} aria-hidden="true">
                        <Icon className="size-5" style={{ color: category.color }} />
                      </span>
                      <span className="font-medium flex-1 text-left">{tCategories(category.labelKey)}</span>
                      <Badge variant="outline" className="mr-1">{categoryItems.length}</Badge>
                      {isCollapsed ? (
                        <ChevronDown className="size-5 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <ChevronUp className="size-5 text-muted-foreground" aria-hidden="true" />
                      )}
                    </button>
                  </h2>

                  <AnimatePresence initial={false}>
                    {!isCollapsed && (
                      <motion.div
                        id={listId}
                        initial={{ height: 0 }}
                        animate={{ height: "auto" }}
                        exit={{ height: 0 }}
                        className="overflow-hidden"
                      >
                        <ul className="px-2 pb-2">
                          <AnimatePresence initial={false}>
                            {categoryItems.map((item) => itemRow(item, false))}
                          </AnimatePresence>
                        </ul>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.section>
              );
            })}

            {checkedCount > 0 && (
              <motion.section layout className="bg-card/30 rounded-2xl overflow-hidden border border-border/30" data-testid="einkaufen-done">
                <div className="flex items-center opacity-70">
                  <h2 className="flex-1">
                    <button
                      type="button"
                      onClick={() => toggleCategoryCollapse("__checked__")}
                      aria-expanded={!collapsedCategories.has("__checked__")}
                      aria-controls="einkaufen-done-list"
                      className="w-full flex items-center gap-3 p-3 active:bg-accent/50"
                    >
                      <span className="p-2 rounded-xl bg-primary/10" aria-hidden="true">
                        <Check className="size-5 text-primary" />
                      </span>
                      <span className="font-medium flex-1 text-left">{t("doneSection")}</span>
                      <Badge variant="neutral" className="mr-1 bg-primary/10">{checkedCount}</Badge>
                      {collapsedCategories.has("__checked__") ? (
                        <ChevronDown className="size-5 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <ChevronUp className="size-5 text-muted-foreground" aria-hidden="true" />
                      )}
                    </button>
                  </h2>
                  <button
                    type="button"
                    onClick={() => void actions.clearChecked()}
                    className="shrink-0 size-11 mr-2 flex items-center justify-center rounded-xl text-muted-foreground hover:text-destructive active:bg-destructive/10 transition-colors"
                    aria-label={t("deleteAllDoneAria")}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {!collapsedCategories.has("__checked__") && (
                    <motion.div
                      id="einkaufen-done-list"
                      initial={{ height: 0 }}
                      animate={{ height: "auto" }}
                      exit={{ height: 0 }}
                      className="overflow-hidden opacity-70"
                    >
                      <ul className="px-2 pb-2">
                        <AnimatePresence initial={false}>
                          {checkedItems.map((item) => itemRow(item, true))}
                        </AnimatePresence>
                      </ul>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.section>
            )}
          </div>
        )}
      </div>

      {/* Fixed bottom input, in thumb reach */}
      <div className="fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-2 max-w-2xl mx-auto">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setScannerOpen(true)}
            className="size-14 shrink-0"
            aria-label={tScanner("open")}
            title={tScanner("open")}
            data-testid="einkaufen-scan-barcode"
          >
            <ScanBarcode className="size-6" strokeWidth={1.75} />
          </Button>
          <div className="relative flex-1">
            <Input
              ref={inputRef}
              placeholder={t("inputPlaceholder")}
              aria-label={t("addItemAria")}
              {...entry.field}
              className="h-14 text-lg bg-card border-border pr-14"
            />
            <Button
              size="icon"
              onClick={() => void entry.submit()}
              disabled={!entry.value.trim() || isAdding}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-11"
              aria-label={t("addItemAria")}
            >
              {isAdding ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-5" />}
            </Button>

            {entry.visible && (
              <motion.div
                {...entry.list}
                aria-label={t("addItemAria")}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute bottom-full -left-16 right-0 mb-2 bg-popover border border-border rounded-xl overflow-hidden max-h-64 overflow-y-auto elev-md"
              >
                {entry.results.map((result, index) => {
                  const cat = CATEGORIES[result.category || "sonstiges"];
                  const Icon = cat?.icon || Package;
                  // Quick Add is only for new items (source=custom AND no id)
                  const isQuickAdd = result.source === "custom" && !result.id;

                  return (
                    <button
                      key={result.id || `${result.source}-${index}`}
                      type="button"
                      className="w-full flex items-center gap-3 px-4 py-3 active:bg-accent text-left border-b border-border/50 last:border-0 aria-selected:bg-accent"
                      {...entry.option(result, index)}
                    >
                      {isQuickAdd ? (
                        <span className="size-10 rounded-xl flex items-center justify-center shrink-0 bg-primary/10">
                          <Plus className="size-5 text-primary" />
                        </span>
                      ) : result.thumbnail_url ? (
                        <span className="relative size-10 rounded-xl overflow-hidden shrink-0 bg-muted/30">
                          <img src={result.thumbnail_url} alt="" className="absolute inset-0 size-full object-cover" />
                        </span>
                      ) : (
                        <span className="size-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${cat?.color || "#6b7280"}20` }}>
                          <Icon className="size-5" style={{ color: cat?.color || "#6b7280" }} />
                        </span>
                      )}
                      <span className="flex-1 min-w-0">
                        <span className={`block font-medium truncate ${isQuickAdd ? "text-primary" : ""}`}>
                          {isQuickAdd ? t("quickAdd", { name: result.name }) : result.name}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {isQuickAdd ? t("quickAddDescription") : (cat ? tCategories(cat.labelKey) : t("categoryFallback"))}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </motion.div>
            )}
          </div>
        </div>
      </div>

      <BarcodeScannerDialog open={scannerOpen} onOpenChange={setScannerOpen} onAdd={actions.addScanned} />
    </main>
  );
}
