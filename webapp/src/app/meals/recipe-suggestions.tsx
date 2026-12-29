"use client";

import { TYPE } from "@/components/type-scale";
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Clock, Users, ArrowRight, UtensilsCrossed } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatRecipeTime } from "@/lib/recipe-time";
import type { Recipe } from "@/types/database";
import { pressable } from "@/lib/pressable";

/**
 * Pick a few recipes to suggest, stably.
 *
 * This replaced `recipes.sort(() => Math.random() - 0.5).slice(0, 3)`
 * written inline in the JSX, which had three problems stacked on top of
 * each other:
 *
 *  - `sort` mutates in place, and `recipes` is the array held by the
 *    TanStack Query cache. Rendering the meal planner quietly reordered
 *    the recipe list every other consumer reads.
 *  - It re-ran on every render with new randomness, so the three cards
 *    changed under the reader's hands on any state change at all — a
 *    hover, a refetch, a drag. That's the flicker.
 *  - Images inside the cards then reload at different heights, which is
 *    what makes the page jump while you're scrolling it.
 *
 * A hash of the recipe id and a seed gives a shuffle that is random-
 * looking but fixed: the same week shows the same suggestions until the
 * recipes or the week actually change.
 */
function hashString(value: string): number {
  // djb2 — deterministic across renders, reloads and devices, unlike
  // anything seeded from Math.random or a timestamp.
  let hash = 5381;
  for (let i = 0; i < value.length; i++) {
    hash = ((hash << 5) + hash + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

const SUGGESTION_COUNT = 3;

export function RecipeSuggestions({
  recipes,
  seed,
  onSelect,
}: {
  recipes: Recipe[];
  /** Changing this reshuffles; the visible week is the natural choice. */
  seed: string;
  /** Plan this recipe: the sheet opens with it chosen. */
  onSelect: (recipe: Recipe) => void;
}) {
  const t = useTranslations("meals");
  const tRecipes = useTranslations("recipes");

  const suggestions = useMemo(
    () =>
      // Copy before sorting — see above.
      [...recipes]
        .sort((a, b) => hashString(seed + a.id) - hashString(seed + b.id))
        .slice(0, SUGGESTION_COUNT),
    [recipes, seed],
  );

  if (suggestions.length === 0) return null;

  return (
    <div>
      <h3 className={`mb-3 px-1 ${TYPE.section}`}>
        {t("recipeSuggestions")}
      </h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {suggestions.map((recipe) => (
          <Card
            key={recipe.id}
            className="group cursor-pointer hover:bg-accent/40 transition-all"
            {...pressable(() => onSelect(recipe))}
          >
            <CardContent className="p-4 flex items-center gap-3">
              {recipe.image_url ? (
                <div className="size-12 rounded-lg overflow-hidden shrink-0 bg-muted/30">
                  <img
                    src={recipe.image_url}
                    alt=""
                    className="size-full object-cover"
                  />
                </div>
              ) : (
                <div className="size-12 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <UtensilsCrossed className="size-5 text-primary" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className={`truncate ${TYPE.rowTitle}`}>{recipe.title}</p>
                <div className={`mt-0.5 flex items-center gap-2 ${TYPE.meta}`}>
                  {recipe.total_time_minutes ? (
                    <span className="flex items-center gap-0.5">
                      <Clock className="size-3" aria-hidden="true" />
                      {formatRecipeTime(tRecipes, recipe.total_time_minutes)}
                    </span>
                  ) : null}
                  {recipe.servings ? (
                    <span className="flex items-center gap-0.5" aria-label={tRecipes("servingsCount", { count: recipe.servings })}>
                      <Users className="size-3" aria-hidden="true" />
                      {recipe.servings}
                    </span>
                  ) : null}
                </div>
              </div>
              <ArrowRight className="size-4 text-muted-foreground can-hover:opacity-0 can-hover:group-hover:opacity-100 transition-opacity shrink-0" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
