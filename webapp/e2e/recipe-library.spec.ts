import { test, expect } from "@playwright/test";
import { filterRecipes, findBySource, recipeSourceKey, usedTags, type LibraryRecipe } from "../src/lib/recipe-library";
import { COOKING_KEPT_MS, cookPlannedMeal, emptyCooking, hasProgress, readCooking, toggleIn, writeCooking } from "../src/lib/recipe-cooking";

/**
 * The library's filter, and cooking mode's memory.
 *
 * Search + a tag chip always showed nothing (the search query fetched
 * recipes without their tags, then the tag filter removed every one); the
 * heart moved a recipe to the top of "Neueste" (favouriting wrote
 * updated_at); an unused tag stayed as a chip that showed "Noch keine
 * Rezepte"; and the same Chefkoch recipe could be imported twice.
 */

const veg = { id: "t-veg", name: "Vegetarisch" };
const grill = { id: "t-grill", name: "Grillen" };
const R: LibraryRecipe[] = [
  { id: "1", title: "Pfannkuchen", tags: [veg], created_at: "2026-12-01T10:00:00Z", total_time_minutes: 20 },
  { id: "2", title: "Pfannengemüse mit Halloumi", tags: [], created_at: "2026-12-03T10:00:00Z", total_time_minutes: null },
  { id: "3", title: "Linsensuppe", description: "Mit Pfannenbrot", tags: [veg], is_favorite: true, created_at: "2026-11-20T10:00:00Z", total_time_minutes: 60 },
  { id: "4", title: "Äpfel im Schlafrock", tags: [], is_favorite: true, created_at: "2026-11-25T10:00:00Z", total_time_minutes: 45 },
];
const ids = (list: LibraryRecipe[]) => list.map((r) => r.id);
const all = { query: "", favoritesOnly: false, tagId: null, sort: "recent" as const };

test("search and a tag chip together", () => {
  expect(ids(filterRecipes(R, { ...all, query: "Pfann", tagId: veg.id }))).toEqual(["1", "3"]);
  expect(ids(filterRecipes(R, { ...all, query: "Pfann" }))).toEqual(["2", "1", "3"]);
});

test("one character is not a search yet", () => {
  expect(filterRecipes(R, { ...all, query: "P" }).length).toBe(4);
});

test("search ignores case and accents", () => {
  expect(ids(filterRecipes(R, { ...all, query: "apfel" }))).toEqual(["4"]);
  expect(ids(filterRecipes(R, { ...all, query: "ÄPFEL IM" }))).toEqual(["4"]);
  expect(ids(filterRecipes(R, { ...all, query: "pfannenbrot" }))).toEqual(["3"]); // the description too
  expect(ids(filterRecipes(R, { ...all, query: "vegetarisch" }))).toEqual(["1", "3"]); // and the tags
});

test("search finds a recipe by what is in it, after those named for it", () => {
  const withIngredients = [
    { ...R[0], ingredients: [{ name: "Mehl" }, { name: "Zucchini, geraspelt" }] },
    { ...R[1], ingredients: [{ name: "Halloumi" }] },
    { ...R[2], title: "Zucchinisuppe", ingredients: [{ name: "Zucchini" }] }, // the oldest of them
    { ...R[3], ingredients: null },
  ];
  expect(ids(filterRecipes(withIngredients, { ...all, query: "zucchini" }))).toEqual(["3", "1"]);
  expect(ids(filterRecipes(withIngredients, { ...all, query: "zucchini", sort: "time" }))).toEqual(["3", "1"]);
  expect(ids(filterRecipes(withIngredients, { ...all, query: "zucchini", tagId: grill.id }))).toEqual([]);
});

test("favourites filter the collection; they don't replace it", () => {
  expect(ids(filterRecipes(R, { ...all, favoritesOnly: true }))).toEqual(["4", "3"]);
  expect(R.length).toBe(4); // what the subtitle counts
});

test("'Neueste' is the order recipes were added, not last touched", () => {
  const touched = R.map((r) => (r.id === "3" ? { ...r, updated_at: "2026-12-09T00:00:00Z" } : r));
  expect(ids(filterRecipes(touched, all))).toEqual(["2", "1", "4", "3"]);
});

test("by name and by time", () => {
  expect(ids(filterRecipes(R, { ...all, sort: "name" }))).toEqual(["4", "3", "2", "1"]);
  // No time known: last.
  expect(ids(filterRecipes(R, { ...all, sort: "time" }))).toEqual(["1", "4", "3", "2"]);
});

test("only tags a recipe carries are chips", () => {
  expect(usedTags([veg, grill], R)).toEqual([veg]);
});

test("the same recipe behind two links", () => {
  expect(recipeSourceKey("https://www.chefkoch.de/rezepte/1234/gruenkohl.html?utm=x")).toBe("chefkoch.de/rezepte/1234");
  expect(recipeSourceKey("https://chefkoch.de/rezepte/1234")).toBe("chefkoch.de/rezepte/1234");
  expect(recipeSourceKey("https://www.kitchenstories.com/de/rezepte/ofengemuese/")).toBe("kitchenstories.com/de/rezepte/ofengemuese");
  expect(recipeSourceKey("kein link")).toBeNull();
  // A site that names its recipes in the query keeps it, minus tracking and in a stable order.
  expect(recipeSourceKey("https://koch.example/rezept.php?id=12")).toBe("koch.example/rezept.php?id=12");
  expect(recipeSourceKey("https://koch.example/rezept.php?id=12")).not.toBe(recipeSourceKey("https://koch.example/rezept.php?id=13"));
  expect(recipeSourceKey("https://koch.example/rezept.php?utm_source=x&portion=4&id=12&fbclid=y#oben")).toBe(
    "koch.example/rezept.php?id=12&portion=4",
  );
  expect(recipeSourceKey("https://koch.example/suppe/?utm_medium=mail")).toBe("koch.example/suppe");
  const saved = [{ id: "a", source_url: "https://www.chefkoch.de/rezepte/1234/gruenkohl.html" }, { id: "b", source_url: null }];
  expect(findBySource(saved, "https://www.chefkoch.de/rezepte/1234")?.id).toBe("a");
  expect(findBySource(saved, "https://www.chefkoch.de/rezepte/999")).toBeNull();
});

function memoryStorage() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  return { store, storage };
}

test("cooking progress is kept per recipe until it is cleared", () => {
  const { store, storage } = memoryStorage();
  expect(readCooking(storage, "r1")).toBeNull();
  const state = { ...emptyCooking(1), steps: toggleIn([1, 2], 3), ingredients: ["i1"], servings: 6 };
  writeCooking(storage, "r1", state, 5);
  expect(readCooking(storage, "r1", 6)).toEqual({ v: 1, open: true, steps: [1, 2, 3], ingredients: ["i1"], servings: 6, startedAt: 1, changedAt: 5 });
  expect(readCooking(storage, "r2")).toBeNull();
  expect(hasProgress(readCooking(storage, "r1", 6))).toBe(true);
  writeCooking(storage, "r1", null);
  expect(readCooking(storage, "r1")).toBeNull();
  // Garbage in storage is no state, not a crash.
  store.set("tiedenwerk.cooking.r3", "{nope");
  expect(readCooking(storage, "r3")).toBeNull();
  expect(toggleIn([1, 2, 3], 2)).toEqual([1, 3]);
});

test("last week's cooking is not picked up again; last night's dough is", () => {
  const { store, storage } = memoryStorage();
  const evening = Date.parse("2026-12-24T20:00:00Z");
  writeCooking(storage, "r1", { ...emptyCooking(evening), steps: [1] }, evening);
  expect(readCooking(storage, "r1", evening + 14 * 3_600_000)?.steps, "the next morning").toEqual([1]);
  expect(readCooking(storage, "r1", evening + 24 * 3_600_000), "the next evening").toBeNull();

  // Counted from the last change, not from the start: a long roast keeps its ticks.
  const later = evening + COOKING_KEPT_MS - 1;
  writeCooking(storage, "r1", { ...emptyCooking(evening), steps: [1, 2] }, later);
  expect(readCooking(storage, "r1", later + 3_600_000)?.steps).toEqual([1, 2]);

  // Stored before the last change was kept: its start decides.
  store.set("tiedenwerk.cooking.old", JSON.stringify({ ...emptyCooking(evening), steps: [1] }));
  expect(readCooking(storage, "old", evening + 7 * 24 * 3_600_000)).toBeNull();
});

test("cooking a planned meal uses the planned servings, and keeps today's ticks", () => {
  const ongoing = { ...emptyCooking(1), open: false, steps: [1], servings: 4 };
  expect(cookPlannedMeal(ongoing, 6)).toMatchObject({ open: true, steps: [1], servings: 6 });
  expect(cookPlannedMeal(ongoing, null)).toMatchObject({ open: true, steps: [1], servings: 4 });
  expect(cookPlannedMeal(null, 6, 9)).toMatchObject({ open: true, steps: [], servings: 6, startedAt: 9 });
});
