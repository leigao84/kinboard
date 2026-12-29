import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useShowSaved } from "@/hooks/use-show-saved";
import { useAddMealPlanEntry, useUpdateMealPlanEntry } from "@/hooks";
import { mealEditPatch, normaliseAttendees, plannedServings, recipeInBin, shiftDay } from "@/lib/meal-plan";
import type { MealPlanEntryWithRecipe, MealType, Person, Recipe } from "@/types/database";
import type { MealActions } from "./use-meal-actions";

/** What the sheet is editing: a new meal, or one already planned. */
export interface MealDraft {
  entry: MealPlanEntryWithRecipe | null;
  date: string;
  mealType: MealType;
  /** The recipe chosen, or null for a meal with just a name. */
  recipe: Pick<Recipe, "id" | "title" | "image_url" | "total_time_minutes" | "servings"> | null;
  /** A meal without a recipe: its name (stored in `note`). */
  name: string;
  /** A recipe meal's note. */
  note: string;
  /** null: the recipe's own servings (a new meal for everyone). */
  servings: number | null;
  /** Set by a tap on − or + (and for a planned meal): from then on "für wen" no longer sets the servings. */
  servingsTouched: boolean;
  /** null is everyone. */
  attendees: string[] | null;
  /** The chips were touched: only then does a save write `attendees`. */
  attendeesChanged: boolean;
  /** The dish was picked or cleared: a recipe in the bin is no longer kept. */
  recipeChanged: boolean;
  /** The recipe list is open (always for a new meal without a recipe). */
  picking: boolean;
}

/** What a draft would save, for telling a changed sheet from an untouched one. */
function contents(d: MealDraft): string {
  // "Rezept wählen" moves a name into the note; without a recipe it is one text (see save).
  const text = d.recipe ? d.note.trim() : d.name.trim() || d.note.trim();
  return JSON.stringify([d.date, d.mealType, d.recipe?.id ?? null, text, d.servings, d.attendees]);
}

/**
 * The meal sheet's state: one sheet for planning a meal and for a planned
 * one, replacing the add dialog, the recipe detail, the ingredient picker,
 * "Notiz bearbeiten" and "Umplanen".
 */
export function useMealSheet({ people, weekOf, actions }: { people: Person[]; weekOf: (date: string) => string; actions: MealActions }) {
  const t = useTranslations("meals");
  const [draft, setDraft] = useState<MealDraft | null>(null);
  const addEntry = useAddMealPlanEntry();
  const updateEntry = useUpdateMealPlanEntry();
  const everyone = people.map((p) => p.id);

  const openNew = (date: string, mealType: MealType, recipe: MealDraft["recipe"] = null) =>
    setDraft({
      entry: null,
      date,
      mealType,
      recipe,
      name: "",
      note: "",
      // Shown before planning: the recipe's own servings, or for a new
      // meal without one yet, "wie im Rezept" (null) until it is picked.
      servings: recipe ? plannedServings({ recipeServings: recipe.servings, attendees: null, servings: null, servingsTouched: false, familySize: people.length }) : null,
      servingsTouched: false,
      attendees: null,
      attendeesChanged: false,
      recipeChanged: false,
      picking: !recipe,
    });

  const draftOf = (entry: MealPlanEntryWithRecipe): MealDraft => ({
    entry,
    date: entry.date,
    mealType: entry.meal_type as MealType,
    recipe: entry.recipe,
    // A recipe in the bin: no name of its own; its note is still a note.
    name: entry.recipe || recipeInBin(entry) ? "" : entry.note ?? "",
    note: entry.recipe || recipeInBin(entry) ? entry.note ?? "" : "",
    servings: entry.servings ?? entry.recipe?.servings ?? null,
    servingsTouched: true,
    attendees: entry.attendees && entry.attendees.length > 0 ? normaliseAttendees(entry.attendees, everyone) : null,
    attendeesChanged: false,
    recipeChanged: false,
    picking: false,
  });
  const openEntry = (entry: MealPlanEntryWithRecipe) => setDraft(draftOf(entry));

  /** Changed since it was opened. For a new meal only a note counts: the rest is a tap or two. */
  const dirty = draft !== null && (draft.entry ? contents(draft) !== contents(draftOf(draft.entry)) : draft.note.trim() !== "");

  const close = () => setDraft(null);
  const update = (patch: Partial<MealDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const setAttendees = (attendees: string[] | null) =>
    setDraft((d) => {
      if (!d) return d;
      const next = attendees ? normaliseAttendees(attendees, everyone) : null;
      // The head count follows the chips until − or + was used; back on
      // everyone, the recipe's own servings again (lib/meal-plan.ts).
      const servings =
        d.recipe || next
          ? plannedServings({ recipeServings: d.recipe?.servings, attendees: next, servings: d.servings, servingsTouched: d.servingsTouched, familySize: people.length })
          : d.servingsTouched
            ? d.servings
            : null;
      return { ...d, attendees: next, attendeesChanged: true, servings };
    });

  const setServings = (servings: number) => update({ servings: Math.max(1, Math.min(99, servings)), servingsTouched: true });

  /** What a new meal would be planned with, with this recipe: shown on each recipe in the list. */
  const servingsWith = (recipe: Pick<Recipe, "servings">) =>
    draft
      ? plannedServings({ recipeServings: recipe.servings, attendees: draft.attendees, servings: draft.servings, servingsTouched: draft.servingsTouched, familySize: people.length })
      : null;

  const showSaved = useShowSaved();
  const pending = addEntry.isPending || updateEntry.isPending;

  /** Plan a new meal: with this recipe, or with just the name typed. */
  const plan = async (recipe: MealDraft["recipe"]) => {
    if (!draft || draft.entry || pending) return;
    const name = draft.name.trim();
    if (!recipe && !name) return;
    try {
      const added = await addEntry.mutateAsync({
        weekStart: weekOf(draft.date),
        entry: {
          date: draft.date,
          meal_type: draft.mealType,
          recipe_id: recipe?.id ?? null,
          note: recipe ? draft.note.trim() || null : name,
          servings: recipe ? servingsWith(recipe) : null,
          attendees: draft.attendees,
        },
      });
      close();
      showSaved(added.id);
    } catch {
      toast.error(t("addFailed"));
    }
  };

  /** Save a planned meal, on `date` when given; a new day or meal gets the move's undo. */
  const save = async (date = draft?.date) => {
    if (!draft?.entry || !date || pending) return;
    const entry = draft.entry;
    // "Rezept wählen" on a name-only meal moved its name into the note;
    // saved without a recipe after all, that is its name again.
    const name = draft.name.trim() || (draft.recipe ? "" : draft.note.trim());
    const keepsBinned = !draft.recipeChanged && recipeInBin(entry);
    if (!draft.recipe && !name && !keepsBinned) return;
    const moved = entry.date !== date || entry.meal_type !== draft.mealType;
    try {
      await updateEntry.mutateAsync({
        weekStart: weekOf(entry.date),
        update: {
          id: entry.id,
          ...(moved ? { date, meal_type: draft.mealType } : {}),
          ...mealEditPatch({
            entry,
            recipeId: draft.recipe?.id ?? null,
            recipeChanged: draft.recipeChanged,
            name,
            note: draft.note,
            servings: draft.servings,
            attendees: draft.attendees,
            attendeesChanged: draft.attendeesChanged,
          }),
        },
      });
      close();
      if (moved) actions.announceMove(entry, date, draft.mealType);
      showSaved(entry.id, moved ? null : undefined);
    } catch {
      toast.error(t("saveFailed"));
    }
  };

  /** "Auf morgen": the day after the meal's own, with whatever was changed in the sheet. */
  const postpone = async () => {
    const entry = draft?.entry;
    if (!entry || pending) return;
    if (dirty) return save(shiftDay(entry.date, 1));
    close();
    await actions.postpone(entry);
  };

  return { draft, dirty, postpone, openNew, openEntry, close, update, setAttendees, setServings, servingsWith, plan, save, pending };
}

export type MealSheetState = ReturnType<typeof useMealSheet>;
