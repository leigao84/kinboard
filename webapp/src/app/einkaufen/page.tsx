"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, RefreshCw, ShoppingBasket, ShoppingCart } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Aisles } from "@/components/shopping/in-store/aisles";
import { StoreFooter } from "@/components/shopping/in-store/footer";
import { ConnectionLine, OutButton, RefusedChanges, StoreHeader } from "@/components/shopping/in-store/header";
import { EditItem, Scanner, StoreMenu, usePreloadStoreTools } from "@/components/shopping/in-store/on-demand";
import { FinishSheet, PhotoDialog, TickedSheet } from "@/components/shopping/in-store/sheets";
import { usePullToRefresh } from "@/components/shopping/in-store/use-pull-to-refresh";
import { useSettledList } from "@/components/shopping/in-store/use-settled-list";
import { useBringLink, type BringState } from "@/components/shopping/use-bring-link";
import { useShoppingActions } from "@/components/shopping/use-shopping-actions";
import { useShoppingEntry } from "@/components/shopping/use-shopping-entry";
import { useBrowserValue } from "@/hooks/use-browser-value";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useOfflineShopping, type OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import { usePageTitle } from "@/hooks/use-page-title";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { readEinkaufenEntry } from "@/lib/einkaufen-entry";
import { goBackTo } from "@/lib/page-memory";
import { canReachServer, checkServer } from "@/lib/server-connection";
import { formatAmount } from "@/lib/shopping-list";

type Sheet = { kind: "ticked" } | { kind: "finish" } | { kind: "edit" | "photo"; id: string };

/** The installed app's "Add item" shortcut (lib/pwa-manifest.ts). */
const openedToAdd = () => new URLSearchParams(window.location.search).get("action") === "add";

/**
 * /einkaufen: the list in the shop, and the installed shopping app. Only what
 * is still missing, aisle by aisle, one tap per item; everything else is out
 * of the way of the thumb (components/shopping/in-store/). The household's
 * big list is /shopping.
 */
export default function EinkaufenPage() {
  const t = useTranslations("einkaufen");
  const tCommon = useTranslations("common");
  const tShopping = useTranslations("shopping");
  usePageTitle(t("title"));
  const intlLocale = useIntlLocale();
  const router = useRouter();
  const enteredFrom = useBrowserValue(readEinkaufenEntry, null);
  const screenStaysOn = useWakeLock(true);
  usePreloadStoreTools();

  const shopping = useOfflineShopping();
  const { items, isLoading, error, refetch, isOnline, syncNow, checkUpToDate, failedItems, discardFailed } = shopping;

  // Synced with Bring! as the page opens and after each change, like
  // /shopping. A failure after a change is told once, quietly: there is no
  // status line for it here.
  const bringFailed = (state: BringState) =>
    void toast.warning(state.kind === "signin" ? tShopping("bring.toastSignIn") : tShopping("bring.toastFailed"));
  const bring = useBringLink({ isOnline, onFailure: bringFailed });

  const unitWord = (id: string, count: number) => tShopping(`units.${id}`, { count });
  const amountLine = (item: OfflineShoppingItem) =>
    [formatAmount(item.quantity, item.unit, intlLocale, unitWord), item.notes?.trim()].filter(Boolean).join(" · ");
  const actions = useShoppingActions({
    shopping,
    changed: bring.changed,
    done: () => navigator.vibrate?.(10),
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

  const listRef = useRef<HTMLDivElement>(null);
  const { rows, hold, settle } = useSettledList(items, listRef);
  const tick = (item: OfflineShoppingItem) => {
    hold();
    void actions.toggle(item);
  };

  const shortcut = useBrowserValue(openedToAdd, false);
  const [addingChosen, setAdding] = useState<boolean | null>(null);
  const adding = addingChosen ?? shortcut;
  const entry = useShoppingEntry(actions, 6);

  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [leaving, setLeaving] = useState(false);
  const closeSheet = () => setSheet(null);
  const sheetItem = sheet && "id" in sheet ? items.find((item) => item.id === sheet.id) : undefined;

  const pull = usePullToRefresh(async () => {
    // Bring! first, so what was added or bought there shows in this refresh.
    await bring.syncNow();
    await refetch();
  });
  const syncAll = async () => {
    if (!(await checkServer())) return void toast.warning(t("syncOffline"));
    await syncNow();
    const fromBring = await bring.syncNow();
    const state = await checkUpToDate();
    // The header already says what still waits or was refused.
    if (state === "waiting") return;
    if (state === "unread") toast.warning(canReachServer() ? t("errorTitle") : t("syncOffline"));
    else if (fromBring && fromBring.kind !== "ok") bringFailed(fromBring);
    else toast.success(t("syncDone"));
  };

  const ticked = items.filter((item) => item.checked).length;
  const open = items.length - ticked;

  // Back to where one came from; to the big list when the page was opened
  // directly or as the installed app. That page has the way back in here.
  // Without the server there is no other page to go to, only this one.
  const leave = async () => {
    setLeaving(true);
    const reachable = canReachServer() && (await checkServer());
    setLeaving(false);
    closeSheet();
    if (reachable) {
      goBackTo(enteredFrom ?? "/shopping");
      router.push(enteredFrom ?? "/shopping");
    } else toast.warning(t("stayOffline"), { id: "einkaufen-stay" });
  };
  const clearAndLeave = async () => {
    setLeaving(true);
    const all = await actions.clearChecked();
    setLeaving(false);
    if (all) await leave();
    else closeSheet();
  };
  const finish = () => (ticked > 0 ? setSheet({ kind: "finish" }) : void leave());
  const finishButton = <OutButton onClick={finish} disabled={leaving} testId="einkaufen-finish">{t("finish")}</OutButton>;

  if (isLoading) return <StoreSkeleton />;

  // With its header and way out.
  if (error) {
    return (
      <main id="main-content" className="min-h-page bg-background text-foreground safe-area-inset">
        <StoreHeader title={t("title")} progress={0} note={<ConnectionLine />}>{finishButton}</StoreHeader>
        <div className="mx-auto max-w-[40rem] py-10">
          <ErrorState icon={ShoppingCart} title={t("errorTitle")} message={t("errorMessage")} onRetry={() => refetch()} />
        </div>
      </main>
    );
  }

  const title = editing ? t("editTitle") : items.length === 0 ? t("title") : open === 0 ? t("allDone") : t("openCount", { count: open });

  return (
    <main id="main-content" className="min-h-page bg-background text-foreground safe-area-inset">
      <StoreHeader
        title={title}
        progress={items.length > 0 ? ticked / items.length : 0}
        note={<ConnectionLine />}
        notice={<RefusedChanges names={failedItems} onRetry={() => void syncNow()} onDiscard={() => void discardFailed()} />}
      >
        {editing ? (
          <OutButton onClick={() => { settle(); setEditing(false); }}>{t("back")}</OutButton>
        ) : (
          <>
            <StoreMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              ticked={ticked}
              screenStaysOn={screenStaysOn}
              onEdit={() => { settle(); setEditing(true); }}
              onSync={() => void syncAll()}
              onClear={() => void actions.clearChecked()}
            />
            {finishButton}
          </>
        )}
      </StoreHeader>

      <div
        className="pointer-events-none fixed inset-x-0 top-[calc(80px+var(--safe-top,0px))] z-30 flex justify-center"
        style={{ transform: `translateY(${pull.distance - 48}px)`, opacity: pull.distance > 10 ? 1 : 0 }}
        aria-hidden="true"
      >
        <span className="rounded-full border border-border bg-card p-3 elev-md">
          <RefreshCw className={`size-5 text-primary ${pull.refreshing ? "animate-spin" : ""}`} style={{ rotate: `${pull.progress * 180}deg` }} />
        </span>
      </div>

      <div
        {...pull.handlers}
        className="mx-auto min-h-[60dvh] max-w-[40rem] pb-[calc(92px+env(safe-area-inset-bottom,0px))] pt-3"
        style={pull.distance > 0 ? { transform: `translateY(${pull.distance}px)` } : undefined}
      >
        {rows.length > 0 ? (
          <Aisles
            rows={rows}
            listRef={listRef}
            editing={editing}
            isOnline={isOnline}
            amountLine={amountLine}
            tick={tick}
            remove={(item) => { hold(); void actions.remove(item); }}
            edit={(item) => setSheet({ kind: "edit", id: item.id })}
            showPhoto={(item) => setSheet({ kind: "photo", id: item.id })}
          />
        ) : items.length > 0 ? (
          <EmptyState icon={Check} title={t("allDone")} description={t("allDoneHint")} className="mt-6" />
        ) : (
          <EmptyState icon={ShoppingBasket} title={t("emptyTitle")} description={t("emptyDescription")} className="mt-6" />
        )}
      </div>

      <StoreFooter
        ticked={ticked}
        editing={editing}
        adding={adding}
        onAdding={(next) => { settle(); setAdding(next); }}
        isAdding={shopping.isAdding}
        entry={entry}
        onShowTicked={() => setSheet({ kind: "ticked" })}
        onScan={() => setScannerOpen(true)}
      />

      {sheet?.kind === "ticked" && (
        <TickedSheet
          items={items}
          onToggle={(item) => void actions.toggle(item)}
          onClear={() => { closeSheet(); void actions.clearChecked(); }}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === "finish" && (
        <FinishSheet open={open} ticked={ticked} busy={leaving} onDelete={() => void clearAndLeave()} onKeep={() => void leave()} onClose={closeSheet} />
      )}
      {sheet?.kind === "photo" && sheetItem && (
        <PhotoDialog
          item={sheetItem}
          meta={amountLine(sheetItem)}
          isOnline={isOnline}
          onTick={editing ? undefined : () => { closeSheet(); tick(sheetItem); }}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === "edit" && sheetItem && (
        <EditItem
          key={sheetItem.id}
          item={sheetItem}
          intlLocale={intlLocale}
          onSave={actions.save}
          onDelete={(item) => void actions.remove(item)}
          onClose={closeSheet}
        />
      )}
      {scannerOpen && <Scanner open onOpenChange={setScannerOpen} onAdd={actions.addScanned} />}
    </main>
  );
}

function StoreSkeleton() {
  return (
    <main id="main-content" className="min-h-page bg-background text-foreground safe-area-inset" aria-busy="true">
      <div className="mx-auto max-w-[40rem]">
        <div className="flex min-h-[72px] items-center gap-3 pt-2">
          <Skeleton className="mr-auto h-6 w-36" />
          <Skeleton className="h-12 w-24 rounded-full" />
        </div>
        <Skeleton className="h-1 w-full rounded-full" />
        <div className="flex flex-col gap-2 pt-3">
          {[3, 2, 3].map((count, i) => (
            <div key={i}>
              <div className="flex min-h-12 items-center px-1"><Skeleton className="h-5 w-32" /></div>
              <Skeleton className="w-full rounded-2xl" style={{ height: count * 72 }} />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
