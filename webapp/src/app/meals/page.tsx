"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/page-header";
import { ChefHat, Calendar, Plus, CopyPlus, ShoppingCart, Grid3X3, List, MoreHorizontal } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useMediaQuery } from "@/hooks/use-fit-to-width";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useMealEntryDate, useMealPlan, useRecipe, useRecipes, usePeople, useKeyboardShortcuts, useSwipeNavigation } from "@/hooks";
import { ErrorState } from "@/components/error-state";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { FAB } from "@/components/fab";
import { RecipeShoppingSheet } from "@/components/recipes/recipe-shopping-sheet";
import { addDayFor, suggestedMealType } from "@/lib/meal-plan";
import type { MealPlanEntryWithRecipe, MealType, Recipe } from "@/types/database";
import { useMealWeek } from "./use-meal-week";
import { useMealDrag } from "./use-meal-drag";
import { useMealActions } from "./use-meal-actions";
import { useMealSheet } from "./use-meal-sheet";
import { MealWeekHeader } from "./meal-week-header";
import { MealPlanLoading, MealPlanEmpty } from "./meal-plan-states";
import { MealWeekGrid } from "./meal-week-grid";
import { MealWeekList } from "./meal-week-list";
import { MealSheet } from "./meal-sheet";
import { WeekShoppingSheet } from "./week-shopping-sheet";
import type { MealCardAction } from "./meal-entry-card";

/*
  The meal planner. It holds the week, the data and the state the pieces
  share; each concern lives next to it:
    use-meal-week       which week, its days, the way to the others
    use-meal-sheet      the meal sheet: planning a meal, and a planned one
    use-meal-actions    moving (with undo) and deleting (with undo)
    use-meal-drag       dragging a meal to another slot, in both views
    meal-sheet, week-shopping-sheet: the two sheets
    meal-week-grid, meal-week-list, meal-slot, meal-entry-card,
    meal-plan-states, meal-week-header, recipe-suggestions: what they draw.
  The rules that are not drawing are in lib/meal-plan.ts.
*/
export default function MealPlannerPage() {
  useKeyboardShortcuts();

  const t = useTranslations("meals");
  const tRecipes = useTranslations("recipes");
  const intlLocale = useIntlLocale();
  const mealTypeLabel = (type: MealType) => t(`mealType.${type}` as "mealType.breakfast");

  // Start with the list. Larger screens can switch to the grid in the menu.
  const narrow = useMediaQuery("(max-width: 767px)");
  const [picked, setPicked] = useState<{ narrow: boolean; mode: "grid" | "list" } | null>(null);
  const viewMode: "grid" | "list" = picked && picked.narrow === narrow ? picked.mode : "list";

  const { weekStart, weekDates, goToPrevWeek, goToNextWeek, goToCurrentWeek, goToDay, weekRangeDisplay, isCurrentWeek, today } =
    useMealWeek(intlLocale);

  const { data: mealPlanData, isLoading: isMealPlanLoading, isError: isMealPlanError, refetch: refetchMealPlan } = useMealPlan(weekStart);
  const { data: recipes = [], isLoading: isRecipesLoading } = useRecipes();
  const { data: peopleData } = usePeople();
  const people = useMemo(() => peopleData ?? [], [peopleData]);
  const entries = mealPlanData?.entries ?? [];

  const actions = useMealActions({ intlLocale, mealTypeLabel });
  const sheet = useMealSheet({ people, weekOf: actions.weekOf, actions });
  const { sensors, handleDragStart, handleDragEnd, handleDragCancel, isDragActive, activeEntry, draggingRef } = useMealDrag({ mealPlanData, actions });

  const [showWeekShopping, setShowWeekShopping] = useState(false);
  const [shopFor, setShopFor] = useState<{ recipeId: string; servings: number | null } | null>(null);

  // A sideways swipe turns the week, as on the calendar; not while a meal is dragged.
  useSwipeNavigation({
    onSwipe: (direction) => {
      if (draggingRef.current) return;
      if (direction === "left") goToNextWeek();
      else goToPrevWeek();
    },
  });

  const addDay = addDayFor(weekDates, today);
  const handleAddClick = (date: string, mealType: MealType) => sheet.openNew(date, mealType);
  const addAnywhere = () => sheet.openNew(addDay, suggestedMealType(entries.filter((e) => e.date === addDay)));
  const onSuggestion = (recipe: Recipe) => sheet.openNew(addDay, suggestedMealType(entries.filter((e) => e.date === addDay)), recipe);

  const handleEntryAction = (action: MealCardAction, entry: MealPlanEntryWithRecipe) => {
    if (action === "open") sheet.openEntry(entry);
    else if (action === "postpone") void actions.postpone(entry);
    else if (action === "shopping" && entry.recipe_id) setShopFor({ recipeId: entry.recipe_id, servings: entry.servings });
    else if (action === "delete") actions.setPendingDelete(entry);
  };

  // ?meal=<id> (a row on Home): that meal's sheet, once its week has loaded.
  // Not in the week /meals opens on (Home counts "today" on the device,
  // /meals in the family's zone): look up its day and go to that week.
  const searchParams = useSearchParams();
  const [mealParam] = useState(() => searchParams.get("meal"));
  const deepLinked = useRef(false);
  const inWeek = !!mealPlanData?.entries.some((e) => e.id === mealParam);
  const { data: linkedDate, isFetched: linkedDateFetched } = useMealEntryDate(mealParam, !!mealPlanData && !inWeek);
  useEffect(() => {
    if (!mealParam || deepLinked.current || !mealPlanData) return;
    const entry = mealPlanData.entries.find((e) => e.id === mealParam);
    if (entry) {
      deepLinked.current = true;
      sheet.openEntry(entry);
    } else if (linkedDate && !weekDates.includes(linkedDate)) {
      goToDay(linkedDate);
    } else if (linkedDateFetched) {
      // Gone (deleted), or another family's: the week as it is.
      deepLinked.current = true;
    }
  }, [mealParam, mealPlanData, sheet, linkedDate, linkedDateFetched, weekDates, goToDay]);

  const weekView = {
    sensors,
    handleDragStart,
    handleDragEnd,
    handleDragCancel,
    weekDates,
    today,
    intlLocale,
    mealTypeLabel,
    mealPlanData,
    people,
    handleAddClick,
    handleEntryAction,
    activeEntry,
  };

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />

        <div className="relative z-10 p-4 md:p-8 max-w-7xl mx-auto safe-area-inset wall-portrait:max-w-none">
          <PageHeader
            icon={Calendar}
            title={t("title")}
            backHref="/"
            className="mb-4"
            actions={
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  className="min-h-11"
                  onClick={() => setShowWeekShopping(true)}
                  disabled={!entries.some((e) => e.recipe_id)}
                  data-testid="week-shopping-open"
                >
                  <ShoppingCart className="size-4" aria-hidden="true" />
                  {t("shoppingButton")}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" className="size-11" aria-label={t("moreAria")}>
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link href="/recipes">
                        <ChefHat className="size-4 mr-2" />
                        {t("recipesButton")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!mealPlanData || actions.isCopying}
                      onClick={() => void actions.copyWeekBefore(weekStart)}
                      data-testid="copy-week-before"
                    >
                      <CopyPlus className="size-4 mr-2" />
                      {t("copyWeek")}
                    </DropdownMenuItem>
                    {!narrow && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setPicked({ narrow, mode: viewMode === "grid" ? "list" : "grid" })}>
                          {viewMode === "grid" ? <List className="size-4 mr-2" /> : <Grid3X3 className="size-4 mr-2" />}
                          {viewMode === "grid" ? tRecipes("listViewAria") : tRecipes("gridViewAria")}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            }
          />

          <MealWeekHeader
            weekStart={weekStart}
            weekRangeDisplay={weekRangeDisplay}
            isCurrentWeek={isCurrentWeek}
            goToPrevWeek={goToPrevWeek}
            goToNextWeek={goToNextWeek}
            goToCurrentWeek={goToCurrentWeek}
          />

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
            {isMealPlanError ? (
              <Card><CardContent className="p-4">
                <ErrorState title={t("loadErrorTitle")} message={t("loadErrorMessage")} onRetry={() => refetchMealPlan()} />
              </CardContent></Card>
            ) : isMealPlanLoading ? (
              <MealPlanLoading viewMode={viewMode} />
            ) : mealPlanData && entries.length === 0 && viewMode === "list" ? (
              <MealPlanEmpty recipes={recipes} seed={weekStart} onAdd={addAnywhere} onCopyWeek={() => void actions.copyWeekBefore(weekStart)} isCopying={actions.isCopying} onSuggestion={onSuggestion} />
            ) : viewMode === "grid" ? (
              <MealWeekGrid {...weekView} recipes={recipes} onSuggestion={onSuggestion} />
            ) : (
              <MealWeekList {...weekView} isDragActive={isDragActive} />
            )}
          </motion.div>
        </div>

        {sheet.draft && (
          <MealSheet
            sheet={sheet}
            actions={actions}
            recipes={recipes}
            isRecipesLoading={isRecipesLoading}
            people={people}
            intlLocale={intlLocale}
            mealTypeLabel={mealTypeLabel}
            onShop={(recipeId, servings) => {
              sheet.close();
              setShopFor({ recipeId, servings });
            }}
          />
        )}

        <WeekShoppingSheet
          open={showWeekShopping}
          onOpenChange={setShowWeekShopping}
          weekStart={weekStart}
          today={today}
          intlLocale={intlLocale}
          mealTypeLabel={mealTypeLabel}
        />

        <MealShoppingSheet shopFor={shopFor} onClose={() => setShopFor(null)} />

        <ConfirmDestructive
          open={!!actions.pendingDelete}
          onOpenChange={(open) => !open && actions.setPendingDelete(null)}
          title={t("deleteDialogTitle")}
          description={t("deleteDialogDescription")}
          onConfirm={actions.confirmDelete}
        />

        <FAB icon={Plus} onClick={addAnywhere} ariaLabel={t("fabAria")} className="sm:hidden" />
      </main>
    </TooltipProvider>
  );
}

/** A planned recipe's "Auf die Einkaufsliste": /recipes' own sheet, at the planned servings. */
function MealShoppingSheet({ shopFor, onClose }: { shopFor: { recipeId: string; servings: number | null } | null; onClose: () => void }) {
  const { data: recipe } = useRecipe(shopFor?.recipeId ?? null);
  const ingredients = useMemo(
    () => [...(recipe?.ingredients ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [recipe],
  );
  if (!shopFor || !recipe || recipe.id !== shopFor.recipeId) return null;
  return (
    <RecipeShoppingSheet
      open
      onOpenChange={(open) => !open && onClose()}
      recipeId={recipe.id}
      recipeServings={recipe.servings}
      servings={shopFor.servings ?? recipe.servings}
      ingredients={ingredients}
    />
  );
}
