"use client";

import { useTranslations } from "next-intl";
import { ShoppingCart, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate } from "@/hooks";
import type { MealPlanEntryWithRecipe, MealType } from "@/types/database";
import type { useWeekShopping } from "./use-week-shopping";

export function WeekShoppingDialog({
  shopping,
  entriesWithRecipes,
  intlLocale,
  mealTypeLabel,
}: {
  shopping: ReturnType<typeof useWeekShopping>;
  entriesWithRecipes: MealPlanEntryWithRecipe[];
  intlLocale: string;
  mealTypeLabel: (type: MealType) => string;
}) {
  const t = useTranslations("meals");
  const tCommon = useTranslations("common");
  const {
    showShoppingDialog,
    setShowShoppingDialog,
    selectedShoppingEntries,
    generateShopping,
    handleGenerateShopping,
    toggleShoppingEntry,
  } = shopping;

  return (
    <>
    {/* Shopping List Generation Dialog */}
    <Dialog open={showShoppingDialog} onOpenChange={setShowShoppingDialog}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("shoppingDialogTitle")}</DialogTitle>
          <DialogDescription>
            {t("shoppingDialogDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="py-4">
          <ScrollArea className="h-[300px] pr-4">
            <div className="flex flex-col gap-2">
              {entriesWithRecipes.length === 0 ? (
                <p className="text-center text-muted-foreground py-8">
                  {t("noRecipesPlanned")}
                </p>
              ) : (
                entriesWithRecipes.map((entry) => (
                  <label
                    key={entry.id}
                    className="flex items-center gap-3 p-3 rounded-lg border cursor-pointer hover:bg-muted/50 transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={selectedShoppingEntries.has(entry.id)}
                      onChange={() => toggleShoppingEntry(entry.id)}
                      className="rounded"
                    />
                    <div className="flex-1">
                      <p className="font-medium">{entry.recipe?.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(entry.date, intlLocale)} -{" "}
                        {mealTypeLabel(entry.meal_type)}
                        {entry.servings && ` ${t("servingsSuffix", { count: entry.servings })}`}
                      </p>
                    </div>
                  </label>
                ))
              )}
            </div>
          </ScrollArea>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setShowShoppingDialog(false)}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            onClick={handleGenerateShopping}
            disabled={generateShopping.isPending || entriesWithRecipes.length === 0}
          >
            {generateShopping.isPending ? (
              <Loader2 className="size-4 mr-2 animate-spin" />
            ) : (
              <ShoppingCart className="size-4 mr-2" />
            )}
            {selectedShoppingEntries.size > 0
              ? t("shoppingButtonSelected", { count: selectedShoppingEntries.size })
              : t("shoppingButtonAll")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
