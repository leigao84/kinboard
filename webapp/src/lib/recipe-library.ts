/**
 * What the recipe library shows, worked out from the whole collection.
 *
 * Search, favourites and tags used to be three queries that did not agree:
 * a search fetched recipes without their tags, so search + a tag chip
 * always showed nothing; the favourites filter replaced the collection, so
 * the subtitle counted favourites as "Rezepte in deiner Sammlung"; and each
 * filter change blanked the grid while its own query loaded. A household has
 * tens of recipes, not thousands: one query, filtered here.
 */

export type RecipeSort = "recent" | "name" | "time";

export interface LibraryRecipe {
  id: string;
  title: string;
  description?: string | null;
  is_favorite?: boolean | null;
  total_time_minutes?: number | null;
  created_at?: string | null;
  tags?: { id: string; name: string }[] | null;
  ingredients?: { name: string }[] | null;
}

export interface LibraryFilter {
  query: string;
  favoritesOnly: boolean;
  tagId: string | null;
  sort: RecipeSort;
}

const fold = (text: string) => text.toLocaleLowerCase("de").normalize("NFKD").replace(/\p{M}/gu, "");

/** Searching starts at two characters, as it always has. */
export const MIN_QUERY = 2;

export function filterRecipes<T extends LibraryRecipe>(recipes: T[], filter: LibraryFilter, locale?: string): T[] {
  const query = filter.query.trim();
  const needle = query.length >= MIN_QUERY ? fold(query) : null;

  // Found by an ingredient alone: "Tomate" is Tomatensuppe first, and the
  // recipes that merely use some after it.
  const byIngredient = new Set<T>();
  const shown = recipes.filter((recipe) => {
    if (filter.favoritesOnly && !recipe.is_favorite) return false;
    if (filter.tagId && !(recipe.tags ?? []).some((tag) => tag.id === filter.tagId)) return false;
    if (needle) {
      const haystack = [recipe.title, recipe.description ?? "", ...(recipe.tags ?? []).map((t) => t.name)];
      if (!haystack.some((text) => fold(text).includes(needle))) {
        if (!(recipe.ingredients ?? []).some((ing) => fold(ing.name).includes(needle))) return false;
        byIngredient.add(recipe);
      }
    }
    return true;
  });

  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  return shown.sort((a, b) => {
    if (byIngredient.has(a) !== byIngredient.has(b)) return byIngredient.has(a) ? 1 : -1;
    switch (filter.sort) {
      case "name":
        return collator.compare(a.title, b.title);
      case "time":
        return (a.total_time_minutes || Infinity) - (b.total_time_minutes || Infinity) || collator.compare(a.title, b.title);
      default:
        // Newest added first. Not updated_at: a heart is not an edit, and
        // ticking one moved the recipe to the top of "Neueste".
        return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
    }
  });
}

/** Tags that at least one recipe carries: an unused tag is no filter. */
export function usedTags<T extends { id: string }>(tags: T[], recipes: LibraryRecipe[]): T[] {
  const used = new Set(recipes.flatMap((recipe) => (recipe.tags ?? []).map((tag) => tag.id)));
  return tags.filter((tag) => used.has(tag.id));
}

/** Query parameters that track a click rather than name a recipe. */
const TRACKING = /^(utm_.*|fbclid|gclid|mc_cid|mc_eid|ref|igshid)$/i;

/**
 * Two links to the same recipe? Compared without scheme, "www.", fragment,
 * trailing slash and tracking parameters; the rest of the query is kept,
 * sorted, because some sites name the recipe there (/rezept.php?id=12). For
 * Chefkoch by its recipe number, because the search links to /rezepte/123
 * and the page itself is /rezepte/123/gruenkohl.html.
 */
export function recipeSourceKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, "");
    if (host === "chefkoch.de") {
      const id = path.match(/^\/rezepte\/(\d+)/)?.[1];
      if (id) return `chefkoch.de/rezepte/${id}`;
    }
    const query = [...parsed.searchParams.entries()]
      .filter(([name]) => !TRACKING.test(name))
      .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)))
      .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
      .join("&");
    return query ? `${host}${path}?${query}` : `${host}${path}`;
  } catch {
    return null;
  }
}

export function findBySource<T extends { source_url?: string | null }>(recipes: T[], url: string): T | null {
  const key = recipeSourceKey(url);
  if (!key) return null;
  return recipes.find((recipe) => recipeSourceKey(recipe.source_url) === key) ?? null;
}
