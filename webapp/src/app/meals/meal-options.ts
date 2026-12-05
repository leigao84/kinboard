import { Coffee, UtensilsCrossed, Sunset, Cookie } from "lucide-react";
import type { MealType } from "@/types/database";

// Meal type icon mapping
export const MEAL_TYPE_ICONS: Record<MealType, typeof Coffee> = {
  breakfast: Coffee,
  lunch: UtensilsCrossed,
  dinner: Sunset,
  snack: Cookie,
};

// Meal suggestion hints for empty slots — pipe-separated strings come from
// the `mealHints` translation namespace; consumers split and seed-pick.
export function pickMealHint(hintsRaw: string, mealType: MealType, date: string): string {
  const hints = hintsRaw.split("|").map((h) => h.trim()).filter(Boolean);
  if (hints.length === 0) return "";
  // Use date + mealType as seed for consistent hint per slot
  const hash = (date + mealType).split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  return hints[hash % hints.length];
}
