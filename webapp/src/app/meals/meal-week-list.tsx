"use client";

import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  type useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { useMealPlan } from "@/hooks";
import type { MealPlanEntryWithRecipe, MealType } from "@/types/database";
import { MEAL_TYPE_ICONS } from "./meal-options";
import { ListMealGroup } from "./meal-slot";
import { MealEntryCard } from "./meal-entry-card";

/** The week as a list of days, the phone's default; drag a meal to move it. */
export function MealWeekList({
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
  isDragActive,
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
  isDragActive: boolean;
}) {
  const t = useTranslations("meals");
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
    <div className="flex flex-col gap-3">
      {weekDates.map((date) => {
        const dayEntries = mealPlanData?.entries.filter(
          (e) => e.date === date
        ) || [];
        const d = new Date(date + "T12:00:00");
        const isToday = date === today;
        const hasMeals = dayEntries.length > 0;

        return (
          <Card
            key={date}
            className={isToday ? "ring-2 ring-primary/50" : undefined}
          >
            <CardContent className="p-3">
            <div className="flex items-center justify-between mb-2">
              <h3
                className={`font-semibold text-sm ${
                  isToday ? "text-primary" : ""
                }`}
              >
                {d.toLocaleDateString(intlLocale, {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                })}
                {isToday && (
                  <Badge variant="secondary" className="ml-2 text-3xs">
                    {t("todayBadge")}
                  </Badge>
                )}
              </h3>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                onClick={() => handleAddClick(date, "dinner")}
                aria-label={t("addAnotherAria")}
              >
                <Plus className="size-4" />
              </Button>
            </div>

            {hasMeals || isDragActive ? (
              <div className="flex flex-col gap-1.5">
                {(["breakfast", "lunch", "dinner", "snack"] as MealType[]).map(
                  (mealType) => {
                    const typeEntries = dayEntries.filter(
                      (e) => e.meal_type === mealType
                    );
                    // Empty rows appear only while dragging: they
                    // exist to be dropped onto, and showing four
                    // near-blank rows per day the rest of the time
                    // would bury the meals that are actually planned.
                    if (typeEntries.length === 0 && !isDragActive) return null;

                    return (
                      <ListMealGroup
                        key={mealType}
                        date={date}
                        mealType={mealType}
                        label={mealTypeLabel(mealType)}
                        icon={MEAL_TYPE_ICONS[mealType]}
                        isEmpty={typeEntries.length === 0}
                      >
                        <div className="flex flex-col gap-1.5">
                          {typeEntries.map((entry) => (
                            <MealEntryCard
                              key={entry.id}
                              entry={entry}
                              onAction={(action) =>
                                handleEntryAction(action, entry)
                              }
                            />
                          ))}
                        </div>
                      </ListMealGroup>
                    );
                  }
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground/30 py-1">
                {t("listEmpty")}
              </p>
            )}
            </CardContent>
          </Card>
        );
      })}
    </div>

    <DragOverlay>
      {activeEntry && (
        <MealEntryCard entry={activeEntry} onAction={() => {}} isDragging />
      )}
    </DragOverlay>
    </DndContext>
  );
}
