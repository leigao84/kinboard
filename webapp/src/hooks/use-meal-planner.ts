"use client";

import { toLocalDateKey } from "@/lib/local-date";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/db/client";
import { useFamilyStore } from "@/stores/family-store";
import { queryKeys, requireFamilyId } from "./use-queries";
import { addOrMergeShoppingItems, shoppingStore } from "@/lib/shopping-add";
import { useWeekStart } from "./use-week-start";
import { matchCatalogForList, recipeQueryKeys } from "./use-recipes";
import { copiedWeek, dayAsDate, itemsTouched, shiftDay, weekShoppingRows, type WeekShoppingEntry } from "@/lib/meal-plan";
import type { WeekStartsOn } from "./use-week-start";
import type {
  MealPlanEntry,
  MealPlanEntryWithRecipe,
  MealType,
  TableUpdate,
} from "@/types/database";

// Query keys
export const mealPlanQueryKeys = {
  all: (familyId: string) => ["meal-plans", familyId] as const,
  week: (familyId: string, weekStart: string) =>
    ["meal-plans", familyId, weekStart] as const,
  entries: (familyId: string, mealPlanId: string) =>
    ["meal-plans", familyId, "entries", mealPlanId] as const,
};

// Moved to lib/local-date so the rest of the app stops reinventing it —
// three places in this file were bypassing it with toISOString().
const toLocalDateString = toLocalDateKey;

/**
 * The first day of the week containing `date`, as `YYYY-MM-DD`.
 *
 * `weekStartsOn` is required rather than defaulted, deliberately. This is both
 * the planner's display window and the key of the `meal_plans` row, and it used
 * to hardcode Monday — so a household that had chosen a Sunday start still got
 * a Monday-to-Sunday grid (issue #228). A default here would let a caller keep
 * the old behaviour by saying nothing, which is exactly how the setting came to
 * be missed in three call sites.
 *
 * Comes from `useWeekStart()`: 0 is Sunday, 1 is Monday.
 */
export function getWeekStart(date: Date, weekStartsOn: WeekStartsOn): string {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  // How many days we are past the start of the week, 0-6.
  const offset = (d.getDay() - weekStartsOn + 7) % 7;
  d.setDate(d.getDate() - offset);
  return toLocalDateString(d);
}

// Helper to format date for display
export function formatDate(dateStr: string, locale: string): string {
  // Parse as local date (add T12:00 to avoid timezone edge cases)
  const date = new Date(dateStr + "T12:00:00");
  return date.toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

// Helper to get dates for a week
export function getWeekDates(weekStart: string): string[] {
  const dates: string[] = [];
  // Parse as local date
  const start = new Date(weekStart + "T12:00:00");
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(toLocalDateString(d));
  }
  return dates;
}

// Ordered meal types — labels are resolved per-locale via t("meals.mealType.*").
export const MEAL_TYPES: readonly MealType[] = ["breakfast", "lunch", "dinner", "snack"] as const;

// Input types
export interface CreateMealPlanEntryInput {
  date: string;
  meal_type: MealType;
  recipe_id?: string | null;
  note?: string | null;
  servings?: number | null;
  /** Who the meal is for; null is everyone. */
  attendees?: string[] | null;
}

export interface UpdateMealPlanEntryInput {
  id: string;
  date?: string;
  meal_type?: MealType;
  recipe_id?: string | null;
  note?: string | null;
  servings?: number | null;
  attendees?: string[] | null;
}

// Fetching a week must stay read-only. A meal_plans upsert here used to UPDATE
// the row on every refetch; realtime then invalidated this query and started a
// feedback loop across every open client (issue #287). Empty weeks need no row.
export function useMealPlan(weekStart: string) {
  const db = createClient();
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: mealPlanQueryKeys.week(family?.id ?? "", weekStart),
    queryFn: async (): Promise<{ entries: MealPlanEntryWithRecipe[] }> => {
      const dbAny = db as any;

      /*
        Entries are fetched by the dates on screen, not by `meal_plan_id`.

        The plan row's `week_start` follows the household's "week starts on"
        setting, and that setting can be changed at any time. Keyed by plan row,
        flipping it from Monday to Sunday would have hidden every entry already
        written: the visible Sunday-to-Saturday week spans two Monday-keyed
        plans, and a query for one of them returns neither in full. Six days of
        a family's meals would silently vanish from the grid while sitting
        perfectly intact in the table.

        Asking for the seven dates the grid is about to draw cannot go wrong
        that way, whatever the rows are keyed by. `meal_plans!inner` scopes it
        to this family — `meal_plan_entries` carries no `family_id` of its own,
        so the join is what keeps one household out of another's week, and RLS
        still applies underneath.
      */
      const weekDates = getWeekDates(weekStart);

      const { data: entries, error: entriesError } = await dbAny
        .from("meal_plan_entries")
        .select(
          `
          *,
          recipe:recipes(id, title, image_url, total_time_minutes, servings),
          meal_plan:meal_plans!inner(family_id)
        `
        )
        .eq("meal_plan.family_id", requireFamilyId(family))
        .gte("date", weekDates[0])
        .lte("date", weekDates[6])
        .order("date")
        .order("meal_type");

      if (entriesError) throw entriesError;

      return {
        entries: (entries || []) as MealPlanEntryWithRecipe[],
      };
    },
    enabled: !!family?.id && !!weekStart,
  });
}

// Only a mutation needs a container row. A SELECT avoids touching an existing
// row; the insert's DO NOTHING conflict path handles two devices creating the
// same week simultaneously without producing an UPDATE or a realtime event.
async function getOrCreateMealPlanId(
  db: ReturnType<typeof createClient>,
  familyId: string,
  weekStart: string,
): Promise<string> {
  const plans = db.from("meal_plans");
  const findPlan = () => plans
    .select("id")
    .eq("family_id", familyId)
    .eq("week_start", weekStart);

  const { data: existing, error: readError } = await findPlan().maybeSingle();
  if (readError) throw readError;
  if (existing) return existing.id as string;

  const { data: inserted, error: insertError } = await plans
    .upsert(
      { family_id: familyId, week_start: weekStart },
      { onConflict: "family_id,week_start", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (insertError) throw insertError;
  if (inserted) return inserted.id as string;

  // A competing client inserted it between our SELECT and INSERT.
  const { data: raced, error: raceError } = await findPlan().single();
  if (raceError) throw raceError;
  return raced.id as string;
}

// Add entry to meal plan
export function useAddMealPlanEntry() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async ({
      weekStart,
      entry,
    }: {
      weekStart: string;
      entry: CreateMealPlanEntryInput;
    }): Promise<MealPlanEntry> => {
      const dbAny = db as any;

      const mealPlanId = await getOrCreateMealPlanId(
        db, requireFamilyId(family), weekStart,
      );

      // Create entry
      const { data, error } = await dbAny
        .from("meal_plan_entries")
        .insert({
          meal_plan_id: mealPlanId,
          ...entry,
        })
        .select()
        .single();

      if (error) throw error;
      return data as MealPlanEntry;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: mealPlanQueryKeys.week(requireFamilyId(family), variables.weekStart),
      });
    },
  });
}

/**
 * Copy the week before into `weekStart`'s free slots (lib/meal-plan.ts
 * copiedWeek). Both weeks are read here rather than taken from the page, so a
 * meal another screen has just planned is not doubled. One insert: all of
 * them arrive, or none. Resolves to the new meals' ids, and how many meals
 * the week before had.
 */
export function useCopyWeekBefore() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async ({ weekStart }: { weekStart: string }): Promise<{ ids: string[]; before: number }> => {
      const familyId = requireFamilyId(family);
      const { data, error } = await db
        .from("meal_plan_entries")
        .select("date, meal_type, recipe_id, note, servings, attendees, recipe:recipes(title), meal_plan:meal_plans!inner(family_id)")
        .eq("meal_plan.family_id", familyId)
        .gte("date", shiftDay(weekStart, -7))
        .lte("date", shiftDay(weekStart, 6))
        .order("date")
        .order("created_at");
      if (error) throw error;
      const meals = (data ?? []) as unknown as Parameters<typeof copiedWeek>[0];
      const before = meals.filter((meal) => meal.date < weekStart);
      const rows = copiedWeek(before, meals.filter((meal) => meal.date >= weekStart));
      if (rows.length === 0) return { ids: [], before: before.length };

      const mealPlanId = await getOrCreateMealPlanId(db, familyId, weekStart);
      const { data: added, error: insertError } = await db
        .from("meal_plan_entries")
        .insert(rows.map((row) => ({ meal_plan_id: mealPlanId, ...row })))
        .select("id");
      if (insertError) throw insertError;
      return { ids: (added ?? []).map((row) => row.id as string), before: before.length };
    },
    onSettled: (_data, _error, { weekStart }) =>
      queryClient.invalidateQueries({ queryKey: mealPlanQueryKeys.week(requireFamilyId(family), weekStart) }),
  });
}

/** Take back what a copy added: those meals only, into the recycle bin like any other. */
export function useDeleteMealPlanEntries() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async ({ ids }: { ids: string[]; weekStart: string }): Promise<void> => {
      const { error } = await db.from("meal_plan_entries").delete().in("id", ids);
      if (error) throw error;
    },
    onSettled: (_data, _error, { weekStart }) =>
      queryClient.invalidateQueries({ queryKey: mealPlanQueryKeys.week(requireFamilyId(family), weekStart) }),
  });
}

/**
 * Change a planned meal: its dish, servings, people, note, and its day and
 * meal. A new day in another week moves the entry into that week's plan row,
 * as a drag does, so the row's key and the entry's date never disagree.
 */
export function useUpdateMealPlanEntry() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  const { weekStartsOn } = useWeekStart();

  return useMutation({
    mutationFn: async ({
      update,
    }: {
      weekStart: string;
      update: UpdateMealPlanEntryInput;
    }): Promise<MealPlanEntry> => {
      const { id, ...updates } = update;
      const row: TableUpdate<"meal_plan_entries"> = { ...updates };
      if (updates.date) {
        row.meal_plan_id = await getOrCreateMealPlanId(
          db, requireFamilyId(family), getWeekStart(dayAsDate(updates.date), weekStartsOn),
        );
      }

      const { data, error } = await db
        .from("meal_plan_entries")
        .update(row)
        .eq("id", id)
        .select()
        .single();

      if (error) throw error;
      return data as unknown as MealPlanEntry;
    },
    onSuccess: (_, variables) => {
      const familyId = requireFamilyId(family);
      queryClient.invalidateQueries({ queryKey: mealPlanQueryKeys.week(familyId, variables.weekStart) });
      if (variables.update.date) {
        queryClient.invalidateQueries({
          queryKey: mealPlanQueryKeys.week(familyId, getWeekStart(dayAsDate(variables.update.date), weekStartsOn)),
        });
      }
    },
  });
}

// Reschedule entry to a different day/meal type
export function useRescheduleMealPlanEntry() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  // Dragging a meal into another week has to land in the week the household
  // actually sees, so the destination plan is keyed the same way the grid is.
  const { weekStartsOn } = useWeekStart();

  return useMutation({
    mutationFn: async ({
      entryId,
      newDate,
      newMealType,
      currentWeekStart,
    }: {
      entryId: string;
      newDate: string;
      newMealType?: MealType;
      currentWeekStart: string;
    }): Promise<MealPlanEntry> => {
      const dbAny = db as any;

      // Get the new week start for the target date
      const newWeekStart = getWeekStart(dayAsDate(newDate), weekStartsOn);

      // Check if moving to a different week
      if (newWeekStart !== currentWeekStart) {
        const newMealPlanId = await getOrCreateMealPlanId(
          db, requireFamilyId(family), newWeekStart,
        );

        // Update the entry with new meal_plan_id
        const updates: Record<string, unknown> = {
          meal_plan_id: newMealPlanId,
          date: newDate,
        };
        if (newMealType) {
          updates.meal_type = newMealType;
        }

        const { data, error } = await dbAny
          .from("meal_plan_entries")
          .update(updates)
          .eq("id", entryId)
          .select()
          .single();

        if (error) throw error;
        return data as MealPlanEntry;
      }

      // Same week, just update date and optionally meal_type
      const updates: Record<string, unknown> = { date: newDate };
      if (newMealType) {
        updates.meal_type = newMealType;
      }

      const { data, error } = await dbAny
        .from("meal_plan_entries")
        .update(updates)
        .eq("id", entryId)
        .select()
        .single();

      if (error) throw error;
      return data as MealPlanEntry;
    },
    onSuccess: (_, variables) => {
      // Invalidate current week
      queryClient.invalidateQueries({
        queryKey: mealPlanQueryKeys.week(requireFamilyId(family), variables.currentWeekStart),
      });
      // Invalidate target week if different
      const newWeekStart = getWeekStart(dayAsDate(variables.newDate), weekStartsOn);
      if (newWeekStart !== variables.currentWeekStart) {
        queryClient.invalidateQueries({
          queryKey: mealPlanQueryKeys.week(requireFamilyId(family), newWeekStart),
        });
      }
    },
  });
}

// Delete meal plan entry
export function useDeleteMealPlanEntry() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family } = useFamilyStore();

  return useMutation({
    mutationFn: async ({
      entryId,
    }: {
      entryId: string;
      weekStart: string;
    }): Promise<void> => {
       
      const { error } = await db
        .from("meal_plan_entries")
        .delete()
        .eq("id", entryId);

      if (error) throw error;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: mealPlanQueryKeys.week(requireFamilyId(family), variables.weekStart),
      });
    },
  });
}

/**
 * The week's meals with their recipes' ingredients, for "Für die Woche
 * einkaufen". Read when the sheet opens, by the week's dates (as
 * `useMealPlan` reads, and for the same reason).
 */
/**
 * The day of one planned meal, for a link to it (Home's rows) when it is not
 * in the week /meals opens on: Home's "today" is the device's, /meals' the
 * family's, and around midnight at a week's end they differ.
 */
export function useMealEntryDate(id: string | null, enabled: boolean) {
  const db = createClient();
  const { family } = useFamilyStore();
  return useQuery({
    queryKey: [...mealPlanQueryKeys.all(family?.id ?? ""), "entry-date", id],
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await db
        .from("meal_plan_entries")
        .select("date, meal_plan:meal_plans!inner(family_id)")
        .eq("id", id ?? "")
        .eq("meal_plan.family_id", requireFamilyId(family))
        .maybeSingle();
      if (error) throw error;
      return data?.date ?? null;
    },
    enabled: enabled && !!id && !!family?.id,
  });
}

export function useWeekShoppingEntries(weekStart: string, enabled: boolean) {
  const db = createClient();
  const { family } = useFamilyStore();

  return useQuery({
    queryKey: [...mealPlanQueryKeys.week(family?.id ?? "", weekStart), "shopping"],
    queryFn: async (): Promise<WeekShoppingEntry[]> => {
      const weekDates = getWeekDates(weekStart);
      const { data, error } = await db
        .from("meal_plan_entries")
        .select(
          `
          id,
          date,
          meal_type,
          servings,
          recipe:recipes(
            id,
            title,
            servings,
            ingredients:recipe_ingredients(id, name, quantity, unit, notes, category, sort_order)
          ),
          meal_plan:meal_plans!inner(family_id)
        `
        )
        .eq("meal_plan.family_id", requireFamilyId(family))
        .gte("date", weekDates[0])
        .lte("date", weekDates[6])
        .not("recipe_id", "is", null)
        .order("date")
        .order("meal_type");
      if (error) throw error;
      // A meal whose recipe is in the recycle bin has no recipe to shop
      // for: the hidden recipe comes back empty, and the row was blank.
      return ((data ?? []) as unknown as WeekShoppingEntry[]).filter((entry) => entry.recipe).map((entry) => ({
        ...entry,
        recipe: entry.recipe
          ? {
              ...entry.recipe,
              ingredients: [...(entry.recipe.ingredients ?? [])].sort(
                (a, b) => ((a as { sort_order?: number }).sort_order ?? 0) - ((b as { sort_order?: number }).sort_order ?? 0),
              ),
            }
          : null,
      }));
    },
    enabled: enabled && !!family?.id && !!weekStart,
    staleTime: 0,
  });
}

/**
 * Put the chosen meals' ingredients on the shopping list, each meal scaled
 * to its planned servings and rounded for buying as a single recipe is
 * (lib/meal-plan.ts weekShoppingRows), merged into what is already there.
 * Resolves to how many items on the list the add touched: 0 means nothing
 * was added, and the page says so.
 */
export function useAddMealsToShoppingList() {
  const db = createClient();
  const queryClient = useQueryClient();
  const { family, device } = useFamilyStore();

  return useMutation({
    mutationFn: async ({ entries }: { entries: WeekShoppingEntry[] }): Promise<number> => {
      const rows = weekShoppingRows(entries);
      if (rows.length === 0) return 0;

      const catalogMatches = await matchCatalogForList(requireFamilyId(family), rows.map((row) => row.name));
      const shoppingItems = rows.map((row) => {
        const catalogMatch = catalogMatches[row.name.toLowerCase().trim()];
        return {
          family_id: requireFamilyId(family),
          name: row.name,
          quantity: row.quantity,
          unit: row.unit,
          notes: row.notes,
          category: catalogMatch?.category || row.category || "sonstiges",
          image_url: catalogMatch?.thumbnail_url || catalogMatch?.image_url || null,
          catalog_item_id: catalogMatch?.id || null,
          recipe_id: row.recipe_id,
          source_device_id: device?.id || null,
        };
      });

      // Merged into what is already on the list (unticked), not inserted next
      // to it: milk for two recipes, or a recipe added twice, stays one milk
      // with the amounts added up — the rules the assistants' adds follow.
      const { outcomes } = await addOrMergeShoppingItems(requireFamilyId(family), shoppingItems, shoppingStore(db));
      return itemsTouched(outcomes);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.shoppingItems(requireFamilyId(family)),
      });
      queryClient.invalidateQueries({
        queryKey: recipeQueryKeys.openShopping(requireFamilyId(family)),
      });
    },
  });
}
