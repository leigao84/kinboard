/**
 * The meal plan's rules that are not drawing: which day an "add" lands on,
 * where a drop lands, which meals the week's shopping starts with, what goes
 * on the list for them, and who a meal is for. Pure, so the specs check them
 * without a page (meal-plan.spec.ts).
 *
 * Dates are the plan's own `YYYY-MM-DD` keys, plain calendar days with no
 * time zone: the arithmetic is on the string, in UTC, so no device clock or
 * zone can move a meal by a day.
 */

import { roundAmount, scaledQuantity } from "@/lib/recipe-amount";
import { findMergeTarget, sameItemName, sameUnit, type OpenShoppingItem } from "@/lib/shopping-merge";
import type { MealType } from "@/types/database";

export const MEAL_ORDER: readonly MealType[] = ["breakfast", "lunch", "dinner", "snack"];

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayNumber(dateKey: string): number {
  const m = DATE_ONLY.exec(dateKey);
  if (!m) throw new Error(`not a YYYY-MM-DD date: ${dateKey}`);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000;
}

/** `dateKey` moved by `days` calendar days: "auf morgen" on a Sunday is Monday. */
export function shiftDay(dateKey: string, days: number): string {
  return new Date((dayNumber(dateKey) + days) * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A day as a Date at this device's local noon, for the helpers that read a
 * Date's local fields (getWeekStart, toLocaleDateString): noon names the
 * same day in every zone. `new Date("2026-12-14")` is UTC midnight, which is
 * still Sunday the 13th west of Greenwich.
 */
export function dayAsDate(dateKey: string): Date {
  dayNumber(dateKey);
  return new Date(`${dateKey}T12:00:00`);
}

/**
 * The day an "add" without a slot plans into: today when the week on screen
 * holds it, else that week's first day. It used to be today in every week,
 * so planning from next week's empty state wrote into this week, where
 * nobody was looking.
 */
export function addDayFor(weekDates: readonly string[], today: string): string {
  return weekDates.includes(today) ? today : weekDates[0];
}

/** The meal a day's "+" suggests: the first of breakfast, lunch and dinner not yet planned that day. */
export function suggestedMealType(dayEntries: ReadonlyArray<{ meal_type: string }>): MealType {
  const planned = new Set(dayEntries.map((e) => e.meal_type));
  return (["breakfast", "lunch", "dinner"] as const).find((type) => !planned.has(type)) ?? "dinner";
}

/**
 * Where a drop lands. A slot's id is `date_mealType`; a meal card can be
 * under the pointer too (dropped onto a slot that already has a meal), and
 * then the meal lands in that card's slot. The card's id is a bare UUID,
 * and splitting it on "_" used to give no meal type, so the drop did
 * nothing at all.
 */
export function dropSlot(
  overId: string,
  entries: ReadonlyArray<{ id: string; date: string; meal_type: string }>,
): { date: string; mealType: MealType } | null {
  const card = entries.find((e) => e.id === overId);
  if (card) return MEAL_ORDER.includes(card.meal_type as MealType) ? { date: card.date, mealType: card.meal_type as MealType } : null;
  const [date, mealType] = overId.split("_");
  if (!date || !DATE_ONLY.test(date) || !MEAL_ORDER.includes(mealType as MealType)) return null;
  return { date, mealType: mealType as MealType };
}

/** What a meal is called on the plan: its recipe, or its own name. Null for a meal whose recipe was deleted. */
export function mealName(entry: { recipe?: { title?: string | null } | null; note?: string | null }): string | null {
  // A meal without a recipe is a meal with just a name, kept in `note`
  // (where the Integration API and the assistants have always written it).
  return entry.recipe?.title || entry.note?.trim() || null;
}

/**
 * The note shown under a recipe meal. A name-only meal's `note` is its name,
 * not a note; so is a meal whose recipe is in the recycle bin (the recipe is
 * hidden, the note stands in as its name), and showing it again underneath
 * would say it twice.
 */
export function mealNote(entry: { recipe?: unknown; note?: string | null }): string | null {
  return entry.recipe ? entry.note?.trim() || null : null;
}

/**
 * A planned meal whose recipe is in the recycle bin: the row still has its
 * `recipe_id`, but the recipe is hidden, so the embed comes back empty.
 * Restoring the recipe brings it back to the plan, as long as nothing
 * cleared the link in between.
 */
export function recipeInBin(entry: { recipe_id?: string | null; recipe?: unknown } | null | undefined): boolean {
  return !!entry?.recipe_id && !entry.recipe;
}

/** What a planned meal carries into another week. */
export interface CopiedMeal {
  date: string;
  meal_type: MealType;
  recipe_id: string | null;
  note: string | null;
  servings: number | null;
  attendees: string[] | null;
}

/**
 * The meals of one week for the next, each on the same weekday. A slot that
 * already has a meal keeps it and gets nothing added, so copying twice adds
 * nothing twice. A meal whose recipe is in the recycle bin stays behind: it
 * would arrive without a dish.
 */
export function copiedWeek(
  from: ReadonlyArray<Omit<CopiedMeal, "meal_type"> & { meal_type: string; recipe?: { title?: string | null } | null }>,
  into: ReadonlyArray<{ date: string; meal_type: string }>,
): CopiedMeal[] {
  const taken = new Set(into.map((meal) => `${meal.date}_${meal.meal_type}`));
  return from
    .filter((meal) => mealName(meal) !== null && !recipeInBin(meal))
    .map((meal) => ({
      date: shiftDay(meal.date, 7),
      meal_type: meal.meal_type as MealType,
      recipe_id: meal.recipe_id,
      note: meal.note,
      servings: meal.servings,
      attendees: meal.attendees,
    }))
    .filter((meal) => !taken.has(`${meal.date}_${meal.meal_type}`));
}

/** What the sheet hands over when a planned meal is saved. */
export interface MealEdit {
  entry: { recipe_id?: string | null; recipe?: unknown };
  /** The recipe in the sheet now; null for none (or one in the bin). */
  recipeId: string | null;
  /** The dish was picked or cleared in the sheet. */
  recipeChanged: boolean;
  /** A name-only meal's name. */
  name: string;
  /** A recipe meal's note. */
  note: string;
  servings: number | null;
  attendees: string[] | null;
  /** The für-wen chips were touched. */
  attendeesChanged: boolean;
}

/**
 * The columns a save writes. Only what the sheet can speak for: a meal whose
 * recipe is in the bin keeps its `recipe_id` and its servings (the sheet
 * cannot see that recipe, so it has nothing to say about either), and
 * `attendees` is written only when the chips were touched (a person in the
 * bin is not among the chips, and an unrelated save must not quietly make
 * a Lena-only meal everyone's).
 */
export function mealEditPatch(edit: MealEdit): {
  recipe_id: string | null;
  note: string | null;
  servings?: number | null;
  attendees?: string[] | null;
} {
  const people = edit.attendeesChanged ? { attendees: edit.attendees } : {};
  if (!edit.recipeChanged && recipeInBin(edit.entry)) {
    return { recipe_id: edit.entry.recipe_id ?? null, note: edit.note.trim() || null, ...people };
  }
  if (edit.recipeId) {
    return { recipe_id: edit.recipeId, note: edit.note.trim() || null, servings: edit.servings, ...people };
  }
  return { recipe_id: null, note: edit.name.trim(), servings: null, ...people };
}

// ── Für wen ─────────────────────────────────────────────────────────────────

/**
 * `attendees` as written: null for everyone. Ticking every person, or
 * none, is everyone too, so "for the whole family" has one spelling and a
 * person added later is part of it.
 */
export function normaliseAttendees(selected: readonly string[], everyone: readonly string[]): string[] | null {
  const known = selected.filter((id, i) => everyone.includes(id) && selected.indexOf(id) === i);
  if (known.length === 0 || everyone.every((id) => known.includes(id))) return null;
  return everyone.filter((id) => known.includes(id));
}

/** The people a meal is for, in the family's order; an empty list for everyone. */
export function mealPeople<P extends { id: string }>(attendees: readonly string[] | null | undefined, people: readonly P[]): P[] {
  if (!attendees || attendees.length === 0) return [];
  const own = people.filter((p) => attendees.includes(p.id));
  return own.length === people.length ? [] : own;
}

/** "Mama + Max": who a meal is for, as the wall writes it. Empty for everyone. */
export function peopleLabel(people: ReadonlyArray<{ name: string }>): string {
  return people.map((p) => p.name).join(" + ");
}

/**
 * The servings a new meal is planned with. Set by hand: that. For some of
 * the family: the head count. For everyone: the recipe's own servings, as
 * the assistants and the API plan it, so "Muffins (12)" is 12 muffins and
 * not one per person; the family's size only when the recipe has none.
 */
export function plannedServings({
  recipeServings,
  attendees,
  servings,
  servingsTouched,
  familySize,
}: {
  recipeServings: number | null | undefined;
  attendees: readonly string[] | null;
  servings: number | null;
  servingsTouched: boolean;
  familySize: number;
}): number | null {
  if (servingsTouched && servings) return servings;
  if (attendees && attendees.length > 0) return attendees.length;
  if (recipeServings && recipeServings > 0) return recipeServings;
  return familySize > 0 ? familySize : null;
}

// ── Für die Woche einkaufen ─────────────────────────────────────────────────

export interface WeekShoppingIngredient {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  notes: string | null;
  category: string | null;
}

export interface WeekShoppingEntry {
  id: string;
  date: string;
  meal_type: string;
  servings: number | null;
  recipe: { id: string; title: string; servings: number | null; ingredients: WeekShoppingIngredient[] } | null;
}

/** A meal the week's shopping can buy for: it has a recipe, and the recipe has ingredients. */
export const canShopFor = (entry: WeekShoppingEntry) => (entry.recipe?.ingredients?.length ?? 0) > 0;

/**
 * The meals ticked when "Für die Woche einkaufen" opens: from today on, and
 * only those with something to buy. Monday's dinner on a Wednesday was
 * almost never meant. The rest stay listed, unticked, and can be ticked.
 */
export function preselectForShopping(entries: readonly WeekShoppingEntry[], today: string): Set<string> {
  return new Set(entries.filter((e) => e.date >= today && canShopFor(e)).map((e) => e.id));
}

/** One ingredient row for the list, before the catalogue fills in pictures. */
export interface WeekShoppingRow {
  name: string;
  quantity: number | null;
  unit: string | null;
  notes: string | null;
  category: string | null;
  recipe_id: string;
}

/** A week's meals in the order they are eaten: by day, then breakfast to snack. */
export function inMealOrder<E extends { date: string; meal_type: string }>(entries: readonly E[]): E[] {
  return [...entries].sort((a, b) =>
    a.date === b.date ? MEAL_ORDER.indexOf(a.meal_type as MealType) - MEAL_ORDER.indexOf(b.meal_type as MealType) : a.date < b.date ? -1 : 1,
  );
}

/**
 * What the chosen meals put on the list: each meal's ingredients scaled to
 * its planned servings, the same ingredient in the same unit added up across
 * them, and only then rounded for buying (lib/recipe-amount.ts), so two meals
 * of 1.25 packs are 3 packs, not 2 + 2. A row carries the note and the recipe
 * of the first meal it is for. The list's merge (lib/shopping-add.ts) then
 * adds it to what is on the list already.
 */
export function weekShoppingRows(entries: readonly WeekShoppingEntry[]): WeekShoppingRow[] {
  const rows: WeekShoppingRow[] = [];
  for (const entry of inMealOrder(entries)) {
    const recipe = entry.recipe;
    if (!recipe) continue;
    for (const ing of recipe.ingredients) {
      const quantity = scaledQuantity(ing.quantity, recipe.servings, entry.servings ?? recipe.servings);
      const notes = ing.notes?.trim() || null;
      const twin = quantity === null ? undefined : rows.find((r) => r.quantity !== null && sameItemName(r.name, ing.name) && sameUnit(r.unit, ing.unit));
      if (twin) {
        twin.quantity = twin.quantity! + quantity!;
        twin.notes ??= notes;
        twin.category ??= ing.category;
      } else {
        rows.push({ name: ing.name, quantity, unit: ing.unit, notes, category: ing.category, recipe_id: recipe.id });
      }
    }
  }
  return rows.map((row) => ({ ...row, quantity: row.quantity === null ? null : roundAmount(row.quantity, row.unit, "shop") }));
}

/**
 * How many items on the list an add touched: what the toast counts. Two
 * meals' flour is one item, so this is the distinct items written or merged
 * into, not the rows sent (which said "11" for 9 items, and counted rows
 * that merged into what was already there as new).
 */
export function itemsTouched(outcomes: ReadonlyArray<{ item: { id: string } }>): number {
  return new Set(outcomes.map((o) => o.item.id)).size;
}

/**
 * Every ingredient of this meal is on the list already, unticked: shopping
 * for it again adds the amounts up (that is the list's merge rule), so the
 * week's sheet says so, as a recipe's own shopping sheet does.
 */
export function alreadyOnList(entry: WeekShoppingEntry, open: readonly OpenShoppingItem[]): boolean {
  const ingredients = entry.recipe?.ingredients ?? [];
  return ingredients.length > 0 && ingredients.every((ing) => findMergeTarget(open, ing.name) !== null);
}
