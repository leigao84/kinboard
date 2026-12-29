"use client";

import { useTranslations } from "next-intl";
import { ChefHat, CopyPlus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import type { Recipe } from "@/types/database";
import { RecipeSuggestions } from "./recipe-suggestions";

/** The plan while it loads, shaped like the view it will become. */
export function MealPlanLoading({ viewMode }: { viewMode: "grid" | "list" }) {
  return (
    viewMode === "grid" ? (
      <Card><CardContent className="p-4">
        <div className="grid grid-cols-[80px_repeat(7,1fr)] gap-2 min-w-[800px]">
          <div />
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <Skeleton key={i} className="h-8 rounded-lg" />
          ))}
        </div>
        {[1, 2, 3, 4].map((row) => (
          <div key={row} className="grid grid-cols-[80px_repeat(7,1fr)] gap-2 mt-2 min-w-[800px]">
            <Skeleton className="h-4 w-16 self-center" />
            {[1, 2, 3, 4, 5, 6, 7].map((col) => (
              <Skeleton key={col} className="h-[80px] rounded-lg" />
            ))}
          </div>
        ))}
      </CardContent></Card>
    ) : (
      <div className="flex flex-col gap-4">
        {[1, 2, 3, 4, 5, 6, 7].map((i) => (
          <Card key={i}><CardContent className="p-4">
            <Skeleton className="h-5 w-48 mb-3" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-14 rounded-lg" />
              <Skeleton className="h-14 rounded-lg" />
            </div>
            <Skeleton className="h-8 w-full mt-3 rounded-lg" />
          </CardContent></Card>
        ))}
      </div>
    )
  );
}

/**
 * An empty week in list view: a way to start, and a few recipes. The add
 * plans into this week (its first day, or today when it is this week), and
 * a suggestion plans that recipe.
 */
export function MealPlanEmpty({
  recipes,
  seed,
  onAdd,
  onCopyWeek,
  isCopying,
  onSuggestion,
}: {
  recipes: Recipe[];
  seed: string;
  onAdd: () => void;
  onCopyWeek: () => void;
  isCopying: boolean;
  onSuggestion: (recipe: Recipe) => void;
}) {
  const t = useTranslations("meals");
  return (
    <div className="space-y-4">
      <EmptyState
        icon={ChefHat}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        action={{ label: t("emptyAction"), onClick: onAdd, variant: "default" }}
      >
        <Button variant="outline" className="min-h-11" onClick={onCopyWeek} disabled={isCopying}>
          <CopyPlus className="size-4" aria-hidden="true" />
          {t("copyWeek")}
        </Button>
      </EmptyState>
      <RecipeSuggestions recipes={recipes} seed={seed} onSelect={onSuggestion} />
    </div>
  );
}
