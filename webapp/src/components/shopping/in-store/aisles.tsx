"use client";

import { useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import type { OfflineShoppingItem } from "@/hooks/use-offline-shopping";
import { CATEGORIES } from "@/lib/shopping-categories";
import { groupByShopOrder } from "@/lib/shopping-list";
import { cn } from "@/lib/utils";
import { useProductPhoto } from "./use-product-photo";
import type { SettledRow } from "./use-settled-list";

export interface RowActions {
  tick: (item: OfflineShoppingItem) => void;
  remove: (item: OfflineShoppingItem) => void;
  edit: (item: OfflineShoppingItem) => void;
  showPhoto: (item: OfflineShoppingItem) => void;
}

interface AislesProps extends RowActions {
  rows: readonly SettledRow[];
  listRef: RefObject<HTMLDivElement | null>;
  editing: boolean;
  isOnline: boolean;
  amountLine: (item: OfflineShoppingItem) => string;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** What is still to buy, aisle by aisle in the order of the shop. */
export function Aisles({ rows, listRef, ...row }: AislesProps) {
  const tCategories = useTranslations("shoppingCategories");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const byId = new Map(rows.map((r) => [r.item.id, r]));
  // Grouped as if nothing were ticked, or a ticked row would go to the end of its aisle,
  // and by the place it was held in: somebody else may have moved it to another aisle.
  const groups = groupByShopOrder(rows.map((r) => ({ ...r.place, checked: false })));

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div ref={listRef}>
      {groups.map(({ category: key, items }) => {
        const category = CATEGORIES[key];
        const closed = collapsed.has(key);
        const Chevron = closed ? ChevronDown : ChevronUp;
        return (
          <section key={key} className="mb-2" data-settles data-testid="einkaufen-category" data-category={key}>
            <h2>
              <button
                type="button"
                onClick={() => toggle(key)}
                aria-expanded={!closed}
                aria-controls={`einkaufen-cat-${key}`}
                className={cn("flex min-h-12 w-full items-center rounded-lg px-1 text-left text-[1.05rem] font-semibold text-muted-foreground", FOCUS)}
              >
                <span className="mr-2.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: category.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1">{tCategories(category.labelKey)}</span>
                {closed && <span className="mr-2 tabular-nums">{items.length}</span>}
                <Chevron className="size-[1.1rem] shrink-0 opacity-60" aria-hidden="true" />
              </button>
            </h2>
            <ul id={`einkaufen-cat-${key}`} hidden={closed} className="overflow-hidden rounded-2xl border border-border bg-card">
              {items.map(({ id }) => (
                <Row key={id} {...byId.get(id)!} {...row} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Row({ item, done, gone, editing, isOnline, amountLine, tick, remove, edit, showPhoto }: Omit<SettledRow, "place"> & Omit<AislesProps, "rows" | "listRef">) {
  const t = useTranslations("einkaufen");
  const photo = useProductPhoto(item.image_url, isOnline);
  const meta = amountLine(item);

  // The control is the whole row; the photo lies on top of the place it keeps
  // free, a control of its own that does not tick.
  return (
    <li
      className={cn("press-row relative flex border-t border-border/70 first:border-t-0", done && "bg-primary/[0.07]")}
      data-settles
      data-testid="einkaufen-item"
      data-entry={item.id}
    >
      <button
        type="button"
        {...(editing ? { "aria-haspopup": "dialog" as const } : { role: "checkbox", "aria-checked": done })}
        disabled={gone}
        onClick={() => (editing ? edit(item) : tick(item))}
        className={cn("flex min-h-[72px] min-w-0 flex-1 touch-manipulation items-center gap-4 py-2 pl-[1.1rem] text-left", editing ? "pr-1" : "pr-3.5", FOCUS)}
        data-row-control
      >
        <span className="min-w-0 flex-1">
          {/* Whole words wrap; a word only breaks when it cannot fit at all. */}
          <span
            className={cn("block text-xl font-medium leading-tight hyphens-auto [overflow-wrap:break-word] sm:text-lg sm:leading-tight", done && "text-muted-foreground line-through")}
            data-testid="einkaufen-item-name"
          >
            {item.name}
          </span>
          {meta && (
            <>
              {" "}
              <span className="mt-0.5 block text-base leading-snug text-muted-foreground tabular-nums [overflow-wrap:break-word]" data-testid="einkaufen-item-quantity">
                {meta}
              </span>
            </>
          )}
        </span>
        {photo.src && <span className="size-14 shrink-0" aria-hidden="true" />}
        {!editing && <TickCircle done={done} />}
      </button>
      {photo.src && (
        <button
          type="button"
          onClick={() => showPhoto(item)}
          aria-haspopup="dialog"
          aria-label={t("photoAria", { name: item.name })}
          className={cn(
            "absolute top-1/2 size-14 -translate-y-1/2 touch-manipulation overflow-hidden rounded-[0.8rem] border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            // Past the circle (36 px), or the delete button (52 px), and the gap.
            editing ? "right-14" : "right-[4.125rem]",
          )}
          data-testid="einkaufen-item-photo"
        >
          <img src={photo.src} alt="" className="size-full object-cover" onError={photo.onError} />
        </button>
      )}
      {editing && (
        <button
          type="button"
          disabled={gone}
          onClick={() => remove(item)}
          aria-label={t("removeAria", { name: item.name })}
          className={cn("mr-1 flex size-12 shrink-0 items-center justify-center self-center rounded-full text-muted-foreground active:bg-destructive/20 active:text-destructive disabled:opacity-40", FOCUS)}
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

export function TickCircle({ done, className }: { done: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full border-2",
        done ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/45",
        className,
      )}
      aria-hidden="true"
    >
      {done && <Check className="size-5" strokeWidth={3} />}
    </span>
  );
}
