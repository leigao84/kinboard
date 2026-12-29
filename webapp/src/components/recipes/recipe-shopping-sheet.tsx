"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import { useAddRecipeToShoppingList, useOpenShoppingItems } from "@/hooks";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useUnitWord } from "@/hooks/use-unit-word";
import { roundAmount, scaleFactor } from "@/lib/recipe-amount";
import { formatNumber } from "@/i18n/format-number";
import { findMergeTarget } from "@/lib/shopping-merge";
import type { RecipeIngredient } from "@/types/database";

/**
 * "Auf die Einkaufsliste": its own choice, with everything selected.
 *
 * It used to share its ticks with the ingredient list on the page, so
 * ticking "hab ich" while cooking pre-selected exactly the things you had
 * for buying. It also closed without a word, and a second add silently
 * doubled what was already on the list. Now the sheet starts with every
 * ingredient selected, says which are already on the list, shows the
 * amounts as they will be bought, and ends with "5 Zutaten auf der
 * Einkaufsliste · Ansehen".
 */
export function RecipeShoppingSheet({
  open,
  onOpenChange,
  recipeId,
  recipeServings,
  servings,
  ingredients,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipeId: string;
  recipeServings: number | null;
  servings: number | null;
  ingredients: RecipeIngredient[];
}) {
  const t = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const locale = useIntlLocale();
  const unitWord = useUnitWord();
  const add = useAddRecipeToShoppingList();
  const { data: onList = [] } = useOpenShoppingItems(open);
  // Unticked: what is left out. Fresh every time the sheet opens.
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setLeft(new Set());
  }

  const factor = scaleFactor(recipeServings, servings);
  const amount = (ing: RecipeIngredient) => {
    if (!ing.quantity) return ing.unit ? unitWord(ing.unit, 1) : "";
    const n = roundAmount(ing.quantity * factor, ing.unit, "shop");
    return [formatNumber(n, locale, 0, 2), ing.unit && unitWord(ing.unit, n)].filter(Boolean).join(" ");
  };
  const chosen = ingredients.filter((ing) => !left.has(ing.id));

  const toggle = (id: string) =>
    setLeft((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    if (chosen.length === 0) return;
    try {
      await add.mutateAsync({ recipeId, servings: servings ?? undefined, ingredientIds: chosen.map((i) => i.id) });
      onOpenChange(false);
      toast.success(t("detail.addedToast", { count: chosen.length }), {
        action: { label: t("detail.viewList"), onClick: () => router.push("/shopping") },
      });
    } catch {
      toast.error(t("detail.addFailed"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`sm:max-w-lg max-h-[min(90vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] flex flex-col ${BOTTOM_SHEET}`}
       
      >
        <DialogHeader className="text-left">
          <DialogTitle className="pr-8">{t("detail.shoppingDialogTitle")}</DialogTitle>
          <DialogDescription>
            {t("detail.shoppingDialogDescription")}
            {recipeServings && servings ? ` ${t("detail.shoppingForServings", { count: servings })}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {t("detail.selectedCount", { selected: chosen.length, total: ingredients.length })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLeft(chosen.length === ingredients.length ? new Set(ingredients.map((i) => i.id)) : new Set())}
          >
            {chosen.length === ingredients.length ? t("detail.deselectAll") : t("detail.selectAll")}
          </Button>
        </div>

        <ul className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="recipe-shopping-list">
          {ingredients.map((ing) => {
            const already = findMergeTarget(onList, ing.name);
            const id = `shop-${ing.id}`;
            return (
              <li key={ing.id}>
                <label htmlFor={id} className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/50">
                  <Checkbox id={id} checked={!left.has(ing.id)} onCheckedChange={() => toggle(ing.id)} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {ing.name}
                    {already && (
                      <span className="block text-xs text-muted-foreground">
                        {t("detail.alreadyOnList")}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{amount(ing)}</span>
                </label>
              </li>
            );
          })}
        </ul>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tCommon("cancel")}
          </Button>
          <Button onClick={submit} disabled={add.isPending || chosen.length === 0}>
            {add.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <ShoppingCart className="size-4" aria-hidden="true" />}
            {add.isPending ? t("detail.addingLabel") : t("detail.addSelected", { count: chosen.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
