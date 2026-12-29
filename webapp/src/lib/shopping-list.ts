/**
 * The rules behind the shopping list on /shopping and /einkaufen: the order
 * categories come in, the amount steps of the item sheet, how an amount is
 * written and read back, what a typed line becomes, and what an undo puts
 * back. Pure — no React, no database — so e2e/shopping-list.spec.ts pins
 * them down and both pages share one answer.
 */

import { CATEGORIES, detectCategory } from "@/lib/shopping-categories";
import { parseShoppingInput } from "@/lib/shopping-input";

// ── shop order ──────────────────────────────────────────────────────────────

/**
 * The aisles of an ordinary German supermarket, in the order you walk them:
 * fresh produce at the door, bread and the counters, the chilled aisle, the
 * dry goods, drinks, frozen near the tills, then the non-food aisles.
 *
 * Fixed on purpose. The list used to put a category wherever its newest item
 * put it, so adding "Eier" moved Milchprodukte from last to first while
 * somebody was standing in the shop.
 */
export const SHOP_ORDER: readonly string[] = [
  "obst_gemuese",
  "backwaren",
  "fleisch",
  "milchprodukte",
  "fruehstueck",
  "vorrat",
  "suessigkeiten",
  "getraenke",
  "tiefkuehl",
  "drogerie",
  "haushalt",
  "tierbedarf",
  "sonstiges",
];

interface ListedItem {
  category?: string | null;
  checked?: boolean | null;
  created_at?: string | null;
}

export interface CategoryGroup<T> {
  category: string;
  items: T[];
}

const time = (item: ListedItem) => {
  const t = Date.parse(item.created_at ?? "");
  // A row made offline a moment ago has no server time yet: it is the newest.
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
};

/**
 * Items grouped by category, the categories in {@link SHOP_ORDER} and each
 * category's open items first, every item where it was added — so nothing
 * moves when something is added, only the new item appears.
 */
export function groupByShopOrder<T extends ListedItem>(
  items: readonly T[],
  { includeChecked = true }: { includeChecked?: boolean } = {},
): CategoryGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!includeChecked && item.checked) continue;
    const key = item.category && CATEGORIES[item.category] ? item.category : "sonstiges";
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return SHOP_ORDER.filter((key) => groups.has(key)).map((category) => ({
    category,
    items: groups
      .get(category)!
      .slice()
      .sort((a, b) => Number(!!a.checked) - Number(!!b.checked) || time(a) - time(b)),
  }));
}

// ── amounts ─────────────────────────────────────────────────────────────────

/** The units the item sheet offers, as they are stored (German, as Bring! and the parser use them). */
export const UNITS = ["Stück", "g", "kg", "ml", "L", "Packung", "Dose", "Flasche", "Glas", "Bund", "Scheiben", "EL", "TL"] as const;

const UNIT_MESSAGE: Record<string, string> = {
  "Stück": "piece",
  g: "g",
  kg: "kg",
  ml: "ml",
  L: "l",
  Packung: "pack",
  Dose: "can",
  Flasche: "bottle",
  Glas: "jar",
  Bund: "bunch",
  Scheiben: "slice",
  EL: "tbsp",
  TL: "tsp",
  // From recipes only.
  Tasse: "cup",
  Zehe: "clove",
  Prise: "pinch",
  Stick: "stick",
};

/** The `shopping.units.*` message for a stored unit, or null for one typed freely ("Kiste"). */
export function unitMessageId(unit: string | null | undefined): string | null {
  return unit ? UNIT_MESSAGE[unit] ?? null : null;
}

/** One press of + or − in the item sheet: a piece, 100 g or ml, half a kilo or litre. */
export function stepFor(unit: string | null | undefined): number {
  switch (unit) {
    case "g":
    case "ml":
      return 100;
    case "kg":
    case "L":
      return 0.5;
    default:
      return 1;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Whether − can make the amount smaller without reaching zero. */
export function canStepDown(quantity: number | null | undefined, unit: string | null | undefined): boolean {
  if (!quantity || quantity <= 0) return false;
  return stepAmount(quantity, unit, -1) !== quantity;
}

/**
 * The amount after one press of + (`1`) or − (`-1`). It moves to the next
 * whole step, so 0,4 kg becomes 0,5 kg and 500 g becomes 600 g — the old
 * stepper added 1 whatever the unit, making 501 g. It never reaches zero:
 * the old stepper deleted the item there. Without an amount, + starts at one
 * step and − does nothing.
 */
export function stepAmount(
  quantity: number | null | undefined,
  unit: string | null | undefined,
  direction: 1 | -1,
): number | null {
  const step = stepFor(unit);
  if (!quantity || quantity <= 0) return direction > 0 ? step : quantity ?? null;
  const steps = quantity / step;
  // Within a hair of a whole step counts as on it (0.1 + 0.2 and friends).
  const onStep = Math.abs(steps - Math.round(steps)) < 1e-9;
  const next = direction > 0
    ? (onStep ? Math.round(steps) + 1 : Math.ceil(steps)) * step
    : (onStep ? Math.round(steps) - 1 : Math.floor(steps)) * step;
  return next > 0 ? round2(next) : quantity;
}

/**
 * An amount for the screen, in the family's way of writing numbers:
 * "0,4 kg" in German where the pages used to print "0.4 kg". `unitWord`
 * translates and counts a known unit ("12 Flaschen", "12 bottles"); a unit
 * it has no word for is written as stored.
 */
export function formatAmount(
  quantity: number | null | undefined,
  unit: string | null | undefined,
  intlLocale: string,
  unitWord?: (messageId: string, count: number) => string,
): string | null {
  if (quantity === null || quantity === undefined || !(Number(quantity) > 0)) return null;
  const n = Number(quantity);
  let number: string;
  try {
    number = new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 }).format(n);
  } catch {
    number = String(round2(n));
  }
  if (!unit) return number;
  const id = unitMessageId(unit);
  return `${number} ${id && unitWord ? unitWord(id, n) : unit}`;
}

/**
 * What a person typed into the amount field: "0,4" and "0.4" are both 0.4,
 * empty is no amount. Zero, negative and anything that is not a number are
 * refused rather than guessed at.
 */
export function parseAmountInput(text: string): { ok: true; value: number | null } | { ok: false } {
  const t = text.trim().replace(",", ".");
  if (!t) return { ok: true, value: null };
  if (!/^\d+(?:\.\d+)?$/.test(t)) return { ok: false };
  const n = round2(parseFloat(t));
  return n > 0 && n < 1e8 ? { ok: true, value: n } : { ok: false };
}

// ── adding ──────────────────────────────────────────────────────────────────

export interface NewShoppingItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  notes: string | null;
  category: string;
}

/**
 * One typed line as the item it becomes — read from the line alone, every
 * time. The old add form kept the amount of an earlier parse in its own
 * fields, so "3 Eier" retyped to "Eier" was still saved as 3 Stück.
 */
export function itemFromInput(text: string): NewShoppingItem | null {
  if (!text.trim()) return null;
  const parsed = parseShoppingInput(text);
  const name = parsed.name.trim();
  if (!name) return null;
  return {
    name,
    quantity: parsed.quantity,
    unit: parsed.quantity === null ? null : parsed.unit,
    notes: parsed.notes,
    category: detectCategory(name),
  };
}

// ── undo ────────────────────────────────────────────────────────────────────

/**
 * The row an undo puts back after a delete: the item as it was, under its own
 * id, but no longer linked to Bring!.
 *
 * Kept linked, it was wrong in both directions: the page had already taken it
 * off Bring!, so the next sync found a linked open item missing there and
 * ticked it off as bought in the Bring! app. Unlinked, the sync treats it as
 * new in Tiedenwerk — put back on Bring! with two-way sync, left alone
 * without — which is what the undo meant.
 */
type Unlinked = { bring_item_id: null; bring_checked: null; bring_list_id: null; bring_spec: null };

/** The Bring! link columns of a row, cleared. */
export const UNLINKED: Unlinked = { bring_item_id: null, bring_checked: null, bring_list_id: null, bring_spec: null };

/**
 * Whether saving `newName` on this item has to unlink it from Bring!.
 *
 * The sync ties a linked row to its Bring! item by `bring_item_id`, not by
 * name, so a renamed open item ("Milch" → "Hafermilch") would stay Bring!'s
 * "Milch". Unlinked, the database records the old key as removed
 * (migration 128), and the next sync takes "Milch" off Bring! as it does for
 * a deleted item and puts "Hafermilch" on. A ticked item is in Bring!'s
 * "recently" already and keeps its link; a change of case or spaces only is
 * not a rename.
 *
 * With two-way sync off (`twoWay` false) nothing is sent to Bring!, so the
 * removal would be ignored and Bring!'s "Milch" read back in beside
 * "Hafermilch". There the rename stays local and the link is kept: the
 * renamed row goes on following Bring!'s item, as everything does one-way.
 */
export function renameUnlinks(
  item: { name: string; checked?: boolean | null; bring_item_id?: string | null },
  newName: string | undefined,
  twoWay = true,
): boolean {
  if (!twoWay || newName === undefined || !item.bring_item_id || item.checked) return false;
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
  return key(newName) !== key(item.name);
}

export function restoredRowForUndo<T extends object>(
  item: T,
): Omit<T, "_syncStatus" | "_localId" | keyof Unlinked> & Unlinked {
  const { _syncStatus, _localId, ...row } = item as T & { _syncStatus?: unknown; _localId?: unknown };
  void _syncStatus;
  void _localId;
  return { ...row, ...UNLINKED } as Omit<T, "_syncStatus" | "_localId" | keyof Unlinked> & Unlinked;
}
