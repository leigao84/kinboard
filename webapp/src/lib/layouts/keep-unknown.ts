/**
 * Boxes whose widget this version does not have: a layout saved by a newer
 * one, then a return to this. They are not drawn and the editor cannot show
 * them (knownWidgetItems), so a save must not take them away unseen: the
 * server puts them back behind what was saved, and the editor says how many
 * there are.
 */
import { GRID } from "./grid";
import { collides } from "./validate";
import { widgetsFor } from "./widgets";
import type { LayoutItem, Surface } from "./types";

/** The boxes of a stored face this version cannot draw, on a grid of `rows`. Malformed ones do not count. */
export function unknownWidgetItems(stored: unknown, surface: Surface, rows: number): LayoutItem<string>[] {
  if (!Array.isArray(stored)) return [];
  const known = widgetsFor(surface);
  return (stored as (Partial<LayoutItem<string>> | null)[]).filter((i): i is LayoutItem<string> => {
    if (!i || typeof i !== "object" || typeof i.id !== "string" || i.id === "") return false;
    if (typeof i.widget !== "string" || Object.hasOwn(known, i.widget)) return false;
    const { x, y, w, h } = i as LayoutItem<string>;
    return [x, y, w, h].every(Number.isInteger) && x >= 0 && y >= 0 && w >= 1 && h >= 1 && x + w <= GRID.COLUMNS && y + h <= rows;
  });
}

/**
 * What a save of `items` keeps of the stored face besides them: its unknown
 * boxes, less any whose place (or id) a saved box has taken, which would
 * otherwise lie on top of each other in the newer version. A face saved empty
 * was cleared (on Home that is the way back to the built-in one): nothing is kept.
 * Typed as the face's own items, as the stored column is; every reader goes
 * through knownWidgetItems.
 */
export function keptUnknownItems<T extends LayoutItem<string>>(items: readonly T[], stored: unknown, surface: Surface, rows: number): T[] {
  if (items.length === 0) return [];
  return unknownWidgetItems(stored, surface, rows).filter((u) => !items.some((i) => i.id === u.id || collides(i, u))) as T[];
}
