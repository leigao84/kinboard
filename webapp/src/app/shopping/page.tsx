"use client";

import { useState, useRef } from "react";
import { useShowSaved } from "@/hooks/use-show-saved";
import { useBrowserValue } from "@/hooks/use-browser-value";
import Link from "next/link";
import { toast } from "sonner";
import { BusyIcon } from "@/components/busy-icon";
import { BarcodeScannerDialog } from "@/components/shopping/barcode-scanner-dialog";
import { useTranslations, useLocale } from "next-intl";
import { LOCALES } from "@/i18n/locales";
import { useFamilyStore } from "@/stores/family-store";
import {
  ShoppingCart,
  Plus,
  Trash2,
  Check,
  Package,
  Loader2,
  ChefHat,
  MoreVertical,
  Link2,
  Mic,
  ScanBarcode,
  ShoppingBasket,
  Smartphone,
  Eye,
  EyeOff,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useShoppingEntry } from "@/components/shopping/use-shopping-entry";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import {
  useKeyboardShortcuts,
  useSwipeNavigation,
  useSaveToCatalog,
  useOfflineShopping,
  usePeople,
} from "@/hooks";
import { ShoppingInstallPrompt } from "@/components/shopping-install-prompt";
import { PageHeader } from "@/components/page-header";
import { OfflineBanner } from "@/components/offline-banner";
import { LoadingStatus } from "@/components/loading-status";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CATEGORIES } from "@/lib/shopping-categories";
import { groupByShopOrder, formatAmount } from "@/lib/shopping-list";
import { parseShoppingInput } from "@/lib/shopping-input";
import { cn } from "@/lib/utils";
import { PersonAvatar } from "@/components/person-avatar";
import { markEinkaufenEntry } from "@/lib/einkaufen-entry";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { ShoppingItemSheet } from "@/components/shopping/shopping-item-sheet";
import { ImageSearchDialog } from "@/components/shopping/image-search-dialog";
import { BringStatus } from "@/components/shopping/bring-status";
import { useBringLink } from "@/components/shopping/use-bring-link";
import { useShoppingActions, type ItemPatch } from "@/components/shopping/use-shopping-actions";
import { TYPE } from "@/components/type-scale";

// Minimal Web Speech API surface — feature-detected, no external types.
interface MinimalSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognitionCtor = new () => MinimalSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/*
  The kitchen wall (1080×1920, portrait): two columns of categories, item text
  of 20 px and more, ticks a finger finds from a step away. Written out in
  full — `[@media(min-width:1000px)_and_(orientation:portrait)]:` — because
  Tailwind only generates classes it finds whole in the source.
*/

/**
 * /shopping: the household's shopping list on the tablet, the kitchen wall
 * and the desktop. The list is the page: one line to add, the categories in
 * the order of the shop, one compact row per item, and one sheet with
 * everything about an item. The shop itself is /einkaufen, the phone app.
 */
export default function ShoppingPage() {
  // Enable keyboard shortcuts and swipe navigation
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("shopping");
  const tPrompt = useTranslations("components.shoppingPrompt");
  const tCommon = useTranslations("common");
  const tCategories = useTranslations("shoppingCategories");
  const tScanner = useTranslations("components.barcodeScanner");

  const shopping = useOfflineShopping();
  const { items = [], isLoading, error, refetch, isOnline, isSyncing, isAdding, syncNow, failedItems, discardFailed } = shopping;
  const saveToCatalog = useSaveToCatalog();
  const { data: people = [] } = usePeople();
  const { family } = useFamilyStore();
  const intlLocale = useIntlLocale();
  const personById = (id: string | null | undefined) => (id ? people.find((p) => p.id === id) ?? null : null);

  // Bring!: synced as the page opens and shortly after every change here.
  const bring = useBringLink({
    isOnline,
    onFailure: (state) => toast.warning(state.kind === "signin" ? t("bring.toastSignIn") : t("bring.toastFailed")),
  });

  const unitWord = (id: string, count: number) => t(`units.${id}`, { count });
  const actions = useShoppingActions({
    shopping,
    changed: bring.changed,
    messages: {
      addFailed: t("toastAddFailed"),
      toggleFailed: t("toastToggleFailed"),
      deleteFailed: t("toastDeleteFailed"),
      updateFailed: t("toastUpdateFailed"),
      itemDeleted: t("itemDeleted"),
      alreadyOnList: (name, amount) => {
        const now = amount && formatAmount(amount.quantity, amount.unit, intlLocale, unitWord);
        return now ? t("alreadyOnListNow", { name, amount: now }) : t("alreadyOnList", { name });
      },
      cleared: (count) => t("toastClearedAll", { count }),
      clearedPartial: (deleted, total) => t("toastClearedPartial", { deleted, total }),
      undo: tCommon("undo"),
      undoFailed: tCommon("undoFailed"),
    },
  });

  const locale = useLocale();
  const [isListening, setIsListening] = useState(false);
  const speechSupported = useBrowserValue(() => getSpeechRecognitionCtor() !== null, false);
  const recognitionRef = useRef<MinimalSpeechRecognition | null>(null);

  const [showChecked, setShowChecked] = useState(true);
  const [sheetItemId, setSheetItemId] = useState<string | null>(null);
  const [imageItem, setImageItem] = useState<OfflineShoppingItem | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const entry = useShoppingEntry(actions);
  const { inputRef } = entry;

  const handleVoiceInput = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    if (isListening) {
      recognitionRef.current?.stop();
      return;
    }
    const recognition = new Ctor();
    recognition.lang = LOCALES.find((l) => l.code === locale)?.bcp47 ?? "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? "";
      if (transcript) {
        entry.change(transcript);
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  const showSaved = useShowSaved();
  const handleSave = async (item: OfflineShoppingItem, patch: ItemPatch) => {
    const ok = await actions.save(item, patch);
    if (ok) showSaved(item.id);
    // A category picked by hand teaches the catalogue, as the old menu did.
    if (ok && patch.category && item.catalog_item_id) {
      saveToCatalog.mutate({ name: item.name, category: patch.category, source: "custom" });
    }
    return ok;
  };

  const handlePickImage = async (url: string) => {
    const item = imageItem;
    if (!item) return;
    // One toast on failure, the picture-specific one.
    if (!(await actions.save(item, { image_url: url }, t("toastImageUpdateFailed")))) return;
    setImageItem(null);
    // Best effort: the picture is offered for the same item next time.
    const baseName = parseShoppingInput(item.name).name || item.name;
    saveToCatalog.mutate({ name: baseName, image_url: url, thumbnail_url: url, category: item.category, source: "custom" });
  };

  const groups = groupByShopOrder(items, { includeChecked: showChecked });
  const totalItems = items.length;
  const checkedItems = items.filter((i) => i.checked).length;
  const uncheckedItems = totalItems - checkedItems;
  const sheetItem = sheetItemId ? items.find((i) => i.id === sheetItemId) ?? null : null;

  const amountLine = (item: OfflineShoppingItem) =>
    [formatAmount(item.quantity, item.unit, intlLocale, unitWord), item.notes?.trim()].filter(Boolean).join(" · ");

  if (isLoading) {
    return (
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-6xl mx-auto safe-area-inset">
          <PageHeader icon={ShoppingCart} title={t("title")} backHref="/" className="mb-6" subtitle={<Skeleton className="h-4 w-32" />} />
          <LoadingStatus />
          <Skeleton className="h-14 w-full rounded-xl mb-6" />
          <div className="md:columns-2 xl:columns-3 gap-4">
            {[1, 2, 3].map((i) => (
              <Card key={i} className="mb-4 break-inside-avoid">
                <CardContent className="p-4 flex flex-col gap-3">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-6xl mx-auto safe-area-inset">
          <PageHeader icon={ShoppingCart} title={t("title")} backHref="/" className="mb-6" />
          <ErrorState icon={ShoppingCart} title={t("errorTitle")} message={t("errorMessage")} onRetry={() => refetch()} retryLabel={t("errorRetry")} />
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="min-h-page relative overflow-hidden">
      <div className="page-gradient" />

      <div className="relative z-10 flex flex-col p-4 md:p-8 max-w-6xl [@media(min-width:1000px)_and_(orientation:portrait)]:max-w-none mx-auto safe-area-inset">
        <PageHeader
          icon={ShoppingCart}
          title={t("title")}
          subtitle={
            // On a phone the Bring! line sits under the count, not cut off beside the title.
            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 whitespace-normal">
              <span>{t("subtitleProgress", { unchecked: uncheckedItems, total: totalItems })}</span>
              {totalItems > 0 && (
                <span aria-hidden="true" className="my-auto h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${100 * checkedItems / totalItems}%` }} />
                </span>
              )}
              <BringStatus state={bring.state} />
            </span>
          }
          backHref="/"
          className="mb-6"
          actions={
            <div className="flex items-center gap-1">
              {/*
                A permanent way into the standalone shopping app.

                It used to be reachable only from the install banner, which
                sets a one-year dismissal cookie — so dismissing it once made
                /einkaufen unreachable for a year. The route has no navigation
                of its own either (it's in NO_NAV_PATHS). Living in the header
                means it stays findable whether or not anyone wants the banner.

                A real document load, like the install prompt's own button:
                /einkaufen carries its own manifest, and the browser only
                weighs up what to install for the document it actually loaded.
              */}
              <Button
                variant="ghost"
                size="sm"
                className="h-11 max-sm:h-12 max-sm:rounded-full max-sm:bg-primary max-sm:px-5 max-sm:font-semibold max-sm:text-primary-foreground max-sm:hover:bg-primary/90 max-sm:hover:text-primary-foreground sm:h-9"
                asChild
              >
                <a href="/einkaufen" onClick={markEinkaufenEntry}>
                  {/* On a phone it is what one taps at the shop's door. */}
                  <ShoppingBasket className="!size-5 sm:hidden" strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-base sm:hidden">{tPrompt("inStore")}</span>
                  <Smartphone className="mr-2 hidden sm:block" aria-hidden="true" />
                  <span className="hidden sm:inline">{tPrompt("openStandalone")}</span>
                </a>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-11 sm:size-9" aria-label={t("moreActions")} data-testid="shopping-more">
                    <MoreVertical className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setShowChecked((v) => !v)} disabled={checkedItems === 0}>
                    {showChecked ? <EyeOff className="size-4 mr-2" /> : <Eye className="size-4 mr-2" />}
                    {showChecked ? t("hideChecked") : t("showAll")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => void actions.clearChecked()}
                    disabled={checkedItems === 0}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="size-4 mr-2" />
                    {t("deleteCheckedCount", { count: checkedItems })}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/settings/bring">
                      <Link2 className="size-4 mr-2" />
                      {bring.connected ? t("bringSettings") : t("connectBring")}
                    </Link>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        />

        <OfflineBanner onSyncClick={syncNow} isSyncing={isSyncing} failedItems={failedItems} onDiscardClick={discardFailed} className="mb-4 rounded-lg overflow-hidden" />

        {/* One line to add: amount, unit and note come from what is typed
            ("2kg Kartoffeln Bio") and are changed in the item's sheet. */}
        <div className="relative mb-6">
          <Card className="quick-entry">
            <CardContent className="flex items-center gap-2 p-2 sm:p-3">
              <Input
                ref={inputRef}
                placeholder={t("inputPlaceholder")}
                aria-label={t("inputLabel")}
                {...entry.field}
                className="h-11 min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0 [@media(min-width:1000px)_and_(orientation:portrait)]:h-14"
                data-testid="shopping-add-input"
              />
              {entry.loading && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                onClick={() => setScannerOpen(true)}
                aria-label={tScanner("open")}
                title={tScanner("open")}
                data-testid="shopping-scan-barcode"
              >
                <ScanBarcode className="size-5" strokeWidth={1.75} />
              </Button>
              {speechSupported && (
                <Button
                  type="button"
                  variant={isListening ? "default" : "ghost"}
                  size="icon"
                  className="size-11 shrink-0"
                  onClick={handleVoiceInput}
                  aria-label={isListening ? t("voiceStop") : t("voiceStart")}
                  title={isListening ? t("voiceStop") : t("voiceStart")}
                >
                  <Mic className={cn("size-5", isListening && "animate-pulse")} strokeWidth={1.75} />
                </Button>
              )}
              <Button
                aria-label={t("addItemAria")}
                className="size-11 shrink-0"
                size="icon"
                onClick={() => void entry.submit()}
                disabled={!entry.value.trim() || isAdding}
              >
                <BusyIcon busy={isAdding} icon={Plus} className="size-5" />
              </Button>
            </CardContent>
          </Card>

          {/* The whole width of the add line, not the field's: on a phone the
              field alone left the suggestions 164 px and cut every name. */}
          {entry.visible && (
            <div
              {...entry.list}
              aria-label={t("inputLabel")}
              className="absolute left-0 right-0 top-full z-[100] mt-1 max-h-80 overflow-y-auto rounded-xl border bg-popover elev-md"
            >
              {entry.results.map((result, index) => {
                const cat = CATEGORIES[result.category || "sonstiges"];
                const Icon = cat?.icon || Package;
                // Quick Add is only for new items (source=custom AND no id).
                const isQuickAdd = result.source === "custom" && !result.id;
                return (
                  <button
                    key={result.id || `${result.source}-${index}`}
                    type="button"
                    className={cn(
                      "flex w-full items-center gap-3 border-b border-border/50 px-3 py-2.5 text-left transition-colors last:border-0 hover:bg-accent aria-selected:bg-accent",
                      isQuickAdd && "bg-primary/5"
                    )}
                    {...entry.option(result, index)}
                  >
                    {isQuickAdd ? (
                      <span className="flex size-8 shrink-0 items-center justify-center rounded bg-primary/10">
                        <Plus className="size-4 text-primary" />
                      </span>
                    ) : result.thumbnail_url ? (
                      <span className="relative size-8 shrink-0 overflow-hidden rounded bg-muted/20">
                        <img
                          src={result.thumbnail_url}
                          alt=""
                          className="absolute inset-0 size-full object-cover object-center"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = "none";
                          }}
                        />
                      </span>
                    ) : (
                      <span className="flex size-8 shrink-0 items-center justify-center rounded" style={{ backgroundColor: `${cat?.color || "#6b7280"}20` }}>
                        <Icon className="size-4" style={{ color: cat?.color || "#6b7280" }} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={cn("block font-medium [overflow-wrap:anywhere]", isQuickAdd && "text-primary")}>
                        {isQuickAdd ? t("quickAdd", { name: result.name }) : result.name}
                      </span>
                      <span className={cn("block", TYPE.meta)}>
                        {isQuickAdd
                          ? t("quickAddDescription")
                          : (cat ? tCategories(cat.labelKey) : t("categoryFallback")) + (result.source === "bring" ? t("bringSourceSuffix") : "")}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* The list is the page: it scrolls with it, no box with its own scrollbar. */}
        {groups.length === 0 ? (
          totalItems > 0 && !showChecked ? (
            <EmptyState
              icon={Check}
              title={t("emptyAllDoneTitle")}
              description={t("emptyAllDoneCheckedHidden", { count: checkedItems })}
              action={{ label: t("emptyAllDoneShowAction"), onClick: () => setShowChecked(true), calm: true }}
            />
          ) : (
            <EmptyState
              icon={ShoppingCart}
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              action={{ label: t("emptyAction"), onClick: () => inputRef.current?.focus() }}
            />
          )
        ) : (
          <>
            {totalItems > 0 && uncheckedItems === 0 && (
              <EmptyState
                icon={Check}
                title={t("emptyAllDoneTitle")}
                description={t("emptyAllDoneVisibleDescription")}
                action={{ label: t("emptyAllDoneDeleteAction"), onClick: () => void actions.clearChecked(), calm: true }}
                className="mb-6"
              />
            )}
            <div
              className="gap-4 md:columns-2 xl:columns-3 [@media(min-width:1000px)_and_(orientation:portrait)]:columns-2 [@media(min-width:1000px)_and_(orientation:portrait)]:gap-6"
              data-testid="shopping-categories"
            >
              {groups.map(({ category: key, items: categoryItems }) => {
                const category = CATEGORIES[key];
                const open = categoryItems.filter((i) => !i.checked).length;
                return (
                  <section
                    key={key}
                    aria-labelledby={`shopping-cat-${key}`}
                    // Padding, not margin: WebKit carries a bottom margin over a column break and starts the next column 16 px low.
                    className="break-inside-avoid pb-4 [@media(min-width:1000px)_and_(orientation:portrait)]:pb-6"
                    data-testid="shopping-category"
                    data-category={key}
                  >
                    <Card className={cn(open === 0 && "bg-muted/20")}>
                      <CardContent className="p-0">
                        <div className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
                          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: category.color }} aria-hidden="true" />
                          <h2
                            id={`shopping-cat-${key}`}
                            className={cn("min-w-0", TYPE.section)}
                          >
                            {tCategories(category.labelKey)}
                          </h2>
                          <span className={cn("household-count", TYPE.count)} data-testid="shopping-group-count">
                            {open > 0 ? t("openCount", { count: open }) : t("allDoneShort")}
                          </span>
                        </div>
                        <ul className="px-1 pb-1">
                          {categoryItems.map((item) => {
                            const meta = amountLine(item);
                            const person = personById(item.added_by);
                            const pending = item._syncStatus !== "synced";
                            return (
                              <li
                                key={item.id}
                                className={cn(
                                  "press-row flex items-center gap-1 rounded-lg border-b border-border/40 last:border-b-0",
                                  "min-h-[52px] [@media(min-width:1000px)_and_(orientation:portrait)]:min-h-[72px]",
                                  pending && "ring-2 ring-inset ring-primary/40"
                                )}
                                data-testid="shopping-item"
                                data-entry={item.id}
                                data-checked={item.checked ? "" : undefined}
                              >
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={!!item.checked}
                                  aria-label={item.name}
                                  onClick={() => void actions.toggle(item)}
                                  className="flex size-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(min-width:1000px)_and_(orientation:portrait)]:size-16"
                                  data-testid="shopping-item-tick"
                                >
                                  <span
                                    className={cn(
                                      "flex size-6 items-center justify-center rounded-md border-2 transition-colors [@media(min-width:1000px)_and_(orientation:portrait)]:size-9",
                                      item.checked ? "border-month-primary bg-month-primary text-primary-foreground" : "border-input"
                                    )}
                                    style={item.checked ? undefined : { borderColor: category.color }}
                                    aria-hidden="true"
                                  >
                                    {item.checked && <Check className="size-4 [@media(min-width:1000px)_and_(orientation:portrait)]:size-6" strokeWidth={3} />}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSheetItemId(item.id)}
                                  aria-haspopup="dialog"
                                  aria-label={t("editItemAria", { name: item.name })}
                                  className={cn(
                                    "flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg py-1.5 pr-2 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                    item.checked && "text-muted-foreground"
                                  )}
                                  data-testid="shopping-item-open"
                                >
                                  {item.image_url && (
                                    <span className="relative size-9 shrink-0 overflow-hidden rounded-md bg-muted/20 [@media(min-width:1000px)_and_(orientation:portrait)]:size-12">
                                      <img
                                        src={item.image_url}
                                        alt=""
                                        className="absolute inset-0 size-full object-cover object-center"
                                        onError={(e) => {
                                          (e.target as HTMLImageElement).style.display = "none";
                                        }}
                                      />
                                    </span>
                                  )}
                                  <span className="min-w-0 flex-1">
                                    <span
                                      className={cn(
                                        "block [overflow-wrap:anywhere]",
                                        TYPE.rowTitle,
                                        item.checked && "line-through"
                                      )}
                                      data-testid="shopping-item-name"
                                    >
                                      {item.name}
                                    </span>
                                    {meta && (
                                      <span
                                        className="mt-1 inline-block max-w-full rounded-lg bg-muted px-2 py-0.5 text-sm leading-snug text-foreground tabular-nums [overflow-wrap:anywhere]"
                                        data-testid="shopping-item-quantity"
                                      >
                                        {meta}
                                      </span>
                                    )}
                                  </span>
                                  {item.recipe_id && (
                                    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-muted-foreground", TYPE.chip)} title={t("recipeTooltip")}>
                                      <ChefHat className="size-3" strokeWidth={1.75} aria-hidden="true" />
                                      {t("recipeBadge")}
                                    </span>
                                  )}
                                  {person && <PersonAvatar name={person.name} color={person.color} avatarUrl={person.avatar_url} size={24} />}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </CardContent>
                    </Card>
                  </section>
                );
              })}
            </div>
          </>
        )}

        {/* Phones only (the component decides): installing a phone app
            makes no sense on the wall, a tablet or a desktop. */}
        <div className="mt-2">
          <ShoppingInstallPrompt />
        </div>
      </div>

      <BarcodeScannerDialog open={scannerOpen} onOpenChange={setScannerOpen} onAdd={actions.addScanned} />

      <ShoppingItemSheet
        key={`sheet-${sheetItem?.id ?? "none"}`}
        item={sheetItem}
        intlLocale={intlLocale}
        onOpenChange={(open) => !open && setSheetItemId(null)}
        onSave={handleSave}
        onDelete={(item) => void actions.remove(item)}
        onSearchImage={(item) => setImageItem(item)}
      />

      <ImageSearchDialog
        key={`image-${imageItem?.id ?? "none"}`}
        itemName={imageItem?.name ?? null}
        familyId={family?.id}
        onPick={(url) => void handlePickImage(url)}
        onClose={() => setImageItem(null)}
      />
    </main>
  );
}
