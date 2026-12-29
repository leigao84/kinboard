"use client";

import { TYPE } from "@/components/type-scale";
import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight, ChefHat, Clock, CookingPot, Loader2, Minus, Plus, Search, ShoppingCart, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { BOTTOM_SHEET } from "@/components/ui/sheet-placement";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PersonChip } from "@/components/person-chip";
import { RecipeIngredientList } from "@/components/recipes/recipe-ingredient-list";
import { formatDate, useRecipe } from "@/hooks";
import { formatRecipeTime } from "@/lib/recipe-time";
import { scaleFactor } from "@/lib/recipe-amount";
import { cookPlannedMeal, readCooking, writeCooking } from "@/lib/recipe-cooking";
import { MEAL_ORDER, mealName, recipeInBin } from "@/lib/meal-plan";
import type { MealType, Person, Recipe } from "@/types/database";
import type { MealDraft, MealSheetState } from "./use-meal-sheet";
import type { MealActions } from "./use-meal-actions";

/**
 * One sheet for a meal, new or planned: what it is (a recipe, or just a
 * name), the day and meal, the servings, who it is for, a note, and for a
 * recipe "Kochen", "Zum Rezept", "Auf die Einkaufsliste" and the
 * ingredients for the planned servings. A bottom sheet on a phone and docked
 * to the right on a wide screen, like /recipes and the HA screens
 * (components/ui/sheet-placement.ts).
 */
export function MealSheet({
  sheet,
  actions,
  recipes,
  isRecipesLoading,
  people,
  intlLocale,
  mealTypeLabel,
  onShop,
}: {
  sheet: MealSheetState;
  actions: MealActions;
  recipes: Recipe[];
  isRecipesLoading: boolean;
  people: Person[];
  intlLocale: string;
  mealTypeLabel: (type: MealType) => string;
  /** Open /recipes' shopping sheet for this recipe at these servings. */
  onShop: (recipeId: string, servings: number | null) => void;
}) {
  const t = useTranslations("meals");
  const tRecipes = useTranslations("recipes");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const id = useId();
  const { draft } = sheet;
  const [discarding, setDiscarding] = useState(false);
  const requestClose = () => (sheet.dirty ? setDiscarding(true) : sheet.close());
  const editing = !!draft?.entry;

  // The planned recipe in full, for its ingredients. Only once it is saved:
  // a new meal is planned with one tap on the recipe.
  const savedRecipeId = editing && draft?.recipe ? draft.recipe.id : null;
  const { data: fullRecipe, isLoading: isRecipeLoading } = useRecipe(savedRecipeId);
  const ingredients = useMemo(
    () => [...(fullRecipe?.ingredients ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [fullRecipe],
  );

  const query = draft?.name.trim().toLowerCase() ?? "";
  const matches = useMemo(
    () => (query ? recipes.filter((r) => r.title.toLowerCase().includes(query)) : recipes),
    [recipes, query],
  );

  if (!draft) return null;

  // A planned meal whose recipe is in the recycle bin, not changed here:
  // it keeps its recipe and servings, and restoring the recipe brings it back.
  const binned = editing && !draft.recipeChanged && recipeInBin(draft.entry);
  const title = editing
    ? mealName({ recipe: draft.recipe, note: draft.recipe ? null : binned ? draft.note : draft.entry?.note }) ?? t("unnamedMeal")
    : t("sheetNewTitle");
  const canSave = !!draft.recipe || !!draft.name.trim() || binned || (editing && !!draft.note.trim());
  const showServings = !!draft.recipe || !editing;

  const cook = (recipeId: string) => {
    const storage = typeof window === "undefined" ? null : window.localStorage;
    writeCooking(storage, recipeId, cookPlannedMeal(readCooking(storage, recipeId), draft.servings));
    router.push(`/recipes/${recipeId}`);
  };

  const pickRecipe = (recipe: Recipe) => {
    if (!editing) {
      void sheet.plan(recipe);
      return;
    }
    sheet.update({ recipe, recipeChanged: true, picking: false, name: "", servings: draft.servings ?? recipe.servings ?? null });
  };

  const keepName = () => {
    const name = draft.name.trim() || draft.recipe?.title || "";
    sheet.update({ recipe: null, recipeChanged: true, picking: false, name, note: "" });
  };

  const mealTypeField = (
    // Which meal: breakfast is one tap, not an add and an "Umplanen".
    <SegmentedControl
      value={draft.mealType}
      onValueChange={(v) => sheet.update({ mealType: v as MealType })}
      aria-label={t("fieldMealSlot")}
      className="grid h-auto w-full grid-cols-4 gap-1"
    >
      {MEAL_ORDER.map((type) => (
        <SegmentedControlItem key={type} value={type} className="min-h-11 px-1 text-xs sm:text-sm whitespace-normal leading-tight">
          {mealTypeLabel(type)}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );

  const dayAndServings = (
    <div className="flex flex-wrap items-end gap-4">
      <div className="flex min-w-[10rem] flex-1 flex-col gap-1.5">
        <Label htmlFor={`${id}-day`}>{t("fieldDay")}</Label>
        <Input
          id={`${id}-day`}
          type="date"
          value={draft.date}
          onChange={(e) => e.target.value && sheet.update({ date: e.target.value })}
          className="h-11"
        />
      </div>
      {showServings && (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium" id={`${id}-servings`}>{t("fieldServings")}</span>
          <ServingsStepper
            value={draft.servings}
            onChange={sheet.setServings}
            labelledBy={`${id}-servings`}
            decreaseLabel={tRecipes("detail.servingsDecreaseAria")}
            increaseLabel={tRecipes("detail.servingsIncreaseAria")}
            text={draft.servings ? tRecipes("servingsCount", { count: draft.servings }) : t("servingsAsRecipe")}
          />
        </div>
      )}
    </div>
  );

  const whoField = people.length > 1 && (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" id={`${id}-who`}>{t("fieldWho")}</span>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${id}-who`}>
        <PersonChip name={t("everyone")} color="hsl(var(--primary))" selected={draft.attendees === null} onClick={() => sheet.setAttendees(null)} />
        {people.map((person) => {
          const on = draft.attendees?.includes(person.id) ?? false;
          return (
            <PersonChip
              key={person.id}
              name={person.name}
              color={person.color}
              selected={on}
              onClick={() =>
                sheet.setAttendees(on ? (draft.attendees ?? []).filter((p) => p !== person.id) : [...(draft.attendees ?? []), person.id])
              }
            />
          );
        })}
      </div>
    </div>
  );

  const dishField = (
    <DishField
      draft={draft}
      editing={editing}
      matches={matches}
      isRecipesLoading={isRecipesLoading}
      inputId={`${id}-dish`}
      onQuery={(name) => sheet.update({ name })}
      onPick={pickRecipe}
      onUseName={keepName}
      onSubmitName={() => (editing ? keepName() : void sheet.plan(null))}
      onChange={() => sheet.update({ picking: true, name: "" })}
      // A name-only meal that gets a recipe keeps its name as the recipe's
      // note ("Essen bei Oma"), and the search starts empty.
      onLinkRecipe={() => sheet.update({ picking: true, note: draft.name.trim(), name: "" })}
      binned={binned}
      servingsWith={sheet.servingsWith}
    />
  );

  const noteField = (draft.recipe || binned) && !draft.picking && (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${id}-note`}>{t("fieldNote")}</Label>
      <Textarea
        id={`${id}-note`}
        value={draft.note}
        onChange={(e) => sheet.update({ note: e.target.value })}
        placeholder={t("notePlaceholder")}
        rows={2}
        maxLength={200}
      />
    </div>
  );

  const planned = editing && draft.recipe && !draft.picking ? draft.recipe : null;
  const recipeActions = planned && (
    <div className="flex flex-wrap gap-2">
      <Button className="min-h-11 flex-1" onClick={() => cook(planned.id)} data-testid="meal-cook">
        <CookingPot className="size-4" aria-hidden="true" />
        {tRecipes("cook.start")}
      </Button>
      <Button variant="outline" className="min-h-11 flex-1" onClick={() => onShop(planned.id, draft.servings)}>
        <ShoppingCart className="size-4" aria-hidden="true" />
        {tRecipes("detail.toListButton")}
      </Button>
      <Button asChild variant="ghost" className="min-h-11">
        <Link href={`/recipes/${planned.id}`}>
          {t("toRecipe")}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );

  const ingredientList = planned && (
    <section aria-labelledby={`${id}-ingredients`} className="flex flex-col gap-2">
      <h3 id={`${id}-ingredients`} className={`flex items-baseline gap-2 ${TYPE.subheading}`}>
        {tRecipes("detail.ingredientsHeading")}
        {draft.servings && fullRecipe?.servings ? (
          <span className="text-sm font-normal text-muted-foreground">{tRecipes("detail.forServings", { count: draft.servings })}</span>
        ) : null}
      </h3>
      {isRecipeLoading ? (
        <Skeleton className="h-24 w-full rounded-xl" />
      ) : (
        <RecipeIngredientList ingredients={ingredients} factor={scaleFactor(fullRecipe?.servings, draft.servings)} locale={intlLocale} compact />
      )}
    </section>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        className={`sm:max-w-lg max-h-[min(90vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] p-0 gap-0 flex flex-col ${BOTTOM_SHEET}`}
        data-testid="meal-sheet"
        // A planned meal opens on the sheet, not a field: on a phone or the
        // wall a focused field throws the keyboard over it. A new one opens
        // on the search, which is what there is to do.
        onOpenAutoFocus={(event) => {
          if (!editing) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogHeader className="p-6 pb-3 text-left">
          <DialogTitle className="pr-8 [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription>
            {formatDate(draft.date, intlLocale)} · {mealTypeLabel(draft.mealType)}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-4">
          {/* A planned meal: what it is, first. A new one: which meal, when and for whom, then what. */}
          {editing ? (
            <>
              {dishField}
              {recipeActions}
              {mealTypeField}
              {dayAndServings}
              {whoField}
              {noteField}
              {ingredientList}
            </>
          ) : (
            <>
              {mealTypeField}
              {dayAndServings}
              {whoField}
              {dishField}
              {noteField}
            </>
          )}
        </div>

        <DialogFooter className="flex-row items-center gap-2 border-t px-6 py-3 sm:space-x-0">
          {editing ? (
            <>
              <Button
                variant="ghost"
                className="min-h-11 text-destructive hover:text-destructive"
                onClick={() => {
                  actions.setPendingDelete(draft.entry);
                  sheet.close();
                }}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                <span className="max-sm:sr-only">{t("menuDelete")}</span>
              </Button>
              <Button
                variant="ghost"
                className="min-h-11"
                onClick={() => void sheet.postpone()}
                disabled={sheet.pending || (sheet.dirty && !canSave)}
              >
                {t("postponeShort")}
              </Button>
              <Button className="ml-auto min-h-11" onClick={() => void sheet.save()} disabled={!canSave || sheet.pending}>
                {sheet.pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {tCommon("save")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" className="min-h-11" onClick={requestClose}>
                {tCommon("cancel")}
              </Button>
              <Button className="ml-auto min-h-11" onClick={() => void sheet.plan(draft.recipe)} disabled={!canSave || sheet.pending} data-testid="meal-plan-button">
                {sheet.pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {t("planButton")}
              </Button>
            </>
          )}
        </DialogFooter>
        <ConfirmDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title={t("discardTitle")}
          description={t("discardDescription")}
          confirmLabel={t("discardConfirm")}
          cancelLabel={t("discardCancel")}
          destructive
          onConfirm={sheet.close}
        />
      </DialogContent>
    </Dialog>
  );
}

function ServingsStepper({
  value,
  onChange,
  labelledBy,
  decreaseLabel,
  increaseLabel,
  text,
}: {
  value: number | null;
  onChange: (n: number) => void;
  labelledBy: string;
  decreaseLabel: string;
  increaseLabel: string;
  text: string;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-full bg-muted px-1 py-0.5" role="group" aria-labelledby={labelledBy}>
      <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label={decreaseLabel} disabled={(value ?? 1) <= 1} onClick={() => onChange((value ?? 2) - 1)}>
        <Minus className="size-4" />
      </Button>
      <span className="min-w-[6.5rem] text-center text-sm font-medium tabular-nums" aria-live="polite">
        {text}
      </span>
      <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label={increaseLabel} onClick={() => onChange((value ?? 0) + 1)}>
        <Plus className="size-4" />
      </Button>
    </div>
  );
}

/**
 * What the meal is. A new meal: one field that searches the recipes and is
 * the meal's name when none is picked ("Essen bei Oma"). A planned recipe:
 * the recipe, and "Ändern". A planned meal with just a name: the name, and
 * "Rezept wählen".
 */
function DishField({
  draft,
  editing,
  matches,
  isRecipesLoading,
  inputId,
  onQuery,
  onPick,
  onUseName,
  onSubmitName,
  onChange,
  onLinkRecipe,
  binned,
  servingsWith,
}: {
  binned: boolean;
  servingsWith: (recipe: Recipe) => number | null;
  draft: MealDraft;
  editing: boolean;
  matches: Recipe[];
  isRecipesLoading: boolean;
  inputId: string;
  onQuery: (name: string) => void;
  onPick: (recipe: Recipe) => void;
  onUseName: () => void;
  onSubmitName: () => void;
  onChange: () => void;
  onLinkRecipe: () => void;
}) {
  const t = useTranslations("meals");
  const tRecipes = useTranslations("recipes");

  if (draft.recipe && !draft.picking) {
    const time = formatRecipeTime(tRecipes, draft.recipe.total_time_minutes);
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{t("fieldDish")}</span>
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-2">
          <RecipeThumb url={draft.recipe.image_url} />
          <div className="min-w-0 flex-1">
            <p className="font-medium leading-tight [overflow-wrap:anywhere]">{draft.recipe.title}</p>
            {time && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <Clock className="size-3" aria-hidden="true" />
                {time}
              </p>
            )}
          </div>
          <Button variant="ghost" className="min-h-11 shrink-0" onClick={onChange}>
            {t("changeRecipe")}
          </Button>
        </div>
      </div>
    );
  }

  if (binned && !draft.picking) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{t("fieldDish")}</span>
        <div className="flex items-center gap-3 rounded-xl border border-dashed border-border p-2" data-testid="meal-recipe-in-bin">
          <RecipeThumb url={null} />
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t("recipeInBin")}</p>
          <Button variant="ghost" className="min-h-11 shrink-0" onClick={onChange}>
            {t("changeRecipe")}
          </Button>
        </div>
      </div>
    );
  }

  if (editing && !draft.picking) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={inputId}>{t("fieldDish")}</Label>
        <Input id={inputId} value={draft.name} onChange={(e) => onQuery(e.target.value)} maxLength={200} className="h-11" />
        <Button variant="link" className="h-auto self-start p-0" onClick={onLinkRecipe}>
          <ChefHat className="size-4" aria-hidden="true" />
          {t("linkRecipe")}
        </Button>
      </div>
    );
  }

  const typed = draft.name.trim();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={inputId}>{t("fieldDish")}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id={inputId}
          value={draft.name}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && typed) {
              e.preventDefault();
              onSubmitName();
            }
          }}
          placeholder={t("dishPlaceholder")}
          maxLength={200}
          autoComplete="off"
          className="h-11 pl-9 pr-10"
          autoFocus={!editing}
        />
        {draft.name && (
          <Button variant="ghost" size="icon" className="absolute right-0 top-0 size-11" onClick={() => onQuery("")} aria-label={t("clearSearchAria")}>
            <X className="size-4" />
          </Button>
        )}
      </div>
      <ul className="-mx-2 flex flex-col" data-testid="meal-recipe-list">
        {typed && (
          <li>
            <button
              type="button"
              onClick={editing ? onUseName : onSubmitName}
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted/50"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Plus className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {t("planAsName", { name: typed })}
                <span className="block text-xs text-muted-foreground">{t("planAsNameHint")}</span>
              </span>
            </button>
          </li>
        )}
        {isRecipesLoading
          ? [1, 2, 3].map((i) => (
              <li key={i} className="px-2 py-1">
                <Skeleton className="h-12 w-full" />
              </li>
            ))
          : matches.map((recipe) => {
              const time = formatRecipeTime(tRecipes, recipe.total_time_minutes);
              // What a tap plans: for a new meal, with the people chosen so far.
              const planned = editing ? recipe.servings : servingsWith(recipe);
              const servingsText = planned
                ? planned !== recipe.servings && recipe.servings
                  ? `${tRecipes("servingsCount", { count: planned })} (${t("recipeServingsHint", { count: recipe.servings })})`
                  : tRecipes("servingsCount", { count: planned })
                : null;
              return (
                <li key={recipe.id}>
                  <button
                    type="button"
                    onClick={() => onPick(recipe)}
                    className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted/50"
                  >
                    <RecipeThumb url={recipe.image_url} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-tight line-clamp-2">{recipe.title}</span>
                      {(time || servingsText) && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">{[time, servingsText].filter(Boolean).join(" · ")}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
        {!isRecipesLoading && matches.length === 0 && !typed && (
          <li className="px-2 py-4 text-center text-sm text-muted-foreground">
            {t("noRecipesYet")}{" "}
            <Link href="/recipes" className="text-primary underline-offset-4 hover:underline">
              {t("browseRecipes")}
            </Link>
          </li>
        )}
      </ul>
    </div>
  );
}

function RecipeThumb({ url }: { url: string | null }) {
  return url ? (
    <img src={url} alt="" loading="lazy" className="size-10 shrink-0 rounded-lg object-cover" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
      <ChefHat className="size-4 text-muted-foreground" aria-hidden="true" />
    </span>
  );
}
