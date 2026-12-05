"use client";

import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { useDroppable } from "@dnd-kit/core";
import type { MealPlanEntryWithRecipe, MealType } from "@/types/database";
import { MEAL_TYPE_ICONS, pickMealHint } from "./meal-options";
import { MealEntryCard } from "./meal-entry-card";

// Meal slot droppable component
/**
 * A meal-type row in list view, as a drop target.
 *
 * List view is the default on mobile, and it had no DndContext at all — the
 * cards carried drag listeners that could never fire, so the reorder gesture
 * the grid advertises simply did nothing on a phone. Same drop-target id
 * contract as MealSlot (`date_mealType`) so one handler serves both views.
 */
export function ListMealGroup({
  date,
  mealType,
  label,
  icon: TypeIcon,
  children,
  isEmpty,
}: {
  date: string;
  mealType: MealType;
  label: string;
  icon: (typeof MEAL_TYPE_ICONS)[MealType];
  children?: React.ReactNode;
  isEmpty?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${date}_${mealType}` });

  return (
    <div
      ref={setNodeRef}
      className={`rounded-lg transition-colors ${
        isOver
          ? "bg-primary/15 ring-1 ring-primary"
          : isEmpty
          ? "border border-dashed border-border/40"
          : ""
      } ${isEmpty ? "px-2 py-1.5" : ""}`}
    >
      <p className="text-kiosk-label mb-1 flex items-center gap-1">
        <TypeIcon className="size-3.5" />
        {label}
      </p>
      {children}
    </div>
  );
}

export function MealSlot({
  date,
  mealType,
  entries,
  onAddClick,
  onEntryAction,
}: {
  date: string;
  mealType: MealType;
  entries: MealPlanEntryWithRecipe[];
  onAddClick: () => void;
  onEntryAction: (action: string, entry: MealPlanEntryWithRecipe) => void;
}) {
  const t = useTranslations("meals");
  const tHints = useTranslations("mealHints");
  const slotEntries = entries.filter(
    (e) => e.date === date && e.meal_type === mealType
  );

  // Make this slot a drop target with ID format: date_mealType
  const { setNodeRef, isOver } = useDroppable({
    id: `${date}_${mealType}`,
  });

  const MealIcon = MEAL_TYPE_ICONS[mealType];
  // Seeded hint from the locale-aware mealHints namespace
  const hint = pickMealHint(tHints(mealType), mealType, date);

  return (
    <div
      ref={setNodeRef}
      className={`min-h-[90px] min-w-0 p-2 rounded-lg border transition-colors ${
        isOver
          ? "bg-primary/15 border-primary border-solid"
          : slotEntries.length === 0
          ? "border-dashed border-border/40 hover:border-primary/40 hover:bg-accent/40"
          : "border-solid border-border bg-muted/30"
      }`}
    >
      {slotEntries.length === 0 ? (
        <button
          onClick={onAddClick}
          aria-label={hint ? t("addHintAria", { hint }) : t("emptyAction")}
          className="size-full min-h-[60px] flex flex-col items-center justify-center gap-1.5 text-muted-foreground/50 hover:text-muted-foreground hover:bg-primary/5 active:bg-primary/10 transition-all duration-200 group rounded-md"
        >
          <div className="flex items-center gap-1.5">
            <MealIcon className="size-3.5" />
            <Plus className="size-3.5 text-primary/60 group-hover:text-primary" />
          </div>
          {hint && <span className="text-2xs">{hint}?</span>}
        </button>
      ) : (
        <div className="flex flex-col gap-2">
          {slotEntries.map((entry) => (
            <MealEntryCard
              key={entry.id}
              entry={entry}
              onAction={(action) => onEntryAction(action, entry)}
            />
          ))}
          <button
            onClick={onAddClick}
            aria-label={t("addAnotherAria")}
            className="w-full py-1 text-xs text-muted-foreground/50 hover:text-muted-foreground transition-colors flex items-center justify-center gap-1"
          >
            <Plus className="size-3" />
            {t("addInline")}
          </button>
        </div>
      )}
    </div>
  );
}
