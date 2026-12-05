"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChefHat, Clock, Users, ShoppingCart, Loader2 } from "lucide-react";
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
import type { MealType } from "@/types/database";
import { pressable } from "@/lib/pressable";
import type { MealEntryDialogs } from "./use-meal-entry-dialogs";

/** Which of a planned recipe's ingredients go on the shopping list. */
export function MealIngredientsDialog({ dialogs }: { dialogs: MealEntryDialogs }) {
  const t = useTranslations("meals");
  const tCommon = useTranslations("common");
  const {
    showIngredientDialog, setShowIngredientDialog,
    ingredientEntry, setIngredientEntry,
    selectedIngredients,
    ingredientRecipe,
    toggleIngredient,
    toggleAllIngredients,
    addToShoppingList,
    handleAddIngredientsToShopping,
  } = dialogs;

  return (
    <>
    {/* Ingredient Selection Dialog for Single Entry */}
    <Dialog open={showIngredientDialog} onOpenChange={setShowIngredientDialog}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("ingredientDialogTitle")}</DialogTitle>
          <DialogDescription>
            {ingredientEntry?.recipe?.title && t.rich("ingredientDialogDescription", {
              recipe: ingredientEntry.recipe.title,
              bold: (chunks) => <strong>{chunks}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="py-4">
          <div className="flex items-center justify-between mb-4">
            <span className="text-sm text-muted-foreground">
              {t("ingredientsSelectedCount", { selected: selectedIngredients.size, total: ingredientRecipe?.ingredients?.length || 0 })}
            </span>
            <Button variant="ghost" size="sm" onClick={toggleAllIngredients}>
              {selectedIngredients.size === ingredientRecipe?.ingredients?.length
                ? t("deselectAllIngredients")
                : t("selectAllIngredients")}
            </Button>
          </div>

          <ScrollArea className="h-[300px] pr-4">
            <div className="flex flex-col gap-2">
              {!ingredientRecipe?.ingredients ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="size-6 animate-spin text-muted-foreground" />
                </div>
              ) : ingredientRecipe.ingredients.length === 0 ? (
                <p className="text-center text-muted-foreground py-8">
                  {t("noIngredients")}
                </p>
              ) : (
                ingredientRecipe.ingredients.map((ingredient) => (
                  <div
                    key={ingredient.id}
                    {...pressable(() => toggleIngredient(ingredient.id))} role="checkbox" aria-checked={selectedIngredients.has(ingredient.id)}
                    className="flex items-center gap-3 p-3 rounded-lg border hover:bg-muted/50 cursor-pointer transition-colors"
                  >
                    <div
                      className={`size-5 shrink-0 rounded-md border flex items-center justify-center transition-colors ${
                        selectedIngredients.has(ingredient.id)
                          ? "bg-primary border-primary text-primary-foreground"
                          : "border-input"
                      }`}
                    >
                      {selectedIngredients.has(ingredient.id) && (
                        <svg className="size-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </div>
                    <span className="flex-1">
                      {ingredient.quantity && (
                        <span className="font-medium">
                          {ingredient.quantity}
                          {ingredient.unit && ` ${ingredient.unit}`}{" "}
                        </span>
                      )}
                      {ingredient.name}
                      {ingredient.notes && (
                        <span className="text-muted-foreground">
                          {" "}
                          ({ingredient.notes})
                        </span>
                      )}
                    </span>
                  </div>
                ))
              )}
            </div>
          </ScrollArea>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setShowIngredientDialog(false);
              setIngredientEntry(null);
            }}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            onClick={handleAddIngredientsToShopping}
            disabled={addToShoppingList.isPending}
          >
            {addToShoppingList.isPending ? (
              <Loader2 className="size-4 mr-2 animate-spin" />
            ) : (
              <ShoppingCart className="size-4 mr-2" />
            )}
            {selectedIngredients.size > 0
              ? t("addIngredientsSelected", { count: selectedIngredients.size })
              : t("addIngredientsAll")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}

/** A planned recipe, read in place, with the way to the recipe and the shopping list. */
export function MealRecipeDetailDialog({
  dialogs,
  intlLocale,
  mealTypeLabel,
}: {
  dialogs: MealEntryDialogs;
  intlLocale: string;
  mealTypeLabel: (type: MealType) => string;
}) {
  const t = useTranslations("meals");
  const {
    showDetailDialog, setShowDetailDialog,
    detailEntry,
    detailRecipe,
    isDetailLoading,
    detailInstructions,
    handleEntryAction,
  } = dialogs;

  return (
    <>
    {/* Recipe Detail Dialog */}
    <Dialog open={showDetailDialog} onOpenChange={setShowDetailDialog}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ChefHat className="size-5 text-primary" />
            {detailEntry?.recipe?.title || t("detailDialogFallback")}
          </DialogTitle>
          {detailEntry && (
            <DialogDescription>
              {formatDate(detailEntry.date, intlLocale)} - {mealTypeLabel(detailEntry.meal_type)}
              {detailEntry.servings && ` ${t("detailServings", { count: detailEntry.servings })}`}
            </DialogDescription>
          )}
        </DialogHeader>

        <ScrollArea className="flex-1 -mx-6 px-6">
          {isDetailLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-8 animate-spin text-muted-foreground" />
            </div>
          ) : detailRecipe ? (
            <div className="flex flex-col gap-6 py-4">
              {/* Recipe image */}
              {detailRecipe.image_url && (
                <div className="relative aspect-video rounded-xl overflow-hidden">
                  <img
                    src={detailRecipe.image_url}
                    alt={detailRecipe.title}
                    className="absolute inset-0 size-full object-cover"
                  />
                </div>
              )}

              {/* Recipe info */}
              <div className="flex flex-wrap gap-4">
                {detailRecipe.prep_time_minutes && (
                  <div className="flex items-center gap-2 text-sm">
                    <Clock className="size-4 text-muted-foreground" />
                    <span>{t("detailPrepTime", { minutes: detailRecipe.prep_time_minutes })}</span>
                  </div>
                )}
                {detailRecipe.cook_time_minutes && (
                  <div className="flex items-center gap-2 text-sm">
                    <Clock className="size-4 text-muted-foreground" />
                    <span>{t("detailCookTime", { minutes: detailRecipe.cook_time_minutes })}</span>
                  </div>
                )}
                {detailRecipe.servings && (
                  <div className="flex items-center gap-2 text-sm">
                    <Users className="size-4 text-muted-foreground" />
                    <span>{t("detailServingsSection", { count: detailRecipe.servings })}</span>
                  </div>
                )}
              </div>

              {/* Description */}
              {detailRecipe.description && (
                <div>
                  <h4 className="text-sm font-semibold mb-2">{t("detailDescriptionHeading")}</h4>
                  <p className="text-sm text-muted-foreground">{detailRecipe.description}</p>
                </div>
              )}

              {/* Ingredients */}
              {detailRecipe.ingredients && detailRecipe.ingredients.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-2">
                    {t("detailIngredientsHeading", { count: detailRecipe.ingredients.length })}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {detailRecipe.ingredients.map((ing) => (
                      <div
                        key={ing.id}
                        className="flex items-center gap-2 text-sm p-2 rounded-lg bg-muted/30"
                      >
                        <span className="font-medium text-primary">
                          {ing.quantity}
                          {ing.unit && ` ${ing.unit}`}
                        </span>
                        <span>{ing.name}</span>
                        {ing.notes && (
                          <span className="text-muted-foreground text-xs">({ing.notes})</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Instructions */}
              {detailInstructions.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-2">{t("detailInstructionsHeading")}</h4>
                  <ol className="space-y-3">
                    {detailInstructions.map((instruction, index) => (
                      <li key={index} className="flex gap-3 text-sm">
                        <span className="shrink-0 size-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-medium">
                          {instruction.step}
                        </span>
                        <span className="flex-1 text-muted-foreground whitespace-pre-wrap">
                          {instruction.text}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Note if present */}
              {detailEntry?.note && (
                <div>
                  <h4 className="text-sm font-semibold mb-2">{t("detailNoteHeading")}</h4>
                  <p className="text-sm text-muted-foreground italic">{detailEntry.note}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">
              {t("detailLoadFailed")}
            </div>
          )}
        </ScrollArea>

        <DialogFooter className="flex-shrink-0 gap-2 sm:gap-0">
          <Link href={`/recipes/${detailEntry?.recipe_id}`}>
            <Button variant="outline">
              <ChefHat className="size-4 mr-2" />
              {t("detailGoToRecipe")}
            </Button>
          </Link>
          <Button
            onClick={() => {
              if (detailEntry) {
                setShowDetailDialog(false);
                handleEntryAction("shopping", detailEntry);
              }
            }}
            disabled={!detailEntry?.recipe_id}
          >
            <ShoppingCart className="size-4 mr-2" />
            {t("detailToShopping")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
