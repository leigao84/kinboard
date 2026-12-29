"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import { cn } from "@/lib/utils";
import { TickCircle } from "./aisles";
import { useProductPhoto } from "./use-product-photo";

// Each of them ends in a button that closes it, so the corner cross is left out.
const PANEL = "flex flex-col gap-0 bg-card px-4 pt-6 [&>button]:hidden sm:max-w-md sm:rounded-3xl sm:p-6";
const SHEET = cn(BOTTOM_SHEET, PANEL, "max-sm:rounded-t-3xl max-sm:pb-[calc(1.25rem+var(--modal-safe-bottom,env(safe-area-inset-bottom,0px)))]");

const LOOK = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  outline: "border border-border hover:bg-accent",
  plain: "text-muted-foreground hover:bg-accent",
};

function WideButton({ look, onClick, disabled, children }: { look: keyof typeof LOOK; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn("min-h-[52px] w-full rounded-2xl px-4 py-2 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", LOOK[look])}
    >
      {children}
    </button>
  );
}

const focusPanel = (event: Event) => {
  event.preventDefault();
  (event.currentTarget as HTMLElement | null)?.focus();
};

const TITLE = "text-left font-display text-[1.375rem] font-bold leading-tight";
const TEXT = "mt-1.5 text-left text-base leading-normal";

interface TickedSheetProps {
  items: readonly OfflineShoppingItem[];
  onToggle: (item: OfflineShoppingItem) => void;
  onClear: () => void;
  onClose: () => void;
}

/** What is done. A row put back keeps its place here until the sheet is closed. */
export function TickedSheet({ items, onToggle, onClear, onClose }: TickedSheetProps) {
  const t = useTranslations("einkaufen");
  const [shown] = useState(() => new Set(items.filter((item) => item.checked).map((item) => item.id)));
  const rows = items.filter((item) => item.checked || shown.has(item.id));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent overlayClassName="bg-black/45" className={cn(SHEET, "max-h-[min(85dvh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))]")} onOpenAutoFocus={focusPanel} data-testid="einkaufen-done">
        <DialogTitle className={TITLE}>{t("doneSection")}</DialogTitle>
        <DialogDescription className={TEXT}>{t("doneHint")}</DialogDescription>
        <ul className="my-4 min-h-0 overflow-y-auto rounded-2xl border border-border">
          {rows.map((item) => (
            <li key={item.id} className="border-t border-border/70 first:border-t-0" data-testid="einkaufen-item">
              <button
                type="button"
                role="checkbox"
                aria-checked={!!item.checked}
                onClick={() => onToggle(item)}
                className="flex min-h-14 w-full touch-manipulation items-center gap-4 px-4 py-1.5 text-left text-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className={cn("min-w-0 flex-1 leading-tight [overflow-wrap:anywhere]", item.checked && "text-muted-foreground line-through")}>{item.name}</span>
                <TickCircle done={!!item.checked} className="size-8" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2">
          <WideButton look="outline" onClick={onClear} disabled={!rows.some((item) => item.checked)}>{t("deleteTicked")}</WideButton>
          <WideButton look="plain" onClick={onClose}>{t("close")}</WideButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface FinishSheetProps {
  open: number;
  ticked: number;
  busy: boolean;
  onDelete: () => void;
  onKeep: () => void;
  onClose: () => void;
}

/** "Fertig", with ticked items on the list: shall they go too? */
export function FinishSheet({ open, ticked, busy, onDelete, onKeep, onClose }: FinishSheetProps) {
  const t = useTranslations("einkaufen");
  return (
    <Dialog open onOpenChange={(stays) => !stays && !busy && onClose()}>
      <DialogContent overlayClassName="bg-black/45" className={SHEET} onOpenAutoFocus={focusPanel} aria-busy={busy} data-testid="einkaufen-finish-sheet">
        <DialogTitle className={TITLE}>{t("finishTitle")}</DialogTitle>
        <DialogDescription className={TEXT}>
          {t("finishOpen", { count: open })} {t("finishTicked", { count: ticked })}
        </DialogDescription>
        <div className="mt-5 flex flex-col gap-2">
          <WideButton look="primary" onClick={onDelete} disabled={busy}>{t("finishDelete")}</WideButton>
          <WideButton look="outline" onClick={onKeep} disabled={busy}>{t("finishKeep")}</WideButton>
          <WideButton look="plain" onClick={onClose} disabled={busy}>{t("finishStay")}</WideButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface PhotoDialogProps {
  item: OfflineShoppingItem;
  meta: string;
  isOnline: boolean;
  /** Left out where rows are edited, not ticked. */
  onTick?: () => void;
  onClose: () => void;
}

/** The product's photo, large enough to find the right package on the shelf. */
export function PhotoDialog({ item, meta, isOnline, onTick, onClose }: PhotoDialogProps) {
  const t = useTranslations("einkaufen");
  const photo = useProductPhoto(item.image_url, isOnline);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent overlayClassName="bg-black/50" className={cn(PANEL, "!rounded-3xl p-4 sm:p-4")} onOpenAutoFocus={focusPanel} data-testid="einkaufen-photo">
        {photo.src && (
          // Gives way on a low screen, so that the buttons stay on it.
          <div className="mx-auto aspect-square w-full max-w-[min(100%,55dvh)] overflow-hidden rounded-2xl bg-muted">
            <img src={photo.src} alt="" className="size-full object-contain" onError={photo.onError} />
          </div>
        )}
        <div className="px-1 pb-4 pt-4">
          <DialogTitle className="text-left text-2xl font-semibold leading-tight [overflow-wrap:anywhere]">{item.name}</DialogTitle>
          {meta && <DialogDescription className="text-left text-lg">{meta}</DialogDescription>}
        </div>
        <div className="flex gap-2.5">
          <WideButton look="outline" onClick={onClose}>{t("close")}</WideButton>
          {onTick && !item.checked && <WideButton look="primary" onClick={onTick}>{t("tick")}</WideButton>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
