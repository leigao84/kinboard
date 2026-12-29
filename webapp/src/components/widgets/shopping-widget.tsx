"use client";

import { useMemo } from "react";
import { ShoppingCart, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/intent-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WidgetStatus, WidgetCard, widgetHeaderLink } from "@/components/widget-card";
import { ChecklistItem } from "@/components/checklist-item";
import { useOfflineUpdateShoppingItem, useShoppingItemsWithQueue } from "@/hooks";
import { toast } from "sonner";

interface ShoppingWidgetProps {
  maxItems?: number;
  className?: string;
}

/** What is still to buy: the items not ticked off. */
export function openShoppingItems<T extends { checked: boolean | null }>(items: T[] | null | undefined): T[] {
  return (items || []).filter((i) => !i.checked);
}

/**
 * Ticking an item off from Home, in one tap; says so when it fails. Through
 * the queue like on the shopping page: the item may still be waiting there.
 */
export function useTickShoppingItem() {
  const t = useTranslations("shoppingWidget");
  const updateItem = useOfflineUpdateShoppingItem();
  return async (id: string) => {
    try {
      await updateItem.mutateAsync({ id, checked: true });
    } catch {
      toast.error(t("toastUpdateFailed"));
    }
  };
}

function ShoppingWidgetSkeleton() {
  const t = useTranslations("shoppingWidget");
  return (
    <Card aria-label={t("loadingAria")} aria-busy="true" className="accent-border-top h-full">
      <CardContent className="flex flex-col gap-2 p-4">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-[52px] w-full rounded-xl" />
        <Skeleton className="h-[52px] w-full rounded-xl" />
        <Skeleton className="h-[52px] w-3/4 rounded-xl" />
      </CardContent>
    </Card>
  );
}

export function ShoppingWidget({ maxItems = 4, className = "" }: ShoppingWidgetProps) {
  const t = useTranslations("shoppingWidget");
  const { items, isLoading, isError } = useShoppingItemsWithQueue();
  const handleToggle = useTickShoppingItem();

  const openItems = useMemo(() => openShoppingItems(items), [items]);
  const displayItems = openItems.slice(0, maxItems);
  const totalOpen = openItems.length;

  if (isLoading) {
    return <ShoppingWidgetSkeleton />;
  }

  // A list already here stays when fetching it again fails.
  if (isError && !items) {
    return (
      <Card className={`accent-border-top h-full ${className}`}>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex items-center gap-3">
            <span className="icon-badge">
              <ShoppingCart className="size-5" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <h3 className="flex-1 font-display text-lg font-semibold leading-tight">{t("title")}</h3>
          </div>
          <p className="text-sm text-muted-foreground">{t("errorMessage")}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div>
      <WidgetCard
        icon={ShoppingCart}
        title={t("title")}
        headerRight={
          totalOpen > 0 ? (
            <Badge variant="neutral" className="tabular-nums">{t("openCount", { count: totalOpen })}</Badge>
          ) : (
            <Link href="/shopping" className={widgetHeaderLink} aria-label={t("viewAllAria")}>
              <ChevronRight className="size-4 text-muted-foreground" />
            </Link>
          )
        }
        className={`h-full ${className}`}
      >
        <div className="flex flex-col gap-2">
          {displayItems.map((it) => (
            <div key={it.id}>
              <ChecklistItem
                checked={false}
                onCheckedChange={() => handleToggle(it.id)}
                className="wall-portrait:[&_label]:text-base"
                label={it.name}
                meta={it.quantity ? <span className="tabular-nums">{it.quantity}{it.unit ? ` ${it.unit}` : ""}</span> : undefined}
              />
            </div>
          ))}
          {displayItems.length === 0 && (
            <WidgetStatus message={t("emptyState")} />
          )}
        </div>
        {totalOpen > maxItems && (
          <Link href="/shopping" className="mt-3 flex min-h-11 w-full items-center justify-center gap-1 border-t border-border/40 pt-3 text-sm text-primary transition-colors hover:text-foreground">
            <span>{t("moreCount", { count: totalOpen - maxItems })}</span>
            <ChevronRight className="size-3" />
          </Link>
        )}
      </WidgetCard>
    </div>
  );
}

export { ShoppingWidgetSkeleton };
