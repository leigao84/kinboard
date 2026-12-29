"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Search, ChefHat, Clock, Star, Loader2, Check, CloudOff } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/empty-state";
import {
  useExternalRecipeSearch,
  useRecipes,
  useDebounce,
  useKeyboardShortcuts,
  useSwipeNavigation,
  type ExternalRecipeResult,
} from "@/hooks";
import { formatRecipeTime } from "@/lib/recipe-time";
import { formatNumber } from "@/i18n/format-number";
import { useKept } from "@/hooks/use-page-memory";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { findBySource } from "@/lib/recipe-library";
import { RecipeImportSheet } from "@/components/recipes/recipe-import-sheet";
import { cn } from "@/lib/utils";

const DIFFICULTY_COLORS: Record<string, string> = {
  einfach: "bg-success/15 text-success-strong",
  mittel: "bg-warning/15 text-warning-strong",
  schwer: "bg-destructive/15 text-destructive-strong",
};

/**
 * Search Chefkoch and import from it. A result opens the same import sheet as
 * every other way in (components/recipes/recipe-import-sheet.tsx). What is
 * already in the collection is marked from the collection itself — the mark
 * used to live in page state and was gone after a reload.
 */
export default function RecipeSearchPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("recipes");
  const [searchQuery, setSearchQuery] = useKept("query", "");
  const [selected, setSelected] = useState<ExternalRecipeResult | null>(null);
  const debouncedQuery = useDebounce(searchQuery, 500);
  const { data: results = [], isFetching, isError, refetch } = useExternalRecipeSearch(debouncedQuery);
  const { data: recipes = [] } = useRecipes();
  const locale = useIntlLocale();
  const formatTime = (m: number | null) => formatRecipeTime(t, m);
  const active = debouncedQuery.trim().length >= 2;

  let body: React.ReactNode;
  if (!active) {
    body = <EmptyState icon={ChefHat} title={t("search.emptyHeroTitle")} description={t("search.emptyHeroDescription")} />;
  } else if (isError) {
    // A failed search is not "nothing found": the query was fine.
    body = (
      <EmptyState
        icon={CloudOff}
        title={t("search.errorTitle")}
        description={t("search.errorDescription")}
        action={{ label: t("search.errorAction"), onClick: () => void refetch(), calm: true, loading: isFetching }}
      />
    );
  } else if (isFetching && results.length === 0) {
    body = (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <Skeleton key={i} className="h-64 w-full rounded-2xl" />
        ))}
      </div>
    );
  } else if (results.length === 0) {
    body = (
      <EmptyState
        icon={Search}
        title={t("search.emptyResultsTitle")}
        description={t("search.emptyResultsDescription", { query: debouncedQuery.trim() })}
        onReset={() => setSearchQuery("")}
      />
    );
  } else {
    body = (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {results.map((recipe) => {
          const saved = findBySource(recipes, recipe.sourceUrl);
          return (
            <button
              key={recipe.id}
              type="button"
              onClick={() => setSelected(recipe)}
              className="group rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card className={cn("h-full overflow-hidden transition-shadow group-hover:ring-2 group-hover:ring-primary/40", saved && "ring-2 ring-success/50")}>
                <div className="relative aspect-[3/2] bg-muted">
                  {recipe.imageUrl ? (
                    <img
                      src={recipe.imageUrl}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover"
                      onError={(e) => {
                        (e.target as HTMLImageElement).style.display = "none";
                      }}
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center">
                      <ChefHat className="size-12 text-muted-foreground/30" aria-hidden="true" />
                    </div>
                  )}
                  {saved && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-success px-2.5 py-1 text-xs font-medium text-white">
                      <Check className="size-3.5" aria-hidden="true" />
                      {t("search.inCollection")}
                    </span>
                  )}
                </div>
                <div className="p-4">
                  <h2 className="line-clamp-2 font-semibold">{recipe.title}</h2>
                  {recipe.subtitle && <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{recipe.subtitle}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                    {recipe.rating > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Star className="size-3.5 fill-warning text-warning" aria-hidden="true" />
                        {formatNumber(recipe.rating, locale, 1)}
                        {recipe.ratingCount > 0 && <span className="text-xs">{t("search.ratingsCount", { count: recipe.ratingCount })}</span>}
                      </span>
                    )}
                    {recipe.prepTime ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3.5" aria-hidden="true" />
                        {formatTime(recipe.prepTime)}
                      </span>
                    ) : null}
                    {recipe.difficulty && (
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", DIFFICULTY_COLORS[recipe.difficulty])}>
                        {t(`difficulty.${recipe.difficulty}`)}
                      </span>
                    )}
                  </div>
                </div>
              </Card>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-7xl mx-auto safe-area-inset">
          <PageHeader icon={Search} title={t("search.title")} subtitle={t("search.subtitle")} backHref="/recipes" className="mb-5" />

          <div className="relative mb-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              aria-label={t("search.title")}
              placeholder={t("search.placeholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-12 pl-11 text-lg"
              autoFocus
            />
            {isFetching && active && (
              <Loader2 className="absolute right-3 top-1/2 size-5 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden="true" />
            )}
          </div>

          {/* The page scrolls itself: the fixed-height box cut the results off under the nav. */}
          {body}
        </div>

        <RecipeImportSheet
          open={!!selected}
          onOpenChange={(open) => !open && setSelected(null)}
          url={selected?.sourceUrl}
          heading={selected?.title}
        />
      </main>
    </TooltipProvider>
  );
}
