import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useGenerateShoppingFromMealPlan } from "@/hooks";

/** The week's shopping list: which planned meals go on it. */
export function useWeekShopping(weekStart: string) {
  const t = useTranslations("meals");
  const [showShoppingDialog, setShowShoppingDialog] = useState(false);
  const [selectedShoppingEntries, setSelectedShoppingEntries] = useState<Set<string>>(new Set());
  const generateShopping = useGenerateShoppingFromMealPlan();

  // Handle bulk shopping list generation
  const handleGenerateShopping = async () => {
    try {
      await generateShopping.mutateAsync({
        weekStart,
        selectedEntryIds:
          selectedShoppingEntries.size > 0
            ? Array.from(selectedShoppingEntries)
            : undefined,
      });
      setShowShoppingDialog(false);
      setSelectedShoppingEntries(new Set());
      toast.success(t("shoppingCreated"));
    } catch {
      toast.error(t("shoppingCreateFailed"));
    }
  };

  // Toggle shopping entry selection
  const toggleShoppingEntry = (entryId: string) => {
    setSelectedShoppingEntries((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(entryId)) {
        newSet.delete(entryId);
      } else {
        newSet.add(entryId);
      }
      return newSet;
    });
  };

  return {
    showShoppingDialog,
    setShowShoppingDialog,
    selectedShoppingEntries,
    generateShopping,
    handleGenerateShopping,
    toggleShoppingEntry,
  };
}
