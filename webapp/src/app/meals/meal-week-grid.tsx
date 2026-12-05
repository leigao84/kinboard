"use client";

import {
  DndContext,
  DragOverlay,
  closestCenter,
  type useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Card, CardContent } from "@/components/ui/card";
import { formatDate, type useMealPlan } from "@/hooks";
import type { MealPlanEntryWithRecipe, MealType, Recipe } from "@/types/database";
import { MEAL_TYPE_ICONS } from "./meal-options";
import { MealSlot } from "./meal-slot";
import { MealEntryCard } from "./meal-entry-card";
import { RecipeSuggestions } from "./recipe-suggestions";

/** The week as a grid, meals by type down the side; drag a meal to move it. */
export function MealWeekGrid({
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
  recipes,
  weekStart,
}: {
  sensors: ReturnType<typeof useSensors>;
  handleDragStart: (event: DragStartEvent) => void;
  handleDragEnd: (event: DragEndEvent) => Promise<void>;
  weekDates: string[];
  today: string;
  intlLocale: string;
  mealTypeLabel: (type: MealType) => string;
  mealPlanData: ReturnType<typeof useMealPlan>["data"];
  handleAddClick: (date: string, mealType: MealType) => void;
  handleEntryAction: (action: string, entry: MealPlanEntryWithRecipe) => Promise<void>;
  activeEntry: MealPlanEntryWithRecipe | null | undefined;
  recipes: Recipe[];
  weekStart: string;
}) {
  return (
    <>
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <Card><CardContent className="p-4 overflow-x-auto">
        {/* Grid Header */}
        <div className="grid grid-cols-[80px_repeat(7,1fr)] gap-2 min-w-[800px]">
          <div />
          {weekDates.map((date) => {
            const isToday = date === today;
            return (
              <div
                key={date}
                className={`text-center p-2 rounded-lg ${
                  isToday
                    ? "bg-primary/10 text-primary font-semibold"
                    : ""
                }`}
              >
                <div className="text-sm">{formatDate(date, intlLocale)}</div>
              </div>
            );
          })}
        </div>

        {/* Grid Body */}
        {(["breakfast", "lunch", "dinner", "snack"] as MealType[]).map(
          (mealType) => {
            const RowIcon = MEAL_TYPE_ICONS[mealType];
            return (
            <div
              key={mealType}
              className="grid grid-cols-[80px_repeat(7,1fr)] gap-2 mt-2 min-w-[800px]"
            >
              <div className="flex flex-col items-center justify-center p-2 gap-1.5 rounded-lg bg-muted/30">
                <RowIcon className="size-4 text-muted-foreground/60" />
                <span className="text-xs font-medium text-muted-foreground/80">
                  {mealTypeLabel(mealType)}
                </span>
              </div>
              {weekDates.map((date) => (
                <MealSlot
                  key={`${date}_${mealType}`}
                  date={date}
                  mealType={mealType}
                  entries={mealPlanData?.entries || []}
                  onAddClick={() => handleAddClick(date, mealType)}
                  onEntryAction={handleEntryAction}
                />
              ))}
            </div>
            );
          })
        }
      </CardContent></Card>

      {/* Drag Overlay */}
      <DragOverlay>
        {activeEntry && (
          <MealEntryCard
            entry={activeEntry}
            onAction={() => {}}
            isDragging
          />
        )}
      </DragOverlay>
    </DndContext>

    {/* Recipe suggestions below grid when empty */}
    {mealPlanData && mealPlanData.entries.length === 0 && (
      <div className="mt-4">
        <RecipeSuggestions
          recipes={recipes}
          seed={weekStart}
          onSelect={() => handleAddClick(today, "dinner")}
        />
      </div>
    )}
    </>
  );
}
