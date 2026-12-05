"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/page-header";
import {
  ChefHat,
  Calendar,
  Plus,
  ShoppingCart,
  Grid3X3,
  List,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  useMealPlan,
  useAddMealPlanEntry,
  useRescheduleMealPlanEntry,
  useRecipes,
  useKeyboardShortcuts,
  useSwipeNavigation,
} from "@/hooks";
import { ErrorState } from "@/components/error-state";
import { FAB } from "@/components/fab";
import type { MealType } from "@/types/database";
import { useMealWeek } from "./use-meal-week";
import { useAddMeal } from "./use-add-meal";
import { useMealDrag } from "./use-meal-drag";
import { useWeekShopping } from "./use-week-shopping";
import { useMealEntryDialogs } from "./use-meal-entry-dialogs";
import { MealWeekNav } from "./meal-week-nav";
import { MealPlanLoading, MealPlanEmpty } from "./meal-plan-states";
import { MealWeekGrid } from "./meal-week-grid";
import { MealWeekList } from "./meal-week-list";
import { AddMealDialog } from "./add-meal-dialog";
import { WeekShoppingDialog } from "./week-shopping-dialog";
import { RescheduleMealDialog, EditMealNoteDialog, DeleteMealDialog } from "./meal-entry-dialogs";
import { MealIngredientsDialog, MealRecipeDetailDialog } from "./meal-recipe-dialogs";

/*
  The meal planner. It holds the week, the data and the state the pieces
  share; each concern lives next to it:
    use-meal-week            which week, its days, the way to the others
    use-add-meal             planning a meal into a slot (add-meal-dialog)
    use-meal-drag            dragging a meal to another slot, in both views
    use-week-shopping        the week's shopping list (week-shopping-dialog)
    use-meal-entry-dialogs   what a planned meal's menu opens
                             (meal-entry-dialogs, meal-recipe-dialogs)
    meal-week-grid, meal-week-list, meal-slot, meal-entry-card,
    meal-plan-states, meal-week-nav, recipe-suggestions: what they draw.
*/
export default function MealPlannerPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("meals");
  const tRecipes = useTranslations("recipes");
  const intlLocale = useIntlLocale();
  const mealTypeLabel = (type: MealType) => t(`mealType.${type}` as "mealType.breakfast");

  // State - default to list on mobile, grid on desktop
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // Auto-switch to appropriate view based on screen size
  useEffect(() => {
    const checkScreenSize = () => {
      const isMobile = window.innerWidth < 768;
      setViewMode(isMobile ? "list" : "grid");
    };

    checkScreenSize();
    window.addEventListener("resize", checkScreenSize);
    return () => window.removeEventListener("resize", checkScreenSize);
  }, []);

  const {
    weekStart,
    weekDates,
    goToPrevWeek,
    goToNextWeek,
    goToCurrentWeek,
    weekRangeDisplay,
    isCurrentWeek,
    today,
  } = useMealWeek(intlLocale);

  // Data fetching
  const { data: mealPlanData, isLoading: isMealPlanLoading, isError: isMealPlanError, refetch: refetchMealPlan } = useMealPlan(weekStart);
  const { data: recipes = [], isLoading: isRecipesLoading } = useRecipes();

  // Mutations
  const addEntry = useAddMealPlanEntry();
  // Shared by dragging and the Reschedule dialog.
  const rescheduleEntry = useRescheduleMealPlanEntry();

  const add = useAddMeal({ recipes, weekStart, addEntry });
  const { handleAddClick } = add;
  const shopping = useWeekShopping(weekStart);
  const { setShowShoppingDialog } = shopping;
  const dialogs = useMealEntryDialogs({ weekStart, rescheduleEntry });
  const { handleEntryAction } = dialogs;
  const { sensors, handleDragStart, handleDragEnd, isDragActive, activeEntry } =
    useMealDrag({ weekStart, mealPlanData, rescheduleEntry });

  // Entries with recipes for shopping
  const entriesWithRecipes = mealPlanData?.entries.filter((e) => e.recipe_id) || [];

  // What both views of the week draw from.
  const weekView = {
    sensors,
    handleDragStart,
    handleDragEnd,
    weekDates,
    today,
    intlLocale,
    mealTypeLabel,
    mealPlanData,
    handleAddClick,
    handleEntryAction,
    activeEntry,
  };

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        {/* Background */}
        <div className="page-gradient" />

        {/* The phone's add button (FAB, below) reserves room under the last
            day itself. Without it the last day of the week ended at the bottom
            of the scroll with its meals' option menus underneath the FAB, so
            they could not be tapped: a Monday-start household lost Sunday's
            menu, a Sunday-start one Saturday's (KB-04). */}
        <div className="relative z-10 p-4 md:p-8 max-w-7xl mx-auto safe-area-inset">
          <PageHeader
            icon={Calendar}
            title={t("title")}
            subtitle={t("subtitle")}
            backHref="/"
            className="mb-8"
            actions={
              <>
                <div className="hidden md:flex items-center border rounded-lg p-1">
                  <Button aria-label={tRecipes("gridViewAria")} aria-pressed={viewMode === "grid"}
                    variant={viewMode === "grid" ? "outline" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("grid")}
                    className="h-8 px-3"
                  >
                    <Grid3X3 className="size-4" />
                  </Button>
                  <Button aria-label={tRecipes("listViewAria")} aria-pressed={viewMode === "list"}
                    variant={viewMode === "list" ? "outline" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("list")}
                    className="h-8 px-3"
                  >
                    <List className="size-4" />
                  </Button>
                </div>
                <Button
                  onClick={() => setShowShoppingDialog(true)}
                  disabled={entriesWithRecipes.length === 0}
                >
                  <ShoppingCart className="size-4 mr-2" />
                  {t("shoppingButton")}
                </Button>
                <Link href="/recipes">
                  <Button variant="outline">
                    <ChefHat className="size-4 mr-2" />
                    {t("recipesButton")}
                  </Button>
                </Link>
              </>
            }
          />

          {/* Week Navigation */}
          <MealWeekNav
            weekStart={weekStart}
            weekRangeDisplay={weekRangeDisplay}
            isCurrentWeek={isCurrentWeek}
            goToPrevWeek={goToPrevWeek}
            goToNextWeek={goToNextWeek}
            goToCurrentWeek={goToCurrentWeek}
          />

          {/* Main Content */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
          >
            {isMealPlanError ? (
              <Card><CardContent className="p-4">
                <ErrorState
                  title={t("loadErrorTitle")}
                  message={t("loadErrorMessage")}
                  onRetry={() => refetchMealPlan()}
                />
              </CardContent></Card>
            ) : isMealPlanLoading ? (
              <MealPlanLoading viewMode={viewMode} />
            ) : mealPlanData && mealPlanData.entries.length === 0 && viewMode === "list" ? (
              <MealPlanEmpty today={today} recipes={recipes} weekStart={weekStart} handleAddClick={handleAddClick} />
            ) : viewMode === "grid" ? (
              <MealWeekGrid {...weekView} recipes={recipes} weekStart={weekStart} />
            ) : (
              // List View
              <MealWeekList {...weekView} isDragActive={isDragActive} />
            )}
          </motion.div>
        </div>

        <AddMealDialog
          add={add}
          isRecipesLoading={isRecipesLoading}
          addEntry={addEntry}
          intlLocale={intlLocale}
          mealTypeLabel={mealTypeLabel}
        />

        <RescheduleMealDialog dialogs={dialogs} rescheduleEntry={rescheduleEntry} mealTypeLabel={mealTypeLabel} />

        <WeekShoppingDialog
          shopping={shopping}
          entriesWithRecipes={entriesWithRecipes}
          intlLocale={intlLocale}
          mealTypeLabel={mealTypeLabel}
        />

        <MealIngredientsDialog dialogs={dialogs} />

        <MealRecipeDetailDialog dialogs={dialogs} intlLocale={intlLocale} mealTypeLabel={mealTypeLabel} />

        <EditMealNoteDialog dialogs={dialogs} weekStart={weekStart} />

        <DeleteMealDialog dialogs={dialogs} />

        {/* Mobile add FAB */}
        <FAB
          icon={Plus}
          onClick={() => handleAddClick(today, "dinner")}
          ariaLabel={t("fabAria")}
          className="sm:hidden"
        />
      </main>
    </TooltipProvider>
  );
}
