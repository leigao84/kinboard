import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import type { useMealPlan, useRescheduleMealPlanEntry } from "@/hooks";
import type { MealType } from "@/types/database";

/** Dragging a meal to another slot, in either view. */
export function useMealDrag({
  weekStart,
  mealPlanData,
  rescheduleEntry,
}: {
  weekStart: string;
  mealPlanData: ReturnType<typeof useMealPlan>["data"];
  rescheduleEntry: ReturnType<typeof useRescheduleMealPlanEntry>;
}) {
  const t = useTranslations("meals");
  const [activeId, setActiveId] = useState<string | null>(null);

  // DnD sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor)
  );

  // DnD handlers
  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as string);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;

    if (!over || active.id === over.id) return;

    // Parse drop target to get date and meal type
    const [targetDate, targetMealType] = (over.id as string).split("_");
    if (!targetDate || !targetMealType) return;

    try {
      await rescheduleEntry.mutateAsync({
        entryId: active.id as string,
        newDate: targetDate,
        newMealType: targetMealType as MealType,
        currentWeekStart: weekStart,
      });
    } catch {
      toast.error(t("moveFailed"));
    }
  };

  // Get active entry for drag overlay
  const isDragActive = activeId !== null;
  const activeEntry = activeId
    ? mealPlanData?.entries.find((e) => e.id === activeId)
    : null;

  return { sensors, handleDragStart, handleDragEnd, isDragActive, activeEntry };
}
