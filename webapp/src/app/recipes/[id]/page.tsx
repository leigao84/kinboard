"use client";

import { TYPE } from "@/components/type-scale";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  ChefHat,
  ArrowLeft,
  ChevronLeft,
  Heart,
  Clock,
  ExternalLink,
  ShoppingCart,
  Pencil,
  Trash2,
  Check,
  Minus,
  Plus,
  Loader2,
  Flame,
  CalendarPlus,
  CookingPot,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { showUndoToast } from "@/lib/undo-toast";
import { restoreFromBin } from "@/lib/recycle-bin";
import {
  useRecipe,
  useToggleRecipeFavorite,
  useDeleteRecipe,
  useAddMealPlanEntry,
  getWeekStart,
  useWeekStart,
  useKeyboardShortcuts,
  useSwipeNavigation,
  recipeQueryKeys,
} from "@/hooks";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { formatRecipeTime } from "@/lib/recipe-time";
import { parseInstructions } from "@/lib/recipe-instructions";
import { stepTimes } from "@/lib/recipe-step-times";
import { ingredientAmount, scaleFactor } from "@/lib/recipe-amount";
import { groupIngredients } from "@/lib/recipe-ingredient-line";
import {
  cookingExpired,
  emptyCooking,
  hasProgress,
  readCooking,
  toggleIn,
  writeCooking,
  type CookingState,
} from "@/lib/recipe-cooking";
import { holdWhileCooking } from "@/lib/cooking-hold";
import type { MealType, RecipeIngredient, RecipeInstruction } from "@/types/database";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { useUnitWord } from "@/hooks/use-unit-word";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { usePageBack } from "@/hooks/use-page-memory";
import { goBackTo } from "@/lib/page-memory";
import { pageNameKey } from "@/lib/constants";
import { RecipePrintButton } from "@/components/recipes/recipe-print-button";
import { RecipeShoppingSheet } from "@/components/recipes/recipe-shopping-sheet";
import { StepTimers } from "@/components/recipes/step-timers";
import { RecipeIngredientList } from "@/components/recipes/recipe-ingredient-list";
import { cn } from "@/lib/utils";
import { usePageTitle } from "@/hooks/use-page-title";

const DIFFICULTY_COLORS: Record<string, string> = {
  einfach: "bg-success/10 text-success-strong",
  mittel: "bg-warning/10 text-warning-strong",
  schwer: "bg-destructive/10 text-destructive-strong",
};

/*
  Cooking progress lives in localStorage (lib/recipe-cooking.ts). Read
  through useSyncExternalStore so the server render (no storage) and the
  first client render agree, and every write re-renders.
*/
const cookingListeners = new Set<() => void>();
function subscribeCooking(listener: () => void) {
  cookingListeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    cookingListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
const cookingSnapshots = new Map<string, { raw: string | null; state: CookingState | null }>();
function cookingSnapshot(recipeId: string): CookingState | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(`tiedenwerk.cooking.${recipeId}`);
  } catch {
    raw = null;
  }
  const cached = cookingSnapshots.get(recipeId);
  // A wall screen keeps this cache for days, so its age is asked every time.
  if (cached && cached.raw === raw) return cached.state && !cookingExpired(cached.state) ? cached.state : null;
  const state = readCooking(window.localStorage, recipeId);
  cookingSnapshots.set(recipeId, { raw, state });
  return state;
}
function saveCooking(recipeId: string, state: CookingState | null) {
  writeCooking(typeof window === "undefined" ? null : window.localStorage, recipeId, state);
  cookingListeners.forEach((l) => l());
}

export default function RecipeDetailPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();

  const t = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const tMeals = useTranslations("meals");
  const params = useParams();
  const router = useRouter();
  const back = usePageBack("/recipes");
  const tNav = useTranslations("nav");
  const tComponents = useTranslations("components");
  const cameFrom = back.from ? pageNameKey(back.from) : undefined;
  const recipeId = params.id as string;
  const locale = useIntlLocale();
  const unitWord = useUnitWord();

  const [pickedServings, setPickedServings] = useState<number | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showShoppingDialog, setShowShoppingDialog] = useState(false);
  const [showMealPlanDialog, setShowMealPlanDialog] = useState(false);
  const [mealPlanDate, setMealPlanDate] = useState<string>(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  });
  const [mealPlanType, setMealPlanType] = useState<MealType>("dinner");

  const cooking = useSyncExternalStore(
    subscribeCooking,
    () => cookingSnapshot(recipeId),
    () => null,
  );
  const { data: recipe, isLoading } = useRecipe(recipeId);
  // Not for a recipe that is gone: "not found" is nothing to stay awake for.
  const cookingOpen = !!cooking?.open && !!recipe;
  useWakeLock(cookingOpen);
  // …and keep the app's own screensaver and the walk back to Home off it.
  useEffect(() => (cookingOpen ? holdWhileCooking(window) : undefined), [cookingOpen]);

  usePageTitle(recipe?.title ?? t("title"));
  const toggleFavorite = useToggleRecipeFavorite();
  const deleteRecipe = useDeleteRecipe();
  const addMealPlanEntry = useAddMealPlanEntry();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  const { weekStartsOn } = useWeekStart();

  // No servings on the recipe: nothing to scale, and no invented "4".
  const servings = recipe?.servings ? (cooking?.servings ?? pickedServings ?? recipe.servings) : null;
  const factor = scaleFactor(recipe?.servings, servings);
  const instructions: RecipeInstruction[] = parseInstructions(recipe?.instructions);
  const formatTime = (m: number | null) => formatRecipeTime(t, m);
  const amountOf = (ing: RecipeIngredient) => ingredientAmount(ing, factor, locale, unitWord);

  const setServings = (value: number) => {
    const next = Math.max(1, Math.min(99, value));
    setPickedServings(next);
    if (cooking) saveCooking(recipeId, { ...cooking, servings: next });
  };

  const startCooking = () =>
    saveCooking(recipeId, cooking ? { ...cooking, open: true } : { ...emptyCooking(), servings: pickedServings });
  const leaveCooking = () => cooking && saveCooking(recipeId, { ...cooking, open: false });
  const finishCooking = () => {
    saveCooking(recipeId, null);
    toast.success(t("cook.finished"));
  };

  const handleDelete = async () => {
    if (!recipe) return;
    try {
      await deleteRecipe.mutateAsync(recipeId);
      saveCooking(recipeId, null);
      goBackTo(back.href ?? "/recipes");
      router.push(back.href ?? "/recipes");
      showUndoToast({
        message: t("recipeDeleted"),
        undoLabel: tCommon("undo"),
        errorMessage: tCommon("undoFailed"),
        onUndo: async () => {
          // Ingredients and tags were never deleted: the trigger cancelled
          // the cascade along with the delete, so they come back with it.
          if (!family?.id) throw new Error("no family");
          await restoreFromBin(family.id, "recipes", recipeId);
          queryClient.invalidateQueries({ queryKey: recipeQueryKeys.all(family.id) });
        },
      });
    } catch {
      toast.error(t("deleteFailed"));
    }
  };

  const handleAddToMealPlan = async () => {
    try {
      await addMealPlanEntry.mutateAsync({
        weekStart: getWeekStart(new Date(`${mealPlanDate}T12:00:00`), weekStartsOn),
        entry: {
          date: mealPlanDate,
          meal_type: mealPlanType,
          recipe_id: recipe!.id,
          servings: servings ?? undefined,
        },
      });
      setShowMealPlanDialog(false);
      toast.success(t("detail.mealPlanAdded"));
    } catch {
      toast.error(t("detail.mealPlanAddFailed"));
    }
  };

  // Deleted from this page: it is on its way to the list, not "not found".
  const leaving = !recipe && (deleteRecipe.isPending || deleteRecipe.isSuccess);

  if (isLoading || leaving) {
    return (
      <TooltipProvider>
        <main id="main-content" className="min-h-page relative overflow-hidden">
          <div className="page-gradient" />
          <div className="relative z-10 p-4 md:p-8 max-w-6xl mx-auto safe-area-inset">
            <Skeleton className="h-10 w-48 mb-6" />
            <div className="grid gap-6 lg:grid-cols-[2fr_3fr]">
              <Skeleton className="aspect-[4/3] w-full rounded-2xl" />
              <div className="flex flex-col gap-3">
                <Skeleton className="h-10 w-3/4" />
                <Skeleton className="h-5 w-1/2" />
                <Skeleton className="h-12 w-full" />
              </div>
            </div>
          </div>
        </main>
      </TooltipProvider>
    );
  }

  // Never loaded, or deleted meanwhile. A reload that failed (the Wi-Fi
  // blinked) keeps the one on screen for whoever is cooking from it.
  if (!recipe) {
    return (
      <TooltipProvider>
        <main id="main-content" className="min-h-page relative overflow-hidden">
          <div className="page-gradient" />
          <div className="relative z-10 p-4 md:p-8 max-w-6xl mx-auto safe-area-inset">
            <Card className="p-8 text-center">
              <ChefHat className="size-12 mx-auto mb-3 text-destructive opacity-50" />
              <p className="text-destructive font-medium">{t("detail.notFoundTitle")}</p>
              <p className="text-sm text-muted-foreground mt-1 mb-4">{t("detail.notFoundDescription")}</p>
              <Button asChild variant="outline">
                <Link href="/recipes" data-way-back="">
                  <ArrowLeft className="size-4" />
                  {t("detail.backToRecipes")}
                </Link>
              </Button>
            </Card>
          </div>
        </main>
      </TooltipProvider>
    );
  }

  const groups = groupIngredients(recipe.ingredients ?? []);
  const stepsDone = cooking?.steps.filter((s) => instructions.some((i) => i.step === s)).length ?? 0;
  const nextStep = instructions.find((i) => !cooking?.steps.includes(i.step))?.step;

  const servingsStepper = servings !== null && (
    <div className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-1" data-print-hide>
      <Button
        variant="ghost"
        size="icon"
        className="size-11 rounded-full"
        aria-label={t("detail.servingsDecreaseAria")}
        disabled={servings <= 1}
        onClick={() => setServings(servings - 1)}
      >
        <Minus className="size-4" />
      </Button>
      <span className="min-w-[6.5rem] text-center text-sm font-medium tabular-nums" aria-live="polite">
        {t("servingsCount", { count: servings })}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="size-11 rounded-full"
        aria-label={t("detail.servingsIncreaseAria")}
        onClick={() => setServings(servings + 1)}
      >
        <Plus className="size-4" />
      </Button>
    </div>
  );

  // ── Cooking mode ─────────────────────────────────────────────────────────
  if (cookingOpen && cooking) {
    return (
      <main id="main-content" className="min-h-page relative" data-cooking="">
        <div className="sticky top-[var(--safe-top,0px)] z-30 border-b border-border bg-background">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2 md:px-8">
            <Button variant="ghost" size="icon" className="size-11 shrink-0" onClick={leaveCooking} aria-label={t("cook.exit")}>
              <X className="size-5" />
            </Button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-lg font-semibold md:text-xl">{recipe.title}</h1>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {t("cook.progress", { done: stepsDone, total: instructions.length })}
              </p>
            </div>
            {servingsStepper}
            <Button onClick={finishCooking} className="shrink-0">
              <Check className="size-4" />
              {t("cook.finish")}
            </Button>
          </div>
        </div>

        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:px-8">
          <section aria-labelledby="cook-ingredients" className="md:sticky md:top-24 md:self-start">
            <h2 id="cook-ingredients" className="mb-1 font-display text-xl font-semibold md:text-2xl">
              {t("detail.ingredientsHeading")}
            </h2>
            <p className="mb-3 text-sm text-muted-foreground">{t("cook.ingredientsHint")}</p>
            <div className="flex flex-col gap-4">
              {groups.map((group, gi) => (
                <div key={gi}>
                  {group.group && <h3 className={cn("mb-2", TYPE.label)}>{group.group}</h3>}
                  <ul className="flex flex-col gap-1.5">
                    {group.items.map((ing) => {
                      const have = cooking.ingredients.includes(ing.id);
                      return (
                        <li key={ing.id}>
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={have}
                            onClick={() => saveCooking(recipeId, { ...cooking, ingredients: toggleIn(cooking.ingredients, ing.id) })}
                            className={cn(
                              "flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-2 text-left text-lg transition-opacity md:text-xl",
                              have && "opacity-50",
                            )}
                          >
                            <span
                              className={cn(
                                "flex size-6 shrink-0 items-center justify-center rounded-md border-2",
                                have ? "border-success bg-success text-white" : "border-muted-foreground/40",
                              )}
                              aria-hidden="true"
                            >
                              {have && <Check className="size-4" />}
                            </span>
                            <span className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", have && "line-through")}>
                              {ing.name}
                              {ing.notes && <span className="text-muted-foreground">, {ing.notes}</span>}
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">{amountOf(ing)}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          <section aria-labelledby="cook-steps">
            <h2 id="cook-steps" className="mb-3 font-display text-xl font-semibold md:text-2xl">
              {t("detail.instructionsHeading")}
            </h2>
            <ol className="flex flex-col gap-3">
              {instructions.map((step) => {
                const done = cooking.steps.includes(step.step);
                const next = step.step === nextStep;
                const times = stepTimes(step.text);
                return (
                  <li
                    key={step.step}
                    className={cn(
                      "rounded-2xl border bg-card",
                      !done && next ? "border-primary ring-2 ring-primary/40" : "border-border",
                    )}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      onClick={() => saveCooking(recipeId, { ...cooking, steps: toggleIn(cooking.steps, step.step) })}
                      className={cn(
                        "flex w-full gap-4 rounded-2xl p-4 text-left transition-opacity md:p-5",
                        done && "opacity-50",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-10 shrink-0 items-center justify-center rounded-full text-lg font-semibold",
                          done ? "bg-success text-white" : "bg-primary/10 text-primary",
                        )}
                        aria-hidden="true"
                      >
                        {done ? <Check className="size-5" /> : step.step}
                      </span>
                      <span className="flex-1">
                        <span className={cn("block text-xl leading-relaxed md:text-2xl", done && "line-through")}>{step.text}</span>
                        {step.image_url && (
                          <img
                            src={step.image_url}
                            alt={t("detail.stepImageAlt", { step: step.step })}
                            className="mt-3 max-h-64 rounded-xl object-cover"
                          />
                        )}
                      </span>
                    </button>
                    {/* Beside the step's own button, not in it; lined up with its text. */}
                    {times.length > 0 && (
                      <div className="pb-4 pl-[4.5rem] pr-4 md:pb-5 md:pl-[4.75rem]">
                        <StepTimers step={step.step} times={times} recipeTitle={recipe.title} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            <Button size="lg" className="mt-6 w-full" onClick={finishCooking}>
              <Check className="size-5" />
              {t("cook.finish")}
            </Button>
          </section>
        </div>
      </main>
    );
  }

  // ── Reading the recipe ───────────────────────────────────────────────────
  const meta = [
    recipe.total_time_minutes ? { icon: Clock, text: formatTime(recipe.total_time_minutes) } : null,
    recipe.prep_time_minutes ? { icon: Clock, text: `${t("detail.metaPrep")} ${formatTime(recipe.prep_time_minutes)}` } : null,
    recipe.cook_time_minutes ? { icon: Flame, text: `${t("detail.metaCook")} ${formatTime(recipe.cook_time_minutes)}` } : null,
  ].filter((m): m is { icon: typeof Clock; text: string } => !!m && !!m.text);
  const resume = hasProgress(cooking);

  return (
    <TooltipProvider>
      <main id="main-content" className="recipe-print min-h-page relative overflow-hidden">
        <div className="page-gradient" />

        <div className="relative z-10 p-4 md:p-8 max-w-6xl mx-auto safe-area-inset">
          {/* One way back, and the actions in one row however long the title is. */}
          <div className="mb-4 flex items-center gap-2" data-print-hide>
            <Button asChild variant="ghost" size="sm" className="-ml-2">
              <Link href={back.href ?? "/recipes"} onClick={back.onClick} data-way-back="">
                <ChevronLeft className="size-5" aria-hidden="true" />
                {cameFrom ? tNav(cameFrom) : back.from ? tComponents("back") : t("title")}
              </Link>
            </Button>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="size-11"
                aria-pressed={!!recipe.is_favorite}
                aria-label={recipe.is_favorite ? t("detail.favoriteRemove") : t("detail.favoriteAdd")}
                onClick={() => toggleFavorite.mutate({ id: recipe.id, is_favorite: !recipe.is_favorite })}
              >
                <Heart className={cn("size-5", recipe.is_favorite && "fill-destructive text-destructive")} />
              </Button>
              <RecipePrintButton />
              <Button asChild variant="ghost" size="icon" className="size-11">
                <Link href={`/recipes/${recipe.id}/edit`} aria-label={t("detail.editAria")}>
                  <Pencil className="size-5" />
                </Link>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-11 text-destructive"
                aria-label={t("detail.deleteAria")}
                onClick={() => setShowDeleteDialog(true)}
              >
                <Trash2 className="size-5" />
              </Button>
            </div>
          </div>

          <div className="mb-8 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
            <div className="relative h-56 overflow-hidden rounded-2xl bg-muted sm:h-72 lg:h-auto lg:aspect-[4/3]" data-print-hide>
              {recipe.image_url ? (
                <img src={recipe.image_url} alt="" className="size-full object-cover" />
              ) : (
                <div className="flex size-full items-center justify-center">
                  <ChefHat className="size-20 text-muted-foreground/20" strokeWidth={1.75} aria-hidden="true" />
                </div>
              )}
            </div>

            <div data-entry={recipe.id} className="flex min-w-0 flex-col gap-4 rounded-2xl">
              <h1 className={cn("[overflow-wrap:anywhere]", TYPE.pageTitle)}>{recipe.title}</h1>
              {recipe.description && <p className="text-muted-foreground">{recipe.description}</p>}

              {(meta.length > 0 || recipe.difficulty) && (
                <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2", TYPE.meta)}>
                  {meta.map((m, i) => (
                    <span key={i} className="inline-flex items-center gap-1.5">
                      <m.icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      {m.text}
                    </span>
                  ))}
                  {recipe.difficulty && (
                    <span className={cn("rounded-full px-2.5 py-0.5", TYPE.chip, DIFFICULTY_COLORS[recipe.difficulty])}>
                      {t(`difficulty.${recipe.difficulty}`)}
                    </span>
                  )}
                </div>
              )}

              {recipe.source_url && (
                <a
                  href={recipe.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  {t("detail.sourceLink", { domain: recipe.source_domain || t("detail.sourceFallback") })}
                </a>
              )}

              <div className="flex flex-wrap items-center gap-3" data-print-hide>
                {servingsStepper}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap" data-print-hide>
                <Button size="lg" onClick={startCooking} className="sm:flex-1" data-testid="start-cooking">
                  <CookingPot className="size-5" />
                  {resume ? t("cook.resume") : t("cook.start")}
                  {resume && (
                    <span className="font-normal opacity-80">
                      · {t("cook.progress", { done: stepsDone, total: instructions.length })}
                    </span>
                  )}
                </Button>
                <Button size="lg" variant="outline" onClick={() => setShowShoppingDialog(true)} className="sm:flex-1">
                  <ShoppingCart className="size-5" />
                  {t("detail.toListButton")}
                </Button>
                <Button size="lg" variant="ghost" onClick={() => setShowMealPlanDialog(true)}>
                  <CalendarPlus className="size-5" />
                  {t("detail.toMealPlanButton")}
                </Button>
              </div>
            </div>
          </div>

          <div className="grid gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <section aria-labelledby="recipe-ingredients">
              <h2 id="recipe-ingredients" className={cn("mb-3 flex items-baseline gap-2", TYPE.section)}>
                {t("detail.ingredientsHeading")}
                {servings !== null && (
                  <span className={cn("font-sans font-normal", TYPE.meta)}>
                    {t("detail.forServings", { count: servings })}
                  </span>
                )}
              </h2>
              <RecipeIngredientList ingredients={recipe.ingredients ?? []} factor={factor} locale={locale} />
            </section>

            <section aria-labelledby="recipe-steps">
              <h2 id="recipe-steps" className={cn("mb-3", TYPE.section)}>
                {t("detail.instructionsHeading")}
              </h2>
              {instructions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("detail.noSteps")}</p>
              ) : (
                <ol className="flex flex-col gap-4">
                  {instructions.map((step) => (
                    <li key={step.step} className="flex gap-4">
                      <span
                        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 font-medium text-primary"
                        aria-hidden="true"
                      >
                        {step.step}
                      </span>
                      <div className="min-w-0 flex-1 pt-1">
                        <p className="leading-relaxed">{step.text}</p>
                        {step.image_url && (
                          <img
                            src={step.image_url}
                            alt={t("detail.stepImageAlt", { step: step.step })}
                            className="mt-2 max-h-56 rounded-xl object-cover"
                            data-print-hide
                          />
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>

        <ConfirmDestructive
          open={showDeleteDialog}
          onOpenChange={setShowDeleteDialog}
          title={t("deleteTitle")}
          description={t("detail.deleteRecipeDescription", { title: recipe.title })}
          pending={deleteRecipe.isPending}
          onConfirm={() => void handleDelete()}
        />

        <Dialog open={showMealPlanDialog} onOpenChange={setShowMealPlanDialog}>
          <DialogContent className={`sm:max-w-md ${BOTTOM_SHEET}`}>
            <DialogHeader>
              <DialogTitle>{t("detail.mealPlanDialogTitle")}</DialogTitle>
              <DialogDescription>{t("detail.mealPlanDialogDescription")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-4 py-2">
              <div className="flex flex-col gap-2">
                <label htmlFor="mealPlanDate" className="text-sm font-medium">
                  {t("detail.mealPlanDateLabel")}
                </label>
                <Input id="mealPlanDate" type="date" value={mealPlanDate} onChange={(e) => setMealPlanDate(e.target.value)} />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="mealPlanType" className="text-sm font-medium">
                  {t("detail.mealPlanTypeLabel")}
                </label>
                <Select value={mealPlanType} onValueChange={(v) => setMealPlanType(v as MealType)}>
                  <SelectTrigger id="mealPlanType">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="breakfast">{tMeals("mealType.breakfast")}</SelectItem>
                    <SelectItem value="lunch">{tMeals("mealType.lunch")}</SelectItem>
                    <SelectItem value="dinner">{tMeals("mealType.dinner")}</SelectItem>
                    <SelectItem value="snack">{tMeals("mealType.snack")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setShowMealPlanDialog(false)}>
                {tCommon("cancel")}
              </Button>
              <Button onClick={handleAddToMealPlan} disabled={addMealPlanEntry.isPending}>
                {addMealPlanEntry.isPending && <Loader2 className="size-4 animate-spin" />}
                {addMealPlanEntry.isPending ? t("detail.mealPlanAdding") : t("detail.mealPlanConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <RecipeShoppingSheet
          open={showShoppingDialog}
          onOpenChange={setShowShoppingDialog}
          recipeId={recipe.id}
          recipeServings={recipe.servings}
          servings={servings}
          ingredients={[...(recipe.ingredients ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))}
        />
      </main>
    </TooltipProvider>
  );
}
