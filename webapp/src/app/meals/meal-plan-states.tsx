"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChefHat, Plus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { MealType, Recipe } from "@/types/database";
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

/** An empty week in list view: a way to start, and a few recipes. */
export function MealPlanEmpty({
  today,
  recipes,
  weekStart,
  handleAddClick,
}: {
  today: string;
  recipes: Recipe[];
  weekStart: string;
  handleAddClick: (date: string, mealType: MealType) => void;
}) {
  const t = useTranslations("meals");
  return (
    <div className="space-y-4">
      <Card><CardContent className="p-8">
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <div className="p-3 rounded-xl bg-primary/10 mb-4">
            <ChefHat className="size-10 text-primary" strokeWidth={1.75} />
          </div>
          <h3 className="text-lg font-semibold mb-1">{t("emptyTitle")}</h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-6">
            {t("emptyDescription")}
          </p>
          {/* Wraps rather than overflowing: "Mahlzeit
              hinzufügen" and "Rezepte durchsuchen" are far
              wider than their English equivalents and pushed
              past both edges of the card on a phone. The
              buttons keep their own labels on one line and
              stack instead, and `max-w-full` stops a long
              translation from widening the row past the
              card. */}
          <div className="flex flex-wrap justify-center gap-3 w-full max-w-full">
            <Button
              variant="outline"
              className="max-w-full"
              onClick={() => handleAddClick(today, "dinner")}
            >
              <Plus className="size-4 mr-2 shrink-0" />
              <span className="truncate">{t("emptyAction")}</span>
            </Button>
            <Link href="/recipes" className="max-w-full">
              <Button variant="outline" className="w-full max-w-full">
                <ChefHat className="size-4 mr-2 shrink-0" />
                <span className="truncate">{t("browseRecipes")}</span>
              </Button>
            </Link>
          </div>
        </div>
      </CardContent></Card>

      {/* Quick recipe suggestions */}
      <RecipeSuggestions
        recipes={recipes}
        seed={weekStart}
        onSelect={() => handleAddClick(today, "dinner")}
      />
    </div>
  );
}
