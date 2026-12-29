import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { restoreFromBin } from "@/lib/recycle-bin";
import { dayAsDate, shiftDay } from "@/lib/meal-plan";
import {
  formatDate,
  getWeekStart,
  mealPlanQueryKeys,
  useCopyWeekBefore,
  useDeleteMealPlanEntries,
  useDeleteMealPlanEntry,
  useRescheduleMealPlanEntry,
  useWeekStart,
} from "@/hooks";
import type { MealPlanEntryWithRecipe, MealType } from "@/types/database";

/**
 * Moving, deleting and copying planned meals, each with an undo: a drag, "Auf
 * morgen", and a new day or meal in the sheet all move through `move`. A
 * move used to happen without a word, so Sunday's "auf morgen" took the meal
 * out of the week on screen and it was simply gone.
 */
export function useMealActions({ intlLocale, mealTypeLabel }: { intlLocale: string; mealTypeLabel: (type: MealType) => string }) {
  const t = useTranslations("meals");
  const tCommon = useTranslations("common");
  const reschedule = useRescheduleMealPlanEntry();
  const deleteEntry = useDeleteMealPlanEntry();
  const copyBefore = useCopyWeekBefore();
  const deleteEntries = useDeleteMealPlanEntries();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  const { weekStartsOn } = useWeekStart();
  const [pendingDelete, setPendingDelete] = useState<MealPlanEntryWithRecipe | null>(null);

  const weekOf = (date: string) => getWeekStart(dayAsDate(date), weekStartsOn);

  const shift = (entryId: string, from: string, to: string, mealType: MealType) =>
    reschedule.mutateAsync({ entryId, newDate: to, newMealType: mealType, currentWeekStart: weekOf(from) });

  /** Move a meal to another day or meal, and offer to put it back. */
  const move = async (entry: MealPlanEntryWithRecipe, date: string, mealType: MealType) => {
    if (entry.date === date && entry.meal_type === mealType) return;
    try {
      await shift(entry.id, entry.date, date, mealType);
    } catch {
      toast.error(t("moveFailed"));
      return;
    }
    announceMove(entry, date, mealType);
  };

  /** The toast after a move, for a move written elsewhere (the sheet's save). */
  const announceMove = (entry: MealPlanEntryWithRecipe, date: string, mealType: MealType) => {
    showUndoToast({
      message: t("movedToast", { day: formatDate(date, intlLocale), meal: mealTypeLabel(mealType) }),
      undoLabel: tCommon("undo"),
      errorMessage: tCommon("undoFailed"),
      onUndo: async () => {
        await shift(entry.id, date, entry.date, entry.meal_type as MealType);
      },
    });
  };

  const postpone = (entry: MealPlanEntryWithRecipe) => move(entry, shiftDay(entry.date, 1), entry.meal_type as MealType);

  const confirmDelete = async () => {
    const entry = pendingDelete;
    setPendingDelete(null);
    if (!entry) return;
    const weekStart = weekOf(entry.date);
    try {
      await deleteEntry.mutateAsync({ entryId: entry.id, weekStart });
      showUndoToast({
        message: t("entryDeleted"),
        undoLabel: tCommon("undo"),
        errorMessage: tCommon("undoFailed"),
        onUndo: async () => {
          if (!family?.id) throw new Error("no family");
          await restoreFromBin(family.id, "meal_plan_entries", entry.id);
          queryClient.invalidateQueries({
            queryKey: mealPlanQueryKeys.week(family.id, weekStart),
          });
        },
      });
    } catch {
      toast.error(t("deleteFailed"));
    }
  };

  /** Copy the week before into this one's free slots, and offer to take it back. */
  const copyWeekBefore = async (weekStart: string) => {
    if (copyBefore.isPending) return;
    try {
      const { ids, before } = await copyBefore.mutateAsync({ weekStart });
      if (ids.length === 0) {
        toast.info(t(before === 0 ? "copyWeekEmpty" : "copyWeekFull"));
        return;
      }
      showUndoToast({
        message: t("copyWeekDone", { count: ids.length }),
        undoLabel: tCommon("undo"),
        errorMessage: tCommon("undoFailed"),
        onUndo: () => deleteEntries.mutateAsync({ ids, weekStart }),
      });
    } catch {
      toast.error(t("copyWeekFailed"));
    }
  };

  return { copyWeekBefore, isCopying: copyBefore.isPending, move, announceMove, postpone, pendingDelete, setPendingDelete, confirmDelete, weekOf };
}

export type MealActions = ReturnType<typeof useMealActions>;
