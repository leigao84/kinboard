"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChefHat, Clock, Users, Plus, Search, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatDate, type useAddMealPlanEntry } from "@/hooks";
import type { MealType, Recipe } from "@/types/database";
import type { useAddMeal } from "./use-add-meal";

// Recipe sidebar item
function RecipeSidebarItem({
  recipe,
  onSelect,
}: {
  recipe: Recipe;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      className="w-full text-left p-2 rounded-lg hover:bg-muted/50 transition-colors flex items-center gap-3"
    >
      {recipe.image_url ? (
        <img
          src={recipe.image_url}
          alt={recipe.title}
          className="size-12 rounded-lg object-cover flex-shrink-0"
        />
      ) : (
        <div className="size-12 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
          <ChefHat className="size-5 text-muted-foreground" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium line-clamp-1">{recipe.title}</p>
        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
          {recipe.total_time_minutes && (
            <span className="flex items-center gap-0.5">
              <Clock className="size-3" />
              {recipe.total_time_minutes}m
            </span>
          )}
          {recipe.servings && (
            <span className="flex items-center gap-0.5">
              <Users className="size-3" />
              {recipe.servings}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

export function AddMealDialog({
  add,
  isRecipesLoading,
  addEntry,
  intlLocale,
  mealTypeLabel,
}: {
  add: ReturnType<typeof useAddMeal>;
  isRecipesLoading: boolean;
  addEntry: ReturnType<typeof useAddMealPlanEntry>;
  intlLocale: string;
  mealTypeLabel: (type: MealType) => string;
}) {
  const t = useTranslations("meals");
  const {
    showAddDialog,
    setShowAddDialog,
    selectedSlot,
    recipeSearch,
    setRecipeSearch,
    noteInput,
    setNoteInput,
    filteredRecipes,
    handleAddRecipe,
    handleAddNote,
  } = add;

  return (
    <>
    {/*
      Add Meal Dialog.

      `overflow-hidden flex flex-col` is what makes `max-h-[80vh]` safe, and
      the recipe list below is `flex-1 min-h-0` rather than a fixed 300px.
      Without both, this was the dashboard hero bug (#231) in a dialog: the
      contents are sized in px — header, search box, a 300px list, footer,
      about 480px in all — while the clamp is in vh. Below roughly a 620px
      viewport the clamp lands under the content, and with overflow visible
      the surplus was painted outside the dialog with no way to scroll to
      it. `min-h-0` is required because a flex child's default `min-height:
      auto` refuses to shrink below its content, which quietly re-creates
      the overflow the clamp was meant to prevent.

      The recipe detail dialog below has had this shape all along; this one
      was simply never given it.
    */}
    <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("addDialogTitle")}</DialogTitle>
          <DialogDescription>
            {selectedSlot && (
              <>
                {formatDate(selectedSlot.date, intlLocale)} -{" "}
                {mealTypeLabel(selectedSlot.mealType)}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col py-4">
          {/* Search recipes */}
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              placeholder={t("searchRecipes")}
              value={recipeSearch}
              onChange={(e) => setRecipeSearch(e.target.value)}
              className="pl-10"
            />
            {recipeSearch && (
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 -translate-y-1/2 size-7"
                onClick={() => setRecipeSearch("")}
                aria-label={t("clearSearchAria")}
              >
                <X className="size-4" />
              </Button>
            )}
          </div>

          {/* Recipe list */}
          <ScrollArea className="min-h-0 flex-1 pr-4 sm:max-h-[300px]">
            {isRecipesLoading ? (
              <div className="flex flex-col gap-2">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            ) : filteredRecipes.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <ChefHat className="size-8 mx-auto mb-2 opacity-50" />
                <p>{t("noRecipesFound")}</p>
                <Link href="/recipes/new">
                  <Button variant="link" size="sm">
                    {t("createRecipe")}
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {filteredRecipes.map((recipe) => (
                  <RecipeSidebarItem
                    key={recipe.id}
                    recipe={recipe}
                    onSelect={() => handleAddRecipe(recipe)}
                  />
                ))}
              </div>
            )}
          </ScrollArea>

          {/* Divider */}
          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-background px-2 text-muted-foreground">
                {t("or")}
              </span>
            </div>
          </div>

          {/* Note input */}
          <div>
            <p className="text-sm font-medium mb-2">{t("noteHeading")}</p>
            <Textarea
              placeholder={t("notePlaceholder")}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              rows={2}
            />
            <Button
              onClick={handleAddNote}
              disabled={!noteInput.trim() || addEntry.isPending}
              className="mt-2"
            >
              {addEntry.isPending ? (
                <Loader2 className="size-4 mr-2 animate-spin" />
              ) : (
                <Plus className="size-4 mr-2" />
              )}
              {t("noteSave")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
