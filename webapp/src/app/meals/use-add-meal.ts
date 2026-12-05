import { useState, useMemo } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import type { useAddMealPlanEntry } from "@/hooks";
import type { MealType, Recipe } from "@/types/database";

/** Planning a meal: the slot picked, the recipe search, and the note. */
export function useAddMeal({
  recipes,
  weekStart,
  addEntry,
}: {
  recipes: Recipe[];
  weekStart: string;
  addEntry: ReturnType<typeof useAddMealPlanEntry>;
}) {
  const t = useTranslations("meals");
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<{
    date: string;
    mealType: MealType;
  } | null>(null);
  const [recipeSearch, setRecipeSearch] = useState("");
  const [noteInput, setNoteInput] = useState("");

  // Filter recipes for sidebar
  const filteredRecipes = useMemo(() => {
    if (!recipeSearch.trim()) return recipes.slice(0, 20);
    const search = recipeSearch.toLowerCase();
    return recipes
      .filter((r) => r.title.toLowerCase().includes(search))
      .slice(0, 20);
  }, [recipes, recipeSearch]);

  // Handle add meal click
  const handleAddClick = (date: string, mealType: MealType) => {
    setSelectedSlot({ date, mealType });
    setNoteInput("");
    setShowAddDialog(true);
  };

  // Handle add recipe to meal plan
  const handleAddRecipe = async (recipe: Recipe) => {
    if (!selectedSlot) return;

    try {
      await addEntry.mutateAsync({
        weekStart,
        entry: {
          date: selectedSlot.date,
          meal_type: selectedSlot.mealType,
          recipe_id: recipe.id,
          servings: recipe.servings || 4,
        },
      });
      setShowAddDialog(false);
      setSelectedSlot(null);
    } catch {
      toast.error(t("addFailed"));
    }
  };

  // Handle add note
  const handleAddNote = async () => {
    if (!selectedSlot || !noteInput.trim()) return;

    try {
      await addEntry.mutateAsync({
        weekStart,
        entry: {
          date: selectedSlot.date,
          meal_type: selectedSlot.mealType,
          note: noteInput.trim(),
        },
      });
      setShowAddDialog(false);
      setSelectedSlot(null);
      setNoteInput("");
    } catch {
      toast.error(t("noteSaveFailed"));
    }
  };

  return {
    showAddDialog,
    setShowAddDialog,
    selectedSlot,
    recipeSearch,
    setRecipeSearch,
    noteInput,
    setNoteInput,
    filteredRecipes,
    handleAddClick,
    handleAddRecipe,
    handleAddNote,
  };
}
