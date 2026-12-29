"use client";

import { TYPE } from "@/components/type-scale";
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  ChefHat,
  Plus,
  Search,
  Heart,
  Clock,
  Users,
  Grid3X3,
  List,
  Import,
  Trash2,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { restoreFromBin } from "@/lib/recycle-bin";
import { ErrorState } from "@/components/error-state";
import { LoadingStatus } from "@/components/loading-status";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import {
  useRecipes,
  useToggleRecipeFavorite,
  useDeleteRecipe,
  useRecipeTags,
  useKeyboardShortcuts,
  useSwipeNavigation,
  recipeQueryKeys,
} from "@/hooks";
import { useKept } from "@/hooks/use-page-memory";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { formatRecipeTime } from "@/lib/recipe-time";
import { filterRecipes, usedTags, MIN_QUERY, type RecipeSort } from "@/lib/recipe-library";
import type { RecipeWithIngredients } from "@/types/database";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { RecipeImportSheet } from "@/components/recipes/recipe-import-sheet";
import { cn } from "@/lib/utils";

const RECIPE_GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

const DIFFICULTY_COLORS: Record<string, string> = {
  einfach: "bg-success/15 text-success-strong",
  mittel: "bg-warning/15 text-warning-strong",
  schwer: "bg-destructive/15 text-destructive-strong",
};

export default function RecipesPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const locale = useIntlLocale();

  const [query, setQuery] = useKept("query", "");
  const [viewMode, setViewMode] = useKept<"grid" | "list">("view", "grid");
  const [favoritesOnly, setFavoritesOnly] = useKept("favourites", false);
  const [tagId, setTagId] = useKept<string | null>("tag", null);
  const [sort, setSort] = useKept<RecipeSort>("sort", "recent");
  const [showImport, setShowImport] = useState(false);
  const [deleteRecipeId, setDeleteRecipeId] = useState<string | null>(null);

  // One query for the collection; search, favourites and tags filter it here.
  const { data: recipes = [], isLoading, error, refetch } = useRecipes();
  const toggleFavorite = useToggleRecipeFavorite();
  const deleteRecipe = useDeleteRecipe();
  const { data: allTags = [] } = useRecipeTags();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  const tags = usedTags(allTags, recipes);
  const activeTag = tags.find((tag) => tag.id === tagId) ?? null;
  const shown = filterRecipes(recipes, { query, favoritesOnly, tagId: activeTag?.id ?? null, sort }, locale);
  const searching = query.trim().length >= MIN_QUERY;
  const filtered = searching || favoritesOnly || !!activeTag;
  const formatTime = (m: number | null) => formatRecipeTime(t, m);

  const resetFilters = () => {
    setQuery("");
    setFavoritesOnly(false);
    setTagId(null);
  };

  const handleDelete = async () => {
    if (!deleteRecipeId) return;
    const id = deleteRecipeId;
    try {
      await deleteRecipe.mutateAsync(id);
      setDeleteRecipeId(null);
      showUndoToast({
        message: t("recipeDeleted"),
        undoLabel: tCommon("undo"),
        errorMessage: tCommon("undoFailed"),
        onUndo: async () => {
          // Ingredients and tags were never deleted: the trigger cancelled
          // the cascade along with the delete, so they come back with it.
          if (!family?.id) throw new Error("no family");
          await restoreFromBin(family.id, "recipes", id);
          queryClient.invalidateQueries({ queryKey: recipeQueryKeys.all(family.id) });
        },
      });
    } catch {
      toast.error(t("deleteFailed"));
    }
  };

  const emptyLibrary = !isLoading && !error && recipes.length === 0;
  const libraryActions = (
    <div className="flex w-full flex-wrap items-center justify-center gap-2 sm:w-auto [&_a]:h-auto [&_a]:whitespace-normal [&_button]:h-auto [&_button]:whitespace-normal">
      <Button variant="outline" size="sm" className="min-h-11 flex-auto sm:flex-none" onClick={() => setShowImport(true)}>
        <Import className="size-4" />
        {t("importButton")}
      </Button>
      <Button asChild variant="outline" size="sm" className="min-h-11 flex-auto sm:flex-none">
        <Link href="/recipes/search" aria-label={t("searchButtonAria")}>
          <Search className="size-4" />
          {t("searchButton")}
        </Link>
      </Button>
      <Button asChild size="sm" className="min-h-11 flex-auto sm:flex-none">
        <Link href="/recipes/new">
          <Plus className="size-4" />
          {t("newButton")}
        </Link>
      </Button>
    </div>
  );

  const header = (subtitle: React.ReactNode) => (
    <PageHeader
      icon={ChefHat}
      title={t("title")}
      subtitle={subtitle}
      backHref="/"
      className="mb-5"
      actions={!emptyLibrary && libraryActions}
    />
  );

  if (isLoading) {
    return (
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-7xl mx-auto safe-area-inset">
          {header(<Skeleton className="h-4 w-32" />)}
          <LoadingStatus />
          <div aria-hidden="true" className="space-y-5">
            <Skeleton className="h-11 w-full rounded-xl" />
            <div className={RECIPE_GRID}>
              {Array.from({ length: 8 }, (_, i) => (
                <Card key={i} className="overflow-hidden">
                  <Skeleton className="aspect-video w-full rounded-none" />
                  <div className="space-y-2 p-4">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                </Card>
              ))}
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />
        <div className="relative z-10 p-4 md:p-8 max-w-7xl mx-auto safe-area-inset">
          {header(null)}
          <Card className="p-8">
            <ErrorState icon={ChefHat} message={t("errorMessage")} onRetry={() => refetch()} />
          </Card>
        </div>
      </main>
    );
  }

  const empty = (() => {
    if (recipes.length === 0) {
      return (
        <EmptyState
          icon={ChefHat}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        >
          {libraryActions}
        </EmptyState>
      );
    }
    const title = searching
      ? t("emptySearchTitle")
      : activeTag
        ? t("emptyTagTitle", { tag: activeTag.name })
        : t("emptyFavoritesTitle");
    const description = searching
      ? activeTag
        ? t("emptySearchInTag", { query: query.trim(), tag: activeTag.name })
        : t("emptySearchDescription", { query: query.trim() })
      : favoritesOnly && !activeTag
        ? t("emptyFavoritesDescription")
        : t("emptyTagDescription");
    return (
      <EmptyState
        icon={searching ? Search : favoritesOnly ? Heart : ChefHat}
        title={title}
        description={description}
        onReset={resetFilters}
      />
    );
  })();

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page relative overflow-hidden">
        <div className="page-gradient" />

        <div className="relative z-10 p-4 md:p-8 max-w-7xl mx-auto safe-area-inset">
          {header(emptyLibrary ? null : t("subtitleCount", { count: recipes.length }))}

          {recipes.length > 0 && (
            <div className="mb-5 flex flex-col gap-3">
              {/* The search has its own line: beside the chips it was squeezed to "Re…" on the wall. */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 basis-full sm:flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="search"
                    aria-label={t("searchPlaceholder")}
                    placeholder={t("searchPlaceholder")}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-12 rounded-2xl bg-card pl-10 pr-12 text-base"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label={t("emptySearchAction")}
                      className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                <Select value={sort} onValueChange={(v) => setSort(v as RecipeSort)}>
                  <SelectTrigger className="h-12 w-auto min-w-[7.5rem] flex-1 rounded-2xl sm:flex-none" aria-label={t("sortLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="recent">{t("sortRecent")}</SelectItem>
                    <SelectItem value="name">{t("sortName")}</SelectItem>
                    <SelectItem value="time">{t("sortTime")}</SelectItem>
                  </SelectContent>
                </Select>
                <div className="household-switch flex shrink-0 gap-1 p-1">
                  <Button
                    variant={viewMode === "grid" ? "outline" : "ghost"}
                    size="icon"
                    className="size-11 border-0"
                    onClick={() => setViewMode("grid")}
                    aria-label={t("gridViewAria")}
                    aria-pressed={viewMode === "grid"}
                  >
                    <Grid3X3 className="size-4" />
                  </Button>
                  <Button
                    variant={viewMode === "list" ? "outline" : "ghost"}
                    size="icon"
                    className="size-11 border-0"
                    onClick={() => setViewMode("list")}
                    aria-label={t("listViewAria")}
                    aria-pressed={viewMode === "list"}
                  >
                    <List className="size-4" />
                  </Button>
                </div>
              </div>

              {/* One row of chips that scrolls sideways instead of wrapping into a wall. */}
              <div
                className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:-mx-0 md:flex-wrap md:overflow-visible md:px-0"
                role="group"
                aria-label={t("filtersAria")}
              >
                <RecipeFilterChip label={t("filterAll")} active={!favoritesOnly && !activeTag} onClick={() => { setFavoritesOnly(false); setTagId(null); }} />
                <RecipeFilterChip
                  label={t("filterFavorites")}
                  icon={<Heart className={cn("size-3.5", favoritesOnly && "fill-current")} aria-hidden="true" />}
                  active={favoritesOnly}
                  onClick={() => setFavoritesOnly(!favoritesOnly)}
                />
                {tags.map((tag) => (
                  <RecipeFilterChip
                    key={tag.id}
                    label={tag.name}
                    active={activeTag?.id === tag.id}
                    onClick={() => setTagId(activeTag?.id === tag.id ? null : tag.id)}
                  />
                ))}
              </div>

              {filtered && shown.length > 0 && (
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {t("resultsCount", { count: shown.length })}
                </p>
              )}
            </div>
          )}

          {shown.length === 0 ? (
            empty
          ) : viewMode === "grid" ? (
            <div className={RECIPE_GRID}>
              {shown.map((recipe) => (
                <RecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  formatTime={formatTime}
                  onToggleFavorite={() => toggleFavorite.mutate({ id: recipe.id, is_favorite: !recipe.is_favorite })}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {shown.map((recipe) => (
                <RecipeListItem
                  key={recipe.id}
                  recipe={recipe}
                  formatTime={formatTime}
                  onToggleFavorite={() => toggleFavorite.mutate({ id: recipe.id, is_favorite: !recipe.is_favorite })}
                  onDelete={() => setDeleteRecipeId(recipe.id)}
                />
              ))}
            </div>
          )}
        </div>

        <ConfirmDestructive
          open={!!deleteRecipeId}
          onOpenChange={() => setDeleteRecipeId(null)}
          title={t("deleteTitle")}
          description={t("deleteDescription")}
          pending={deleteRecipe.isPending}
          onConfirm={() => void handleDelete()}
        />

        <RecipeImportSheet open={showImport} onOpenChange={setShowImport} />
      </main>
    </TooltipProvider>
  );
}

function FavoriteButton({ recipe, onToggle, className }: { recipe: RecipeWithIngredients; onToggle: () => void; className?: string }) {
  const t = useTranslations("recipes");
  return (
    <button
      type="button"
      aria-label={t("favoriteAria", { title: recipe.title })}
      aria-pressed={!!recipe.is_favorite}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      className={cn("flex size-11 items-center justify-center rounded-full transition-colors", className)}
    >
      <Heart className={cn("size-5", recipe.is_favorite && "fill-destructive text-destructive")} strokeWidth={1.75} />
    </button>
  );
}

function RecipeCard({
  recipe,
  formatTime,
  onToggleFavorite,
}: {
  recipe: RecipeWithIngredients;
  formatTime: (minutes: number | null) => string | null;
  onToggleFavorite: () => void;
}) {
  const t = useTranslations("recipes");
  return (
    <Link href={`/recipes/${recipe.id}`} data-entry={recipe.id} className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="h-full overflow-hidden transition-shadow group-hover:ring-2 group-hover:ring-primary/40">
        <div className="relative">
          {recipe.image_url ? (
            <img src={recipe.image_url} alt="" loading="lazy" decoding="async" className="aspect-[16/9] w-full bg-muted object-cover" />
          ) : (
            <div className="flex items-center px-4 pt-3">
              <ChefHat className="size-10 rounded-xl bg-primary/10 p-2 text-primary" aria-hidden="true" />
            </div>
          )}
          <FavoriteButton recipe={recipe} onToggle={onToggleFavorite} className="absolute right-2 top-2 border border-border bg-card text-foreground" />
        </div>
        <div className="flex flex-col gap-1.5 p-4">
          <h2 className={cn("line-clamp-2", TYPE.rowTitle)}>{recipe.title}</h2>
          <RecipeMeta recipe={recipe} formatTime={formatTime} />
          {recipe.description && (
            <p className={cn("line-clamp-2", TYPE.meta)}>{recipe.description}</p>
          )}
          {recipe.source_domain && <p className={TYPE.meta}>{t("cardSource", { domain: recipe.source_domain })}</p>}
        </div>
      </Card>
    </Link>
  );
}

function RecipeMeta({ recipe, formatTime }: { recipe: RecipeWithIngredients; formatTime: (m: number | null) => string | null }) {
  const t = useTranslations("recipes");
  const time = formatTime(recipe.total_time_minutes);
  if (!time && !recipe.servings && !recipe.difficulty) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", TYPE.meta)}>
      {time && (
        <span className="inline-flex items-center gap-1">
          <Clock className="size-3.5" aria-hidden="true" />
          {time}
        </span>
      )}
      {recipe.servings && (
        <span className="inline-flex items-center gap-1">
          <Users className="size-3.5" aria-hidden="true" />
          {t("servingsCount", { count: recipe.servings })}
        </span>
      )}
      {recipe.difficulty && (
        <span className={cn("rounded-full px-2 py-0.5", TYPE.chip, DIFFICULTY_COLORS[recipe.difficulty])}>
          {t(`difficulty.${recipe.difficulty}`)}
        </span>
      )}
    </div>
  );
}

function RecipeListItem({
  recipe,
  formatTime,
  onToggleFavorite,
  onDelete,
}: {
  recipe: RecipeWithIngredients;
  formatTime: (minutes: number | null) => string | null;
  onToggleFavorite: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("recipes");
  return (
    <Link href={`/recipes/${recipe.id}`} data-entry={recipe.id} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="flex gap-2 p-3 transition-shadow sm:gap-4 group-hover:ring-2 group-hover:ring-primary/40">
        <div className="size-12 shrink-0 overflow-hidden rounded-xl bg-muted sm:size-20">
          {recipe.image_url ? (
            <img src={recipe.image_url} alt="" loading="lazy" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center">
              <ChefHat className="size-8 text-primary/70" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className={cn("line-clamp-2 break-words", TYPE.rowTitle)}>{recipe.title}</h2>
          <RecipeMeta recipe={recipe} formatTime={formatTime} />
          <p className={cn("mt-1", TYPE.meta)}>{t("ingredientsCount", { count: recipe.ingredients?.length || 0 })}</p>
        </div>
        <div className="flex shrink-0 flex-col items-start min-[420px]:flex-row">
          <FavoriteButton recipe={recipe} onToggle={onToggleFavorite} className="hover:bg-muted" />
          <button
            type="button"
            aria-label={t("deleteAria", { title: recipe.title })}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDelete();
            }}
            className="flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      </Card>
    </Link>
  );
}

// Library filter chip (All / Favourites / tag). The active one is filled, so it reads as chosen.
function RecipeFilterChip({
  label,
  active,
  onClick,
  icon,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-sm font-semibold transition-colors [transition-duration:120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:bg-muted",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
