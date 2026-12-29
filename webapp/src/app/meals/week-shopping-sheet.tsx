"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { BusyIcon } from "@/components/busy-icon";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import { formatDate, useAddMealsToShoppingList, useOpenShoppingItems, useWeekShoppingEntries } from "@/hooks";
import { alreadyOnList, canShopFor, inMealOrder, preselectForShopping } from "@/lib/meal-plan";
import type { MealType } from "@/types/database";

/**
 * "Für die Woche einkaufen": the week's recipe meals, those from today on
 * ticked, and one button that puts their ingredients on the list.
 *
 * Its own sheet with its own ticks, fresh each time it opens and for the
 * week on screen. The ticks used to live on the page: ticked in one week,
 * they were still "2 Rezepte zur Liste" in another week where neither meal
 * was, the add wrote nothing, and the toast said "Einkaufsliste wurde
 * erstellt". It now says how many items are on the list, or that nothing
 * was added.
 */
export function WeekShoppingSheet({
  open,
  onOpenChange,
  weekStart,
  today,
  intlLocale,
  mealTypeLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  weekStart: string;
  today: string;
  intlLocale: string;
  mealTypeLabel: (type: MealType) => string;
}) {
  const t = useTranslations("meals");
  const tRecipes = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const { data: entries, isLoading } = useWeekShoppingEntries(weekStart, open);
  const add = useAddMealsToShoppingList();
  // What is on the list already: a second run adds the amounts again.
  const { data: openItems } = useOpenShoppingItems(open);

  // null until the user ticks: then the preselection, from the data, holds.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [shownFor, setShownFor] = useState({ open, weekStart });
  if (shownFor.open !== open || shownFor.weekStart !== weekStart) {
    setShownFor({ open, weekStart });
    setPicked(null);
  }
  const chosen = picked ?? preselectForShopping(entries ?? [], today);
  const chosenEntries = (entries ?? []).filter((e) => chosen.has(e.id));

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };

  const submit = async () => {
    if (chosenEntries.length === 0) return;
    try {
      const count = await add.mutateAsync({ entries: chosenEntries });
      onOpenChange(false);
      if (count === 0) {
        toast(t("weekShoppingNothing"));
      } else {
        toast.success(tRecipes("detail.addedToast", { count }), {
          action: { label: tRecipes("detail.viewList"), onClick: () => router.push("/shopping") },
        });
      }
    } catch {
      toast.error(t("weekShoppingFailed"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`sm:max-w-lg max-h-[min(90vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] flex flex-col ${BOTTOM_SHEET}`}
        data-testid="week-shopping-sheet"
      >
        <DialogHeader className="text-left">
          <DialogTitle className="pr-8">{t("weekShoppingTitle")}</DialogTitle>
          <DialogDescription>{t("weekShoppingDescription")}</DialogDescription>
        </DialogHeader>

        <ul className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="week-shopping-list">
          {isLoading ? (
            [1, 2, 3].map((i) => (
              <li key={i} className="px-2 py-1">
                <Skeleton className="h-12 w-full" />
              </li>
            ))
          ) : (entries ?? []).length === 0 ? (
            <li className="px-2 py-8 text-center text-sm text-muted-foreground">{t("noRecipesPlanned")}</li>
          ) : (
            inMealOrder(entries ?? []).map((entry) => {
              const id = `week-shop-${entry.id}`;
              const empty = !canShopFor(entry);
              const past = entry.date < today;
              return (
                <li key={entry.id}>
                  <label htmlFor={id} className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/50">
                    <Checkbox id={id} checked={chosen.has(entry.id)} onCheckedChange={() => toggle(entry.id)} />
                    <span className={`min-w-0 flex-1 ${past ? "text-muted-foreground" : ""}`}>
                      <span className="block font-medium line-clamp-2 [overflow-wrap:anywhere]">{entry.recipe?.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[
                          formatDate(entry.date, intlLocale),
                          mealTypeLabel(entry.meal_type as MealType),
                          entry.servings ? tRecipes("servingsCount", { count: entry.servings }) : null,
                          empty ? t("noIngredientsShort") : past ? t("pastDay") : null,
                          !empty && alreadyOnList(entry, openItems ?? []) ? tRecipes("detail.alreadyOnList") : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })
          )}
        </ul>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tCommon("cancel")}
          </Button>
          <Button onClick={submit} disabled={add.isPending || chosenEntries.length === 0} data-testid="week-shopping-submit">
            <BusyIcon busy={add.isPending} icon={ShoppingCart} className="size-4" />
            {t("weekShoppingButton", { count: chosenEntries.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
