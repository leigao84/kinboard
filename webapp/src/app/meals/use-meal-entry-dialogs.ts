import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { restoreFromBin } from "@/lib/recycle-bin";
import {
  useUpdateMealPlanEntry,
  useDeleteMealPlanEntry,
  usePostponeMeal,
  useRecipe,
  useAddRecipeToShoppingList,
  mealPlanQueryKeys,
  type useRescheduleMealPlanEntry,
} from "@/hooks";
import { parseInstructions } from "@/lib/recipe-instructions";
import type { MealPlanEntryWithRecipe, MealType } from "@/types/database";

/**
 * What a planned meal's menu opens: its recipe, its note, moving it, its
 * ingredients for the shopping list, and deleting it with an undo.
 * rescheduleEntry is the page's, shared with dragging.
 */
export function useMealEntryDialogs({
  weekStart,
  rescheduleEntry,
}: {
  weekStart: string;
  rescheduleEntry: ReturnType<typeof useRescheduleMealPlanEntry>;
}) {
  const t = useTranslations("meals");
  const tCommon = useTranslations("common");
  const [showRescheduleDialog, setShowRescheduleDialog] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<MealPlanEntryWithRecipe | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleMealType, setRescheduleMealType] = useState<MealType>("dinner");
  const [showIngredientDialog, setShowIngredientDialog] = useState(false);
  const [ingredientEntry, setIngredientEntry] = useState<MealPlanEntryWithRecipe | null>(null);
  const [selectedIngredients, setSelectedIngredients] = useState<Set<string>>(new Set());
  const [showDetailDialog, setShowDetailDialog] = useState(false);
  const [detailEntry, setDetailEntry] = useState<MealPlanEntryWithRecipe | null>(null);
  const [showEditNoteDialog, setShowEditNoteDialog] = useState(false);
  const [editNoteEntry, setEditNoteEntry] = useState<MealPlanEntryWithRecipe | null>(null);
  const [editNoteInput, setEditNoteInput] = useState("");
  const [entryPendingDelete, setEntryPendingDelete] = useState<MealPlanEntryWithRecipe | null>(null);

  const deleteEntry = useDeleteMealPlanEntry();
  const updateEntry = useUpdateMealPlanEntry();
  const postponeMeal = usePostponeMeal();
  const addToShoppingList = useAddRecipeToShoppingList();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  // Fetch full recipe with ingredients when showing ingredient dialog
  const { data: ingredientRecipe } = useRecipe(ingredientEntry?.recipe_id || null);

  // Fetch full recipe for detail view
  const { data: detailRecipe, isLoading: isDetailLoading } = useRecipe(detailEntry?.recipe_id || null);
  // Parsed once here so the heading can be suppressed when there are no
  // readable steps — an empty array is truthy, so the raw column can't
  // decide that on its own.
  const detailInstructions = parseInstructions(detailRecipe?.instructions);

  // Handle entry actions
  const handleEntryAction = async (
    action: string,
    entry: MealPlanEntryWithRecipe
  ) => {
    switch (action) {
      case "view":
        if (entry.recipe_id) {
          setDetailEntry(entry);
          setShowDetailDialog(true);
        } else if (entry.note) {
          // For note-only entries, open edit dialog on click
          setEditNoteEntry(entry);
          setEditNoteInput(entry.note);
          setShowEditNoteDialog(true);
        }
        break;

      case "edit":
        setEditNoteEntry(entry);
        setEditNoteInput(entry.note || "");
        setShowEditNoteDialog(true);
        break;

      case "postpone":
        try {
          await postponeMeal.mutateAsync({
            entryId: entry.id,
            currentDate: entry.date,
            currentWeekStart: weekStart,
          });
        } catch {
          toast.error(t("moveFailed"));
        }
        break;

      case "reschedule":
        setSelectedEntry(entry);
        setRescheduleDate(entry.date);
        setRescheduleMealType(entry.meal_type);
        setShowRescheduleDialog(true);
        break;

      case "delete":
        setEntryPendingDelete(entry);
        break;

      case "shopping":
        // Show ingredient selection dialog
        if (entry.recipe_id) {
          setIngredientEntry(entry);
          setSelectedIngredients(new Set()); // Reset selection
          setShowIngredientDialog(true);
        }
        break;

    }
  };

  // Handle reschedule confirm
  const handleRescheduleConfirm = async () => {
    if (!selectedEntry || !rescheduleDate) return;

    try {
      await rescheduleEntry.mutateAsync({
        entryId: selectedEntry.id,
        newDate: rescheduleDate,
        newMealType: rescheduleMealType,
        currentWeekStart: weekStart,
      });
      setShowRescheduleDialog(false);
      setSelectedEntry(null);
    } catch {
      toast.error(t("rescheduleFailed"));
    }
  };

  // Toggle ingredient selection
  const toggleIngredient = (ingredientId: string) => {
    setSelectedIngredients((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(ingredientId)) {
        newSet.delete(ingredientId);
      } else {
        newSet.add(ingredientId);
      }
      return newSet;
    });
  };

  // Select/deselect all ingredients
  const toggleAllIngredients = () => {
    if (!ingredientRecipe?.ingredients) return;
    if (selectedIngredients.size === ingredientRecipe.ingredients.length) {
      setSelectedIngredients(new Set());
    } else {
      setSelectedIngredients(new Set(ingredientRecipe.ingredients.map((i) => i.id)));
    }
  };

  // Handle adding ingredients to shopping list
  const handleAddIngredientsToShopping = async () => {
    if (!ingredientEntry?.recipe_id) return;

    try {
      await addToShoppingList.mutateAsync({
        recipeId: ingredientEntry.recipe_id,
        servings: ingredientEntry.servings || ingredientRecipe?.servings || 4,
        ingredientIds: selectedIngredients.size > 0 ? Array.from(selectedIngredients) : undefined,
      });
      setShowIngredientDialog(false);
      setIngredientEntry(null);
      setSelectedIngredients(new Set());
    } catch {
      toast.error(t("ingredientsAddFailed"));
    }
  };

  const handleDeleteConfirm = async () => {
    const entry = entryPendingDelete;
    setEntryPendingDelete(null);
    if (!entry) return;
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

  return {
    showRescheduleDialog, setShowRescheduleDialog,
    selectedEntry,
    rescheduleDate, setRescheduleDate,
    rescheduleMealType, setRescheduleMealType,
    handleRescheduleConfirm,
    showIngredientDialog, setShowIngredientDialog,
    ingredientEntry, setIngredientEntry,
    selectedIngredients,
    ingredientRecipe,
    toggleIngredient,
    toggleAllIngredients,
    addToShoppingList,
    handleAddIngredientsToShopping,
    showDetailDialog, setShowDetailDialog,
    detailEntry,
    detailRecipe,
    isDetailLoading,
    detailInstructions,
    showEditNoteDialog, setShowEditNoteDialog,
    editNoteEntry,
    editNoteInput, setEditNoteInput,
    updateEntry,
    entryPendingDelete, setEntryPendingDelete,
    handleDeleteConfirm,
    handleEntryAction,
  };
}

export type MealEntryDialogs = ReturnType<typeof useMealEntryDialogs>;
