/**
 * The recipe form's values and what a save has to write, without React, so
 * the "an unchanged save writes nothing" rule can be tested.
 *
 * A save compares the form as it is now with the form as it was filled from
 * the stored recipe, field by field, and sends only the fields the user
 * changed. Comparing re-read form values with stored values instead turned a
 * stored 0 minutes into "" and back into NULL, trimmed an untouched
 * description, and rewrote the total time on every save.
 */
import { parseInstructions } from "@/lib/recipe-instructions";
import { linesFromRows, planIngredientSave, type EditorLine, type IngredientRow, type IngredientSavePlan } from "@/lib/recipe-ingredient-line";
import type { RecipeInstruction, RecipeWithIngredients } from "@/types/database";

export type Difficulty = "einfach" | "mittel" | "schwer";

/** What the form holds. Strings for the number fields: empty means "not given". */
export interface RecipeFormValues {
  title: string;
  description: string;
  imageUrl: string | null;
  servings: string;
  prepTime: string;
  cookTime: string;
  difficulty: Difficulty | null;
  tags: string[];
  ingredients: (EditorLine & { key: string })[];
  /** A step keeps its picture: the old form saved text only, and the pictures were gone. */
  steps: { key: string; text: string; image_url?: string }[];
}

let keySeq = 0;
export const newKey = () => `k${++keySeq}`;

export function emptyRecipeForm(): RecipeFormValues {
  return {
    title: "",
    description: "",
    imageUrl: null,
    servings: "",
    prepTime: "",
    cookTime: "",
    difficulty: null,
    tags: [],
    ingredients: [{ key: newKey(), line: "", group: null }],
    steps: [{ key: newKey(), text: "" }],
  };
}

/** Servings: a whole positive number, or null for empty or nonsense. */
export function wholeNumber(value: string): number | null {
  const n = parseInt(value.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Minutes: a whole number from 0 up ("no cooking" is 0, and an import writes it), or null for empty. */
export function minutes(value: string): number | null {
  if (!/^\s*\d+\s*$/.test(value)) return null;
  return parseInt(value.trim(), 10);
}

export function stepsFromForm(steps: RecipeFormValues["steps"]): RecipeInstruction[] {
  return steps
    .map((s) => ({ text: s.text.trim(), image_url: s.image_url }))
    .filter((s) => s.text)
    .map((s, i) => (s.image_url ? { step: i + 1, text: s.text, image_url: s.image_url } : { step: i + 1, text: s.text }));
}

const numberField = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));

export function formFromRecipe(recipe: RecipeWithIngredients, locale: string | undefined): RecipeFormValues {
  const lines = linesFromRows(recipe.ingredients ?? [], locale).map((l) => ({ ...l, key: newKey() }));
  const steps = parseInstructions(recipe.instructions).map((s) => ({ key: newKey(), text: s.text, image_url: s.image_url }));
  return {
    title: recipe.title ?? "",
    description: recipe.description ?? "",
    imageUrl: recipe.image_url ?? null,
    // Empty stays empty: the old form made "no servings" 4 and "no difficulty" Mittel.
    servings: recipe.servings ? String(recipe.servings) : "",
    // 0 minutes is a value ("no cooking"), not "not given".
    prepTime: numberField(recipe.prep_time_minutes),
    cookTime: numberField(recipe.cook_time_minutes),
    difficulty: (recipe.difficulty as Difficulty | null) ?? null,
    tags: (recipe.tags ?? []).map((tag) => tag.name),
    ingredients: lines.length > 0 ? lines : [{ key: newKey(), line: "", group: null }],
    steps: steps.length > 0 ? steps : [{ key: newKey(), text: "" }],
  };
}

export interface RecipeEditPatch {
  title?: string;
  description?: string | null;
  image_url?: string | null;
  servings?: number | null;
  prep_time_minutes?: number | null;
  cook_time_minutes?: number | null;
  total_time_minutes?: number | null;
  difficulty?: Difficulty | null;
  instructions?: RecipeInstruction[];
  ingredientPlan?: IngredientSavePlan;
  tags?: string[];
}

/** The total time a new prep and cook time make, or nothing when it stays as stored. */
function followingTotal(recipe: RecipeWithIngredients, prep: number | null, cook: number | null): Pick<RecipeEditPatch, "total_time_minutes"> {
  const storedSum = (recipe.prep_time_minutes ?? 0) + (recipe.cook_time_minutes ?? 0);
  if ((recipe.total_time_minutes ?? 0) !== storedSum) return {};
  const total = prep === null && cook === null ? null : (prep ?? 0) + (cook ?? 0);
  return total === (recipe.total_time_minutes ?? null) ? {} : { total_time_minutes: total };
}

/**
 * What a save has to send: only the fields the user changed since the form
 * was filled (`before`) from `recipe` -- the recipe as it was then, not as it
 * is by now, or a row somebody else added meanwhile reads as one the user
 * deleted. mergeRecipeEdit brings the two together. A save that changes nothing sends nothing, so the
 * row (and its updated_at) stays exactly as it was.
 *
 * The total time has no field of its own. It follows prep and cook only when
 * it was their sum; a total that says more (an overnight rest) is kept.
 */
export function recipeChanges(
  recipe: RecipeWithIngredients,
  before: RecipeFormValues,
  now: RecipeFormValues,
  locale: string | undefined,
): RecipeEditPatch {
  const out: RecipeEditPatch = {};
  if (now.title !== before.title) out.title = now.title.trim();
  if (now.description !== before.description) out.description = now.description.trim() || null;
  if ((now.imageUrl || null) !== (before.imageUrl || null)) out.image_url = now.imageUrl || null;
  if (now.servings !== before.servings) out.servings = wholeNumber(now.servings);

  const prepChanged = now.prepTime !== before.prepTime;
  const cookChanged = now.cookTime !== before.cookTime;
  if (prepChanged) out.prep_time_minutes = minutes(now.prepTime);
  if (cookChanged) out.cook_time_minutes = minutes(now.cookTime);
  if (prepChanged || cookChanged) Object.assign(out, followingTotal(recipe, minutes(now.prepTime), minutes(now.cookTime)));

  if (now.difficulty !== before.difficulty) out.difficulty = now.difficulty;

  const stepsNow = stepsFromForm(now.steps);
  if (JSON.stringify(stepsNow) !== JSON.stringify(stepsFromForm(before.steps))) out.instructions = stepsNow;

  const plan = planIngredientSave(recipe.ingredients ?? [], now.ingredients, locale);
  if (!plan.unchanged) out.ingredientPlan = plan;

  if ([...now.tags].sort().join("\u0000") !== [...before.tags].sort().join("\u0000")) out.tags = now.tags;
  return out;
}

// ── somebody else changed the recipe meanwhile ──────────────────────────────

type Row = RecipeWithIngredients["ingredients"][number];
const LINE = ["name", "quantity", "unit", "notes"] as const;
type LineFields = Pick<IngredientRow, (typeof LINE)[number]>;
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
const sameLine = (a: LineFields, b: LineFields) => LINE.every((k) => same(a[k], b[k]));

const CONFLICT_FIELDS = ["title", "description", "image_url", "servings", "prep_time_minutes", "cook_time_minutes", "difficulty", "instructions"] as const;

/** One thing both changed, differently, with what the recipe holds now. */
export type RecipeConflict =
  | { field: (typeof CONFLICT_FIELDS)[number]; theirs: RecipeWithIngredients[(typeof CONFLICT_FIELDS)[number]] }
  /** `theirs` is null when they removed the ingredient `name`. */
  | { field: "ingredient"; name: string; theirs: LineFields | null };

/** What save_recipe_edit() writes. */
export interface RecipeSave {
  fields: Omit<RecipeEditPatch, "ingredientPlan" | "tags">;
  ingredients: Pick<IngredientSavePlan, "inserts" | "updates" | "deletes">;
  tagsAdd: string[];
  tagsRemove: string[];
}

export const isEmptySave = (save: RecipeSave) =>
  Object.keys(save.fields).length + save.ingredients.inserts.length + save.ingredients.updates.length +
    save.ingredients.deletes.length + save.tagsAdd.length + save.tagsRemove.length === 0;

/**
 * The user's changes (`changes`, made to `base`) as a save on top of
 * `current`, the recipe as it is now. What only one of the two sides changed
 * is kept from that side. What both changed, differently, is a conflict and
 * decided by `prefer`; an ingredient line counts as one thing, because an
 * amount from one side with the unit of the other is neither.
 */
export function mergeRecipeEdit(
  base: RecipeWithIngredients,
  current: RecipeWithIngredients,
  changes: RecipeEditPatch,
  prefer: "mine" | "theirs" = "mine",
): { save: RecipeSave; conflicts: RecipeConflict[] } {
  const conflicts: RecipeConflict[] = [];
  const fields: RecipeSave["fields"] = {};

  const comparable = (field: (typeof CONFLICT_FIELDS)[number], value: unknown) =>
    field === "instructions" ? JSON.stringify(parseInstructions(value as RecipeInstruction[])) : value ?? null;
  for (const field of CONFLICT_FIELDS) {
    if (!(field in changes)) continue;
    const now = comparable(field, current[field]);
    if (now === comparable(field, changes[field])) continue;
    if (now !== comparable(field, base[field])) {
      conflicts.push({ field, theirs: current[field] });
      if (prefer === "theirs") continue;
    }
    (fields as Record<string, unknown>)[field] = changes[field];
  }
  if ("prep_time_minutes" in fields || "cook_time_minutes" in fields) {
    const pick = (key: "prep_time_minutes" | "cook_time_minutes") => (key in fields ? fields[key] : current[key]) ?? null;
    Object.assign(fields, followingTotal(current, pick("prep_time_minutes"), pick("cook_time_minutes")));
  }

  const key = (name: string) => name.trim().toLowerCase();
  const before = new Set((base.tags ?? []).map((tag) => key(tag.name)));
  const wanted = new Set((changes.tags ?? []).map(key));
  return {
    save: {
      fields,
      ingredients: mergeIngredients(base.ingredients ?? [], current.ingredients ?? [], changes.ingredientPlan, prefer, conflicts),
      tagsAdd: (changes.tags ?? []).filter((name) => !before.has(key(name))),
      tagsRemove: changes.tags ? (base.tags ?? []).map((tag) => tag.name).filter((name) => !wanted.has(key(name))) : [],
    },
    conflicts,
  };
}

function mergeIngredients(
  base: Row[],
  current: Row[],
  plan: IngredientSavePlan | undefined,
  prefer: "mine" | "theirs",
  conflicts: RecipeConflict[],
): RecipeSave["ingredients"] {
  const out: RecipeSave["ingredients"] = { inserts: [], updates: [], deletes: [] };
  if (!plan || plan.unchanged) return out;
  const was = new Map(base.map((row) => [row.id, row]));
  const now = new Map(current.map((row) => [row.id, row]));
  const patches = new Map(plan.updates.map((u) => [u.id, u.patch]));
  const deleted = new Set<string>();

  for (const id of plan.deletes) {
    const before = was.get(id);
    const row = now.get(id);
    if (!before || !row) continue;
    if (!sameLine(before, row)) {
      conflicts.push({ field: "ingredient", name: before.name, theirs: row });
      if (prefer === "theirs") continue;
    }
    deleted.add(id);
    out.deletes.push(id);
  }

  // The lines as the user has them, in the user's order.
  type Mine = { id: string | null; row: Omit<IngredientRow, "id"> };
  const mine: (Mine & { at: number })[] = [];
  for (const before of base) {
    const patch = patches.get(before.id);
    const row = now.get(before.id);
    const at = (patch?.sort_order ?? before.sort_order) ?? 0;
    if (deleted.has(before.id)) continue;
    if (row) {
      mine.push({ id: before.id, row, at });
      continue;
    }
    // They removed it. Gone, unless the user changed the line itself.
    if (!patch || !LINE.some((k) => k in patch)) continue;
    conflicts.push({ field: "ingredient", name: before.name, theirs: null });
    if (prefer === "theirs") continue;
    const { name, quantity, unit, notes, group_name, category } = { ...before, ...patch };
    mine.push({ id: null, row: { name, quantity, unit, notes, group_name, category, sort_order: at }, at });
  }
  const theirNew = current.filter((row) => !was.has(row.id));
  // A line that is there already: both added it, or the answer to an earlier try got lost.
  const added = [...theirNew];
  for (const insert of plan.inserts) {
    const twin = added.findIndex((row) => sameLine(row, insert) && same(row.group_name, insert.group_name));
    if (twin >= 0) added.splice(twin, 1);
    else mine.push({ id: null, row: insert, at: insert.sort_order ?? 0 });
  }
  const order: Mine[] = mine.sort((a, b) => a.at - b.at);

  // Their new lines stay behind the line they were put after.
  const stored = [...current].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  stored.forEach((row, i) => {
    if (was.has(row.id)) return;
    let after = -1;
    for (let j = i - 1; j >= 0 && after < 0; j--) after = order.findIndex((o) => o.id === stored[j].id);
    order.splice(after + 1, 0, { id: row.id, row });
  });

  const reordered = plan.inserts.length > 0 || plan.updates.some((u) => "sort_order" in u.patch) || order.some((o) => !o.id);
  order.forEach(({ id, row }, i) => {
    if (!id) {
      out.inserts.push({ ...row, sort_order: i });
      return;
    }
    const patch: Partial<Omit<IngredientRow, "id">> = { ...patches.get(id) };
    delete patch.sort_order;
    const before = was.get(id);
    if (before && LINE.some((k) => k in patch)) {
      if (sameLine(row, { ...before, ...patch })) for (const k of LINE) delete patch[k];
      else if (!sameLine(before, row)) {
        conflicts.push({ field: "ingredient", name: before.name, theirs: row });
        if (prefer === "theirs") for (const k of [...LINE, "category"] as const) delete patch[k];
        // The whole line as the user has it, not only the parts they touched.
        else for (const k of LINE) (patch as Record<string, unknown>)[k] = { ...before, ...patch }[k];
      }
    }
    if (reordered && (row.sort_order ?? null) !== i) patch.sort_order = i;
    if (Object.keys(patch).length > 0) out.updates.push({ id, patch });
  });
  return out;
}
