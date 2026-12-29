/**
 * Ingredient amounts as the recipe pages show them, scale them and hand them
 * to the shopping list.
 *
 * Scaling used to print whatever the multiplication gave: "156,25 ml Rotwein",
 * "1,25 Packung", "0,333 TL" on the page, and "Milch 0.41 L" on the list. A
 * cook measures 160 ml, a quarter of a teaspoon and a whole pack. Two
 * purposes, so two roundings:
 *
 * - "cook": what you measure. Weights and volumes to two significant digits
 *   (a whole amount stays as written), litres and kilos to 0.05 below 1 and
 *   0.1 above, spoons and pieces to the nearest quarter or third.
 * - "shop": what you buy, never less than the recipe needs. The same steps,
 *   always rounded up (333 g → 340 g, 0,41 L → 0,45 L); packs, tins and
 *   pieces are bought whole (1,25 Packung → 2) and spoons go up to quarters
 *   (the list stores a number, and ⅓ as a decimal is 0,333…).
 */

export type AmountPurpose = "cook" | "shop";

/** Units measured on a scale or in a jug: rounded by size, never to fractions. */
const FINE_UNITS = new Set(["g", "ml", "oz"]);
const COARSE_UNITS = new Set(["kg", "l", "lb"]);
/** Units you measure with a spoon or a cup. */
const SPOON_UNITS = new Set(["el", "tl", "prise", "tasse", "msp", "msp."]);

const unitKey = (unit: string | null | undefined) => (unit ?? "").trim().toLowerCase();

function roundTo(value: number, step: number): number {
  // Through the integer count of steps, so 0.05 steps don't leave 0.6000000001.
  return Math.round(Math.round(value / step) * step * 1e6) / 1e6;
}

/** Up to the next step; the epsilon keeps 0.4 / 0.05 = 8.000000000000002 at 8. */
function ceilTo(value: number, step: number): number {
  return Math.round(Math.ceil(value / step - 1e-9) * step * 1e6) / 1e6;
}

function twoSignificant(value: number, up: boolean): number {
  if (Number.isInteger(value)) return value;
  const magnitude = Math.floor(Math.log10(Math.abs(value)));
  const step = 10 ** (magnitude - 1);
  return up ? ceilTo(value, step) : roundTo(value, step);
}

/** The nearest quarter or third, whichever is closer. */
function kitchenFraction(value: number): number {
  const quarter = Math.round(value * 4) / 4;
  const third = Math.round(value * 3) / 3;
  const best = Math.abs(third - value) < Math.abs(quarter - value) ? third : quarter;
  // Never round something to nothing: a pinch is still a pinch.
  return best === 0 ? (value < 1 / 3 ? 0.25 : 1 / 3) : best;
}

export function roundAmount(value: number, unit: string | null | undefined, purpose: AmountPurpose): number {
  if (!Number.isFinite(value) || value <= 0) return value;
  const key = unitKey(unit);

  const shop = purpose === "shop";
  if (FINE_UNITS.has(key)) return twoSignificant(value, shop);
  if (COARSE_UNITS.has(key)) {
    const step = value < 1 ? 0.05 : 0.1;
    return shop ? ceilTo(value, step) : roundTo(value, step) || 0.05;
  }

  if (SPOON_UNITS.has(key)) {
    if (shop) return ceilTo(value, 0.25);
    return value >= 5 ? roundTo(value, 0.5) : kitchenFraction(value);
  }

  // Pieces, packs, tins, bunches, and amounts without a unit.
  if (purpose === "shop") return Math.ceil(value - 1e-9);
  if (value >= 10) return Math.round(value);
  if (value >= 5) return roundTo(value, 0.5);
  return kitchenFraction(value);
}

const GLYPHS: [number, string][] = [
  [1 / 4, "¼"], [1 / 3, "⅓"], [1 / 2, "½"], [2 / 3, "⅔"], [3 / 4, "¾"],
];

/** "1 ¼", "⅓" — or null when the value is not a whole plus one of those. */
function asFraction(value: number, tolerance: number): string | null {
  const whole = Math.floor(value + tolerance);
  const rest = value - whole;
  if (Math.abs(rest) < tolerance) return null;
  for (const [fraction, glyph] of GLYPHS) {
    if (Math.abs(rest - fraction) < tolerance) return whole > 0 ? `${whole} ${glyph}` : glyph;
  }
  return null;
}

function plain(value: number, locale: string | undefined, maxDigits: number): string {
  try {
    // No grouping: "1.250 g" in German reads back as one and a quarter.
    return new Intl.NumberFormat(locale, { maximumFractionDigits: maxDigits, useGrouping: false }).format(value);
  } catch {
    return String(Math.round(value * 10 ** maxDigits) / 10 ** maxDigits);
  }
}

/**
 * An amount to read while cooking: rounded for the kitchen, with ¼ ⅓ ½ ⅔ ¾
 * for spoons and pieces and the board's decimal mark for the rest. Empty for
 * no amount.
 */
export function formatAmount(value: number | null | undefined, unit: string | null | undefined, locale: string | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return "";
  const rounded = roundAmount(value, unit, "cook");
  const key = unitKey(unit);
  if (!FINE_UNITS.has(key) && !COARSE_UNITS.has(key)) {
    const fraction = asFraction(rounded, 0.01);
    if (fraction) return fraction;
  }
  return plain(rounded, locale, 2);
}

/**
 * An ingredient's amount and unit as the recipe page lists it, scaled by
 * `factor` ("170 g", "¼ EL", "2"): the recipe page and the meal plan's sheet
 * both list a recipe's ingredients with this. A unit without an amount
 * ("Prise") stays; nothing at all is "". `unitWord` puts the unit into the
 * family's language (hooks/use-unit-word.ts).
 */
export function ingredientAmount(
  ing: { quantity: number | null | undefined; unit: string | null | undefined },
  factor: number,
  locale: string | undefined,
  unitWord: (unit: string, count: number) => string = (unit) => unit,
): string {
  if (!ing.quantity) return ing.unit ? unitWord(ing.unit, 1) : "";
  const amount = ing.quantity * factor;
  return [formatAmount(amount, ing.unit, locale), ing.unit && unitWord(ing.unit, roundAmount(amount, ing.unit, "cook"))].filter(Boolean).join(" ");
}

/**
 * An amount as the edit form writes it into an ingredient line: exact, so
 * that the line reads back (lib/recipe-import.ts parseIngredient) as the
 * value that was stored. Kitchen fractions where the value is one.
 */
export function formatEditableAmount(value: number, locale: string | undefined): string {
  // "1,5 kg" is how people write one and a half; "½" only on its own.
  // Past ten, nobody writes "156 ¼".
  if (value >= 10 || (value >= 1 && Math.abs((value % 1) - 0.5) < 0.002)) return plain(value, locale, 3);
  // The column keeps two decimals, so a stored third is 0.33 or 0.67.
  return asFraction(value, 0.004) ?? plain(value, locale, 3);
}

/**
 * How much to multiply by to cook `target` servings. A recipe that says
 * nothing about servings has nothing to scale from: 1, not "assume 4".
 */
/**
 * What goes on the shopping list for one ingredient: scaled from the
 * recipe's servings to the target and rounded for buying. The recipe page
 * (hooks/use-recipes.ts) and the assistants (lib/integration-recipes.ts) both
 * use this, so the same recipe puts the same amounts on the list either way.
 */
export function shoppingQuantity(
  quantity: number | null | undefined,
  unit: string | null | undefined,
  recipeServings: number | null | undefined,
  target: number | null | undefined,
): number | null {
  const scaled = scaledQuantity(quantity, recipeServings, target);
  return scaled === null ? null : roundAmount(scaled, unit, "shop");
}

/** The same amount not rounded yet, for adding several meals up first (lib/meal-plan.ts weekShoppingRows). */
export function scaledQuantity(
  quantity: number | null | undefined,
  recipeServings: number | null | undefined,
  target: number | null | undefined,
): number | null {
  const n = Number(quantity);
  if (quantity === null || quantity === undefined || !Number.isFinite(n) || n <= 0) return null;
  return n * scaleFactor(recipeServings, target ?? recipeServings);
}

export function scaleFactor(recipeServings: number | null | undefined, target: number | null | undefined): number {
  if (!recipeServings || recipeServings <= 0 || !target || target <= 0) return 1;
  return target / recipeServings;
}
