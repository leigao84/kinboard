import { test, expect } from "@playwright/test";
import { formFromRecipe, isEmptySave, mergeRecipeEdit, minutes, recipeChanges, type RecipeFormValues } from "../src/lib/recipe-edit";
import type { RecipeWithIngredients } from "../src/types/database";

/**
 * The edit page's save: only what the user changed, so loading a recipe and
 * saving it untouched writes nothing (owner answer 2: the row stays identical).
 */

function recipe(overrides: Partial<RecipeWithIngredients> = {}): RecipeWithIngredients {
  return {
    id: "r1",
    family_id: "f1",
    title: "Overnight Oats",
    description: "Zum Frühstück.\n",
    image_url: null,
    source_url: null,
    source_domain: null,
    servings: null,
    prep_time_minutes: 5,
    cook_time_minutes: 0,
    total_time_minutes: 5,
    difficulty: null,
    instructions: [{ step: 1, text: "Alles mischen." }],
    is_favorite: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ingredients: [
      { id: "i1", recipe_id: "r1", name: "Haferflocken", quantity: 50, unit: "g", notes: null, group_name: null, category: null, sort_order: 0 },
    ],
    tags: [],
    ...overrides,
  } as unknown as RecipeWithIngredients;
}

const edit = (r: RecipeWithIngredients, change: (v: RecipeFormValues) => Partial<RecipeFormValues>) => {
  const before = formFromRecipe(r, "de-DE");
  const now = { ...before, ...change(before) };
  return recipeChanges(r, before, now, "de-DE");
};

test("an untouched recipe with a 0 cook time and an untrimmed description writes nothing", () => {
  const r = recipe();
  expect(formFromRecipe(r, "de-DE").cookTime).toBe("0");
  expect(edit(r, () => ({}))).toEqual({});
});

test("an untouched title with surrounding spaces and an empty description write nothing", () => {
  expect(edit(recipe({ title: " Suppe ", description: "" }), () => ({}))).toEqual({});
});

test("a total that was the sum follows prep and cook", () => {
  const r = recipe({ prep_time_minutes: 10, cook_time_minutes: 20, total_time_minutes: 30 });
  expect(edit(r, () => ({ prepTime: "15" }))).toEqual({ prep_time_minutes: 15, total_time_minutes: 35 });
});

test("a total that says more than prep + cook (an overnight rest) is kept", () => {
  const r = recipe({ prep_time_minutes: 20, cook_time_minutes: 240, total_time_minutes: 1440 });
  expect(edit(r, () => ({ prepTime: "25" }))).toEqual({ prep_time_minutes: 25 });
});

test("0 minutes stays 0, and an emptied field is null", () => {
  const r = recipe({ prep_time_minutes: 10, cook_time_minutes: 20, total_time_minutes: 30 });
  expect(edit(r, () => ({ cookTime: "0" }))).toEqual({ cook_time_minutes: 0, total_time_minutes: 10 });
  expect(edit(r, () => ({ cookTime: "" }))).toEqual({ cook_time_minutes: null, total_time_minutes: 10 });
  expect(minutes("0")).toBe(0);
  expect(minutes("")).toBeNull();
});

test("an edited title or description is trimmed; only that field is written", () => {
  const r = recipe();
  expect(edit(r, () => ({ title: "Oats  " }))).toEqual({ title: "Oats" });
  expect(edit(r, () => ({ description: "  " }))).toEqual({ description: null });
});

/**
 * Somebody else saved while this form was open. `base` is the recipe the form
 * was filled from, `current` the recipe as it is now.
 */
test.describe("a recipe changed on another device meanwhile", () => {
  type Row = RecipeWithIngredients["ingredients"][number];
  const row = (id: string, name: string, quantity: number | null, unit: string | null, sort_order: number, more: Partial<Row> = {}) =>
    ({ id, recipe_id: "r1", name, quantity, unit, notes: null, group_name: null, category: null, sort_order, ...more }) as Row;
  const base = recipe({ ingredients: [row("mehl", "Mehl", 500, "g", 0), row("salz", "Salz", 1, "TL", 1)] });
  const merge = (
    current: RecipeWithIngredients,
    change: (v: RecipeFormValues) => Partial<RecipeFormValues>,
    prefer?: "mine" | "theirs",
    from = base,
  ) => mergeRecipeEdit(from, current, edit(from, change), prefer);
  const line = (v: RecipeFormValues, i: number, text: string) => v.ingredients.map((l, n) => (n === i ? { ...l, line: text } : l));
  /** The recipe's lines after a save, in order. */
  const after = (current: RecipeWithIngredients, { save }: ReturnType<typeof merge>) => {
    const rows = current.ingredients
      .filter((r) => !save.ingredients.deletes.includes(r.id))
      .map((r) => ({ ...r, ...save.ingredients.updates.find((u) => u.id === r.id)?.patch }));
    return [...rows, ...save.ingredients.inserts]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((r) => [r.quantity, r.unit, r.name].filter((x) => x !== null).join(" "));
  };

  test("a title-only edit leaves their new and corrected ingredients alone", () => {
    const current = recipe({ ingredients: [row("mehl", "Mehl", 600, "g", 0), row("salz", "Salz", 1, "TL", 1), row("hefe", "Hefe", 1, "Packung", 2)] });
    const result = merge(current, () => ({ title: "Brot" }));
    expect(result.conflicts).toEqual([]);
    expect(result.save).toEqual({ fields: { title: "Brot" }, ingredients: { inserts: [], updates: [], deletes: [] }, tagsAdd: [], tagsRemove: [] });
  });

  test("different lines changed by each: both changes are in", () => {
    const current = recipe({ ingredients: [row("mehl", "Mehl", 600, "g", 0), row("salz", "Salz", 1, "TL", 1)] });
    const result = merge(current, (v) => ({ ingredients: line(v, 1, "2 TL Salz") }));
    expect(result.conflicts).toEqual([]);
    expect(after(current, result)).toEqual(["600 g Mehl", "2 TL Salz"]);
  });

  test("a line added by each: both stay, theirs behind the line they put it after", () => {
    const current = recipe({ ingredients: [row("mehl", "Mehl", 500, "g", 0), row("hefe", "Hefe", 1, "Packung", 1), row("salz", "Salz", 1, "TL", 2)] });
    const result = merge(current, (v) => ({ ingredients: [...v.ingredients, { key: "n", line: "300 ml Wasser", group: null }] }));
    expect(result.conflicts).toEqual([]);
    expect(after(current, result)).toEqual(["500 g Mehl", "1 Packung Hefe", "1 TL Salz", "300 ml Wasser"]);
  });

  test("the same line changed by both is a conflict, whole, whichever is kept", () => {
    // Their unit and this form's amount: "400 kg" is neither's.
    const current = recipe({ ingredients: [row("mehl", "Mehl", 0.6, "kg", 0), row("salz", "Salz", 1, "TL", 1)] });
    const change = (v: RecipeFormValues) => ({ title: "Brot", ingredients: line(v, 0, "400 g Mehl") });
    const mine = merge(current, change, "mine");
    expect(mine.conflicts).toEqual([{ field: "ingredient", name: "Mehl", theirs: expect.objectContaining({ quantity: 0.6, unit: "kg" }) }]);
    expect(after(current, mine)).toEqual(["400 g Mehl", "1 TL Salz"]);
    const theirs = merge(current, change, "theirs");
    expect(after(current, theirs)).toEqual(["0.6 kg Mehl", "1 TL Salz"]);
    // What nobody else touched is saved either way.
    expect(theirs.save.fields).toEqual({ title: "Brot" });
  });

  test("a line removed by one and changed by the other is a conflict in both directions", () => {
    const changed = recipe({ ingredients: [row("mehl", "Mehl", 600, "g", 0), row("salz", "Salz", 1, "TL", 1)] });
    const iRemoved = (v: RecipeFormValues) => ({ ingredients: v.ingredients.slice(1) });
    expect(merge(changed, iRemoved).conflicts).toHaveLength(1);
    expect(after(changed, merge(changed, iRemoved, "theirs"))).toEqual(["600 g Mehl", "1 TL Salz"]);
    expect(after(changed, merge(changed, iRemoved, "mine"))).toEqual(["1 TL Salz"]);

    const removed = recipe({ ingredients: [row("salz", "Salz", 1, "TL", 0)] });
    const iChanged = (v: RecipeFormValues) => ({ ingredients: line(v, 0, "400 g Mehl") });
    expect(merge(removed, iChanged).conflicts).toEqual([{ field: "ingredient", name: "Mehl", theirs: null }]);
    expect(after(removed, merge(removed, iChanged, "mine"))).toEqual(["400 g Mehl", "1 TL Salz"]);
    expect(after(removed, merge(removed, iChanged, "theirs"))).toEqual(["1 TL Salz"]);
  });

  test("a line they removed and nobody changed here stays removed", () => {
    const removed = recipe({ ingredients: [row("salz", "Salz", 1, "TL", 0)] });
    const result = merge(removed, (v) => ({ ingredients: [...v.ingredients, { key: "n", line: "Wasser", group: null }] }));
    expect(result.conflicts).toEqual([]);
    expect(after(removed, result)).toEqual(["1 TL Salz", "Wasser"]);
  });

  test("steps: theirs stay when these were not touched, both changed is a conflict", () => {
    const current = recipe({ ...base, instructions: [{ step: 1, text: "Kneten." }] } as Partial<RecipeWithIngredients>);
    expect(merge(current, () => ({ title: "Brot" })).save.fields).toEqual({ title: "Brot" });
    const both = merge(current, () => ({ steps: [{ key: "s", text: "Backen." }] }));
    expect(both.conflicts).toEqual([{ field: "instructions", theirs: [{ step: 1, text: "Kneten." }] }]);
  });

  test("the same change made twice is no conflict and nothing to write", () => {
    // Also an answer that got lost: the second try finds its own first one.
    const current = recipe({ title: "Brot", ingredients: [...base.ingredients, row("neu", "Hefe", 1, "Packung", 2)] });
    const result = merge(current, (v) => ({ title: "Brot", ingredients: [...v.ingredients, { key: "n", line: "1 Packung Hefe", group: null }] }));
    expect(result.conflicts).toEqual([]);
    expect(isEmptySave(result.save)).toBe(true);
  });

  test("the total follows one side's prep time and the other's cook time", () => {
    const from = recipe({ prep_time_minutes: 10, cook_time_minutes: 20, total_time_minutes: 30 });
    const current = recipe({ prep_time_minutes: 10, cook_time_minutes: 60, total_time_minutes: 70 });
    expect(merge(current, () => ({ prepTime: "15" }), "mine", from).save.fields).toEqual({ prep_time_minutes: 15, total_time_minutes: 75 });
  });

  test("tags: only the ones added or removed here", () => {
    const tag = (name: string) => ({ id: name, name }) as unknown as NonNullable<RecipeWithIngredients["tags"]>[number];
    const from = recipe({ tags: [tag("Schnell"), tag("Vegan")] });
    const current = recipe({ tags: [tag("Schnell"), tag("Vegan"), tag("Grillen")] });
    const { save } = merge(current, () => ({ tags: ["Schnell", "Sommer"] }), "mine", from);
    expect([save.tagsAdd, save.tagsRemove]).toEqual([["Sommer"], ["Vegan"]]);
  });
});
