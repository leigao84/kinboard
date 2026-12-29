import { test, expect } from "@playwright/test";
import {
  inMealOrder,
  addDayFor,
  alreadyOnList,
  copiedWeek,
  itemsTouched,
  mealEditPatch,
  plannedServings,
  recipeInBin,
  dropSlot,
  mealName,
  mealNote,
  mealPeople,
  normaliseAttendees,
  peopleLabel,
  preselectForShopping,
  shiftDay,
  suggestedMealType,
  weekShoppingRows,
  type WeekShoppingEntry,
} from "../src/lib/meal-plan";
import { ingredientAmount, scaleFactor } from "../src/lib/recipe-amount";
import { addOrMergeShoppingItems, type ShoppingStore } from "../src/lib/shopping-add";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The meal plan's rules (lib/meal-plan.ts), each from a finding of the page
 * audit (9 Dec 2026, family "audit-meals", KW 50 = 7–13 Dec, a Wednesday):
 *
 * - "Mahlzeit hinzufügen" in KW 51 opened "Mi., 9. Dez. – Abendessen": the
 *   add planned into this week while the screen showed the next.
 * - A meal dropped onto a slot that already had one stayed where it was.
 * - Pfannkuchen planned for 2 (the recipe serves 3) showed 250 g Mehl and put
 *   170 g on the list.
 * - "Für die Woche einkaufen" wrote "Mehl 666.67 g", "Rotkohl 2.33 Glas" and
 *   "Für 1 Rezept" in place of every ingredient note, and started with
 *   Monday's and Tuesday's meals as if they were still to be bought.
 */

const KW50 = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
const KW51 = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
const TODAY = "2026-12-09";

test.describe("the week before, copied", () => {
  const meal = (date: string, meal_type: string, over: object = {}) => ({
    date, meal_type, recipe_id: "r1", recipe: { title: "Pizza" }, note: null, servings: 4, attendees: null, ...over,
  });
  test("each meal lands on the same weekday, with its dish, servings and people", () => {
    const named = meal("2026-12-13", "lunch", { recipe_id: null, recipe: null, note: "Essen bei Oma", servings: null, attendees: ["p1"] });
    expect(copiedWeek([meal("2026-12-11", "dinner"), named], [])).toEqual([
      { date: "2026-12-18", meal_type: "dinner", recipe_id: "r1", note: null, servings: 4, attendees: null },
      { date: "2026-12-20", meal_type: "lunch", recipe_id: null, note: "Essen bei Oma", servings: null, attendees: ["p1"] },
    ]);
  });
  test("a planned slot keeps its meal, so a second copy adds nothing", () => {
    // Two dishes in one slot come over together.
    const before = [meal("2026-12-07", "dinner"), meal("2026-12-08", "dinner"), meal("2026-12-08", "dinner", { recipe_id: "r2" })];
    const first = copiedWeek(before, [meal("2026-12-14", "dinner"), meal("2026-12-15", "lunch")]);
    expect(first.map((m) => [m.date, m.recipe_id])).toEqual([["2026-12-15", "r1"], ["2026-12-15", "r2"]]);
    expect(copiedWeek(before, [meal("2026-12-14", "dinner"), ...first])).toEqual([]);
  });
  test("a recipe in the recycle bin, and a meal without a dish, stay behind", () => {
    expect(copiedWeek([meal("2026-12-07", "dinner", { recipe: null }), meal("2026-12-07", "lunch", { recipe_id: null, recipe: null })], [])).toEqual([]);
  });
});

test.describe("which day an add lands on", () => {
  test("this week: today", () => {
    expect(addDayFor(KW50, TODAY)).toBe(TODAY);
  });
  test("another week: that week's first day, not today", () => {
    expect(addDayFor(KW51, TODAY)).toBe("2026-12-14");
    // Last week too.
    expect(addDayFor(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"], TODAY)).toBe("2026-11-30");
  });
  test("a Sunday-start week holds its Sunday", () => {
    const sundayWeek = ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"];
    expect(addDayFor(sundayWeek, TODAY)).toBe(TODAY);
    expect(addDayFor(sundayWeek, "2026-12-13")).toBe("2026-12-06");
  });
  test("a day's + suggests the first meal not yet planned", () => {
    expect(suggestedMealType([])).toBe("breakfast");
    expect(suggestedMealType([{ meal_type: "breakfast" }])).toBe("lunch");
    expect(suggestedMealType([{ meal_type: "breakfast" }, { meal_type: "lunch" }])).toBe("dinner");
    expect(suggestedMealType([{ meal_type: "breakfast" }, { meal_type: "lunch" }, { meal_type: "dinner" }])).toBe("dinner");
  });
});

test.describe("moving by a day", () => {
  test("Sunday's 'auf morgen' is Monday, across a month and a year", () => {
    expect(shiftDay("2026-12-13", 1)).toBe("2026-12-14");
    expect(shiftDay("2026-11-30", 1)).toBe("2026-12-01");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    // Over both clock changes: a calendar day, not 24 hours.
    expect(shiftDay("2026-03-28", 1)).toBe("2026-03-29");
    expect(shiftDay("2026-10-24", 1)).toBe("2026-10-25");
  });
});

test.describe("where a drop lands", () => {
  const entries = [{ id: "5e0000ee-0000-4000-8000-000000000001", date: "2026-12-10", meal_type: "lunch" }];
  test("an empty slot", () => {
    expect(dropSlot("2026-12-10_snack", entries)).toEqual({ date: "2026-12-10", mealType: "snack" });
  });
  test("a meal card: that card's slot (it did nothing)", () => {
    expect(dropSlot("5e0000ee-0000-4000-8000-000000000001", entries)).toEqual({ date: "2026-12-10", mealType: "lunch" });
  });
  test("anything else: nowhere", () => {
    expect(dropSlot("5e0000ee-0000-4000-8000-000000000099", entries)).toBeNull();
    expect(dropSlot("2026-12-10_brunch", entries)).toBeNull();
    expect(dropSlot("today_lunch", entries)).toBeNull();
  });
});

test.describe("a meal's name and note", () => {
  test("a recipe meal is its recipe, and its note is a note", () => {
    const e = { recipe_id: "r", recipe: { title: "Pfannkuchen" }, note: "mit Apfelmus" };
    expect(mealName(e)).toBe("Pfannkuchen");
    expect(mealNote(e)).toBe("mit Apfelmus");
  });
  test("a free-text meal is a meal with just a name, and no note", () => {
    const e = { recipe_id: null, recipe: null, note: "Lena: Schulessen" };
    expect(mealName(e)).toBe("Lena: Schulessen");
    expect(mealNote(e)).toBeNull();
  });
  test("nothing to call it: null, for the page to say so", () => {
    expect(mealName({ recipe: null, note: "  " })).toBeNull();
  });
  test("a meal whose recipe is in the bin says its note once: as its name, not again underneath", () => {
    // RLS hides a binned recipe, so the embed is null while recipe_id stays.
    const e = { recipe_id: "r", recipe: null, note: "mit Apfelmus" };
    expect(recipeInBin(e)).toBe(true);
    expect(mealName(e)).toBe("mit Apfelmus");
    expect(mealNote(e)).toBeNull();
    // Restored: the recipe is back, and the note is a note again.
    const restored = { ...e, recipe: { title: "Pfannkuchen" } };
    expect(recipeInBin(restored)).toBe(false);
    expect([mealName(restored), mealNote(restored)]).toEqual(["Pfannkuchen", "mit Apfelmus"]);
  });
});

test.describe("saving a planned meal", () => {
  const base = { recipeId: null, recipeChanged: false, name: "", note: "", servings: 4, attendees: null, attendeesChanged: false };
  test("a recipe in the bin keeps its link and its servings, so a restore brings it back", () => {
    const entry = { recipe_id: "muffins", recipe: null };
    const patch = mealEditPatch({ ...base, entry, note: "mit Apfelmus" });
    expect(patch).toEqual({ recipe_id: "muffins", note: "mit Apfelmus" });
    expect("servings" in patch).toBe(false);
  });
  test("…and stays saveable without a note", () => {
    expect(mealEditPatch({ ...base, entry: { recipe_id: "muffins", recipe: null } })).toEqual({ recipe_id: "muffins", note: null });
  });
  test("a recipe picked in its place, or cleared to a name, does replace it", () => {
    const entry = { recipe_id: "muffins", recipe: null };
    expect(mealEditPatch({ ...base, entry, recipeChanged: true, recipeId: "kuchen" })).toMatchObject({ recipe_id: "kuchen", servings: 4 });
    expect(mealEditPatch({ ...base, entry, recipeChanged: true, name: "Reste" })).toEqual({ recipe_id: null, note: "Reste", servings: null });
  });
  test("für wen is written only when the chips were touched: a person in the bin never makes it everyone", () => {
    const entry = { recipe_id: null, recipe: null };
    // Lena is in the bin, so the sheet's chips showed nobody chosen (null).
    expect("attendees" in mealEditPatch({ ...base, entry, name: "Schulessen" })).toBe(false);
    expect(mealEditPatch({ ...base, entry, name: "Schulessen", attendees: ["mama"], attendeesChanged: true }).attendees).toEqual(["mama"]);
  });
});

test.describe("für wen", () => {
  const people = [{ id: "mama", name: "Mama" }, { id: "papa", name: "Papa" }, { id: "lena", name: "Lena" }, { id: "max", name: "Max" }];
  const ids = people.map((p) => p.id);
  test("everyone, or no one ticked, is written as null", () => {
    expect(normaliseAttendees(ids, ids)).toBeNull();
    expect(normaliseAttendees([], ids)).toBeNull();
    expect(normaliseAttendees(["max", "lena", "mama", "papa"], ids)).toBeNull();
  });
  test("some people, in the family's order, without strangers or repeats", () => {
    expect(normaliseAttendees(["max", "mama", "max", "gone"], ids)).toEqual(["mama", "max"]);
  });
  test("the card's people and the wall's words", () => {
    expect(mealPeople(null, people)).toEqual([]);
    expect(mealPeople(ids, people)).toEqual([]);
    expect(peopleLabel(mealPeople(["max", "mama"], people))).toBe("Mama + Max");
    expect(peopleLabel(mealPeople(["lena"], people))).toBe("Lena");
  });
  test("a 12-muffin recipe for a family of 4 is planned as 12 muffins", () => {
    // For everyone: the recipe's own servings, as the assistants plan it.
    const muffins = { recipeServings: 12, servings: null, servingsTouched: false, familySize: 4 };
    expect(plannedServings({ ...muffins, attendees: null })).toBe(12);
    // For some of the family: the head count.
    expect(plannedServings({ ...muffins, attendees: ["mama", "max"] })).toBe(2);
    // Set by hand: kept, whoever it is for.
    expect(plannedServings({ ...muffins, attendees: ["mama"], servings: 24, servingsTouched: true })).toBe(24);
    expect(plannedServings({ ...muffins, attendees: null, servings: 24, servingsTouched: true })).toBe(24);
    // A recipe that names no servings: the family.
    expect(plannedServings({ ...muffins, recipeServings: null, attendees: null })).toBe(4);
  });
});

const PFANNKUCHEN = {
  id: "pfannkuchen",
  title: "Pfannkuchen",
  servings: 3,
  ingredients: [
    { id: "i1", name: "Mehl", quantity: 250, unit: "g", notes: null, category: null },
    { id: "i2", name: "Milch", quantity: 0.5, unit: "L", notes: null, category: null },
    { id: "i3", name: "Eier", quantity: 3, unit: null, notes: null, category: null },
    { id: "i4", name: "Zucker", quantity: 0.333333, unit: "EL", notes: null, category: null },
  ],
};
const BOLOGNESE = {
  id: "bolognese",
  title: "Spaghetti Bolognese",
  servings: 4,
  ingredients: [
    { id: "b1", name: "Rotwein", quantity: 125, unit: "ml", notes: "trocken", category: null },
    { id: "b2", name: "Passierte Tomaten", quantity: 1, unit: "Packung", notes: "500 g", category: null },
    { id: "b3", name: "Milch", quantity: 0.333, unit: "L", notes: null, category: null },
  ],
};
const ROTKOHL = {
  id: "braten",
  title: "Sonntagsbraten",
  servings: 6,
  ingredients: [{ id: "k1", name: "Rotkohl", quantity: 1, unit: "Glas", notes: null, category: null }],
};
const BUTTERBROT = { id: "butterbrot", title: "Butterbrot", servings: null, ingredients: [] };

const meal = (id: string, date: string, meal_type: string, servings: number | null, recipe: WeekShoppingEntry["recipe"]): WeekShoppingEntry =>
  ({ id, date, meal_type, servings, recipe });

test.describe("scaling to the planned servings", () => {
  test("Pfannkuchen planned for 2 lists what 2 portions need", () => {
    const f = scaleFactor(PFANNKUCHEN.servings, 2);
    const shown = PFANNKUCHEN.ingredients.map((ing) => ingredientAmount(ing, f, "de-DE"));
    expect(shown).toEqual(["170 g", "0,35 L", "2", "¼ EL"]);
  });
  test("at the recipe's own servings, as the recipe page shows it", () => {
    const shown = PFANNKUCHEN.ingredients.map((ing) => ingredientAmount(ing, scaleFactor(3, 3), "de-DE"));
    expect(shown).toEqual(["250 g", "0,5 L", "3", "⅓ EL"]);
  });
  test("a unit without an amount stays, nothing stays nothing", () => {
    expect(ingredientAmount({ quantity: null, unit: "Prise" }, 2, "de-DE")).toBe("Prise");
    expect(ingredientAmount({ quantity: null, unit: null }, 2, "de-DE")).toBe("");
  });
});

test.describe("Für die Woche einkaufen", () => {
  const week = [
    meal("mon", "2026-12-07", "dinner", 4, BOLOGNESE),
    meal("tue", "2026-12-08", "lunch", null, BUTTERBROT),
    meal("wed-b", TODAY, "breakfast", 2, PFANNKUCHEN),
    meal("wed-l", TODAY, "lunch", null, BUTTERBROT),
    meal("wed-n", TODAY, "dinner", null, null),
    meal("sun", "2026-12-13", "dinner", 14, ROTKOHL),
  ];

  test("starts with the meals from today on that have something to buy", () => {
    expect([...preselectForShopping(week, TODAY)].sort()).toEqual(["sun", "wed-b"]);
  });

  test("the same rounding as a single recipe, the notes and the recipe kept", () => {
    const rows = weekShoppingRows([week[0], week[2], week[5]]);
    const line = (name: string) => rows.filter((r) => r.name === name).map((r) => `${r.quantity} ${r.unit ?? ""}`.trim());
    expect(line("Mehl")).toEqual(["170 g"]); // was 666.67 g for the week
    expect(line("Zucker")).toEqual(["0.25 EL"]);
    expect(line("Eier")).toEqual(["2"]);
    expect(line("Rotkohl")).toEqual(["3 Glas"]); // was 2.33 Glas
    expect(line("Passierte Tomaten")).toEqual(["1 Packung"]);
    expect(rows.find((r) => r.name === "Rotwein")).toMatchObject({ quantity: 125, notes: "trocken", recipe_id: "bolognese" });
    expect(rows.find((r) => r.name === "Passierte Tomaten")?.notes).toBe("500 g");
    expect(rows.every((r) => r.recipe_id)).toBe(true);
    expect(rows.some((r) => /Rezept/.test(r.notes ?? ""))).toBe(false);
  });

  test("the week is listed in the order it is eaten, not the alphabet's", () => {
    // PostgREST orders meal_type alphabetically: Abendessen before Mittagessen.
    const day = [
      { id: "d", date: "2026-12-09", meal_type: "dinner" },
      { id: "b", date: "2026-12-09", meal_type: "breakfast" },
      { id: "l", date: "2026-12-09", meal_type: "lunch" },
      { id: "x", date: "2026-12-08", meal_type: "snack" },
    ];
    expect(inMealOrder(day).map((e) => e.id)).toEqual(["x", "b", "l", "d"]);
  });

  test("nothing to buy is no rows", () => {
    expect(weekShoppingRows([week[1], week[4]])).toEqual([]);
  });

  test("the week is rounded once: two meals of 1.25 packs are 3, not 2 + 2", () => {
    const dish = (id: string, name: string, unit: string | null) => ({
      id, title: id, servings: 4,
      ingredients: [{ id: `${id}-1`, name, quantity: 1, unit, notes: null, category: null }],
    });
    // Five servings of a recipe for four, twice.
    const rows = weekShoppingRows([
      meal("a", TODAY, "lunch", 5, dish("r1", "Tomaten", "Dose")),
      meal("b", TODAY, "dinner", 5, dish("r2", "Tomate", "Dose")),
      // Another unit is another amount.
      meal("c", "2026-12-10", "dinner", 5, dish("r3", "Tomaten", "g")),
    ]);
    expect(rows.map((r) => [r.name, r.quantity, r.unit, r.recipe_id])).toEqual([["Tomaten", 3, "Dose", "r1"], ["Tomaten", 1.3, "g", "r3"]]);
  });

  test("two meals' flour is one item on the list, its note kept", async () => {
    const inserted: Record<string, unknown>[] = [];
    let n = 0;
    const store: ShoppingStore = {
      openItems: async () => [],
      insert: async (_f, rows) => { inserted.push(...rows); return rows.map(() => `new-${++n}`); },
      update: async () => {},
    };
    const rows = weekShoppingRows([meal("a", TODAY, "breakfast", 2, PFANNKUCHEN), meal("b", "2026-12-10", "breakfast", 2, PFANNKUCHEN), week[0]]);
    const { outcomes } = await addOrMergeShoppingItems("family", rows.map((r) => ({ ...r })), store);
    const mehl = inserted.filter((r) => r.name === "Mehl");
    expect(mehl).toHaveLength(1);
    expect(mehl[0]).toMatchObject({ quantity: 340, unit: "g" });
    // Milk from Pfannkuchen twice and Bolognese once is one milk.
    expect(inserted.filter((r) => r.name === "Milch")).toHaveLength(1);
    expect(inserted.find((r) => r.name === "Rotwein")).toMatchObject({ notes: "trocken" });
    // What the toast counts: the items on the list now.
    expect(itemsTouched(outcomes)).toBe(inserted.length);
  });

  test("flour already on the list is added to, and counted", async () => {
    const updates: { id: string; patch: Record<string, unknown> }[] = [];
    const inserted: Record<string, unknown>[] = [];
    let n = 0;
    const store: ShoppingStore = {
      openItems: async () => [{ id: "mehl-on-list", name: "Mehl", quantity: 200, unit: "g", notes: null, checked: false }],
      insert: async (_f, rows) => { inserted.push(...rows); return rows.map(() => `new-${++n}`); },
      update: async (_f, id, patch) => { updates.push({ id, patch: { ...patch } }); },
    };
    const rows = weekShoppingRows([meal("a", TODAY, "breakfast", 2, PFANNKUCHEN)]);
    const { outcomes } = await addOrMergeShoppingItems("family", rows.map((r) => ({ ...r })), store);
    expect(updates).toEqual([{ id: "mehl-on-list", patch: expect.objectContaining({ quantity: 370, unit: "g" }) }]);
    expect(inserted.some((r) => r.name === "Mehl")).toBe(false);
    // Milch, Eier, Zucker new, Mehl merged: four items touched, one of them old.
    expect(itemsTouched(outcomes)).toBe(inserted.length + 1);
  });

  test("the page's toast counts with itemsTouched, not the rows it sent", () => {
    // The hook returned rows.length before; a merge then read as "added".
    const hook = readFileSync(join(__dirname, "..", "src", "hooks", "use-meal-planner.ts"), "utf8");
    const body = hook.slice(hook.indexOf("export function useAddMealsToShoppingList"));
    const fn = body.slice(0, body.indexOf("\n}\n"));
    expect(fn).toContain("return itemsTouched(outcomes);");
    expect(fn).not.toMatch(/return\s+(shoppingItems|rows)\.length/);
  });

  test("a meal whose every ingredient is on the list says so", () => {
    const entry = meal("a", TODAY, "breakfast", 2, PFANNKUCHEN);
    const open = PFANNKUCHEN.ingredients.map((ing, i) => ({ id: `i${i}`, name: ing.name, quantity: null, unit: null, checked: false }));
    expect(alreadyOnList(entry, open)).toBe(true);
    expect(alreadyOnList(entry, open.slice(1))).toBe(false);
    expect(alreadyOnList(entry, [])).toBe(false);
  });
});
