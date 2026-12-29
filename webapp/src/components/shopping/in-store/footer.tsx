"use client";

import { useTranslations } from "next-intl";
import { Check, Loader2, Plus, ScanBarcode } from "lucide-react";
import type { useShoppingEntry } from "@/components/shopping/use-shopping-entry";
import { CATEGORIES } from "@/lib/shopping-categories";
import { cn } from "@/lib/utils";

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

interface StoreFooterProps {
  ticked: number;
  editing: boolean;
  adding: boolean;
  onAdding: (adding: boolean) => void;
  isAdding: boolean;
  entry: ReturnType<typeof useShoppingEntry>;
  onShowTicked: () => void;
  onScan: () => void;
}

/** In thumb reach: what is done, the barcode scanner, and adding an item. */
export function StoreFooter({ ticked, editing, adding, onAdding, isAdding, entry, onShowTicked, onScan }: StoreFooterProps) {
  const t = useTranslations("einkaufen");
  const tScanner = useTranslations("components.barcodeScanner");
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card px-4 pb-[var(--safe-bottom,env(safe-area-inset-bottom,0px))]" data-testid="einkaufen-footer">
      <div className="relative mx-auto flex min-h-[76px] max-w-[40rem] items-center gap-2">
        {editing ? (
          <p className="px-1 py-2 font-semibold text-muted-foreground">{t("editHint")}</p>
        ) : adding ? (
          <AddField entry={entry} isAdding={isAdding} onClose={() => onAdding(false)} />
        ) : (
          <>
            <button
              type="button"
              onClick={onShowTicked}
              disabled={ticked === 0}
              aria-haspopup="dialog"
              className={cn("mr-auto flex min-h-12 min-w-0 items-center gap-2 rounded-full pl-1 pr-3 text-left font-semibold text-muted-foreground", RING)}
              data-testid="einkaufen-ticked"
            >
              <Check className="size-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              {t("tickedCount", { count: ticked })}
            </button>
            <button
              type="button"
              onClick={onScan}
              aria-label={tScanner("open")}
              title={tScanner("open")}
              className={cn("flex size-12 shrink-0 items-center justify-center rounded-full border border-border hover:bg-accent", RING)}
              data-testid="einkaufen-scan-barcode"
            >
              <ScanBarcode className="size-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onAdding(true)}
              className={cn("flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-primary pl-4 pr-5 font-semibold text-primary-foreground hover:bg-primary/90", RING)}
              data-testid="einkaufen-add"
            >
              <Plus className="size-5" strokeWidth={1.75} aria-hidden="true" />
              {t("add")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function AddField({ entry, isAdding, onClose }: Pick<StoreFooterProps, "entry" | "isAdding"> & { onClose: () => void }) {
  const t = useTranslations("einkaufen");
  const tCategories = useTranslations("shoppingCategories");
  const { inputRef, value, visible, results, list, option, submit, change } = entry;
  const { onBlur, onKeyDown, ...field } = entry.field;
  return (
    <>
      <div className="flex min-h-[52px] w-full items-center gap-1 rounded-2xl border-2 border-primary bg-card pl-4 pr-1">
        <input
          ref={inputRef}
          {...field}
          autoFocus
          placeholder={t("inputPlaceholder")}
          aria-label={t("addItemAria")}
          onBlur={() => {
            onBlur();
            if (!value.trim() && !isAdding) onClose();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !visible) {
              change("");
              onClose();
            } else onKeyDown(event);
          }}
          className="min-h-11 min-w-0 flex-1 bg-transparent text-lg placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
        />
        <button
          type="button"
          // Keeps the field, and the phone's keyboard, for the next item.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void submit()}
          disabled={!value.trim() || isAdding}
          aria-label={t("addItemAria")}
          className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50", RING)}
        >
          {isAdding ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <Plus className="size-5" aria-hidden="true" />}
        </button>
      </div>
      {visible && (
        <div
          {...list}
          aria-label={t("addItemAria")}
          className="absolute inset-x-0 bottom-full mb-2 max-h-[min(21rem,45dvh)] overflow-y-auto rounded-2xl border border-border bg-popover text-popover-foreground elev-lg"
        >
          {results.map((result, index) => {
            const category = CATEGORIES[result.category ?? ""] ?? CATEGORIES.sonstiges;
            // The typed words themselves, not something the catalogue knows.
            const asTyped = result.source === "custom" && !result.id;
            return (
              <button
                key={result.id || `${result.source}-${index}`}
                type="button"
                className="flex min-h-14 w-full items-center gap-3 border-t border-border/70 px-4 py-1.5 text-left first:border-t-0 active:bg-accent aria-selected:bg-accent"
                {...option(result, index)}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: asTyped ? CATEGORIES.sonstiges.color : category.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{asTyped ? t("quickAdd", { name: result.name }) : result.name}</span>
                {!asTyped && <span className="shrink-0 text-sm text-muted-foreground">{tCategories(category.labelKey)}</span>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
