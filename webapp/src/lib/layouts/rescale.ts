/**
 * Redraws a layout for a screen with a different number of rows. Columns
 * always stay 48 steps (12 cells), so only the vertical position and height
 * change: scaled by the ratio of whole-cell rows, held at the widget's
 * minimum, and pushed down past whatever they now collide with. What no longer fits is returned as dropped rather
 * than squeezed below readable, so the designer can tell the family.
 * Home first tries to make room for it (makeRoom).
 *
 * Per surface, the screensaver when left out: the minimums held are the
 * widgets' on that surface (Home's from HOME_WIDGETS). For Home, `from` and
 * `to` are the areas Home's grid gets (homeArea), not the screens.
 */
import { GRID, gridFor, type Grid } from "./grid";
import { HOME_WIDGETS } from "./widgets";
import { collides, personOf, validateItems } from "./validate";
import { firstFreeSpot, growToward, minOf as minAt, specOf } from "./place";
import { growToMinimums } from "./home-fit";
import type { SurfaceAt } from "./home-size";
import type { HomeLayoutItem, HomeWidgetKey, LayoutItem, SaverWidgetKey, Surface, WidgetKeyOf } from "./types";

/** Any placed box, of either surface. */
type Item = LayoutItem<string>;

/** Where a box goes: Home on the area of `grid` (its minimums depend on it), or the screensaver. */
const at = (surface: Surface, grid: { width: number; height: number }): SurfaceAt =>
  surface === "home" ? { surface: "home", width: grid.width, height: grid.height } : surface;

/** The smallest box of an item's widget on a surface, on the grid it is going to; a key the surface lacks has none. */
const minOf = (i: Item, surface: Surface, grid: { width: number; height: number }) => minAt(i, at(surface, grid));

export function rescaleItems<T extends Item = LayoutItem>(
  items: T[],
  from: Grid,
  to: Grid,
  surface: Surface = "screensaver",
): { items: T[]; dropped: string[] } {
  if (from.cellRows === to.cellRows) return { items, dropped: [] };
  const ratio = to.cellRows / from.cellRows;

  // Both edges are scaled and rounded, not the top and the height on their
  // own: rounding the two independently let neighbours that touched overlap
  // by a row, and each pushed the next one down until the last fell off the
  // screen (the date, on an 800x1280 tablet, with four empty rows above).
  // An edge on a whole cell stays on a whole cell, so a layout of whole
  // cells rescales exactly as it did on the 12-column grid.
  const S = GRID.STEPS_PER_CELL;
  const edge = (v: number) => {
    const scaled = v * ratio;
    return v % S === 0 ? Math.round(scaled / S) * S : Math.round(scaled);
  };
  const scaled = items.map((i) => {
    const y = edge(i.y);
    const bottom = edge(i.y + i.h);
    return { ...i, y, h: Math.max(minOf(i, surface, to).h, bottom - y) };
  });

  const placed = new Map<string, T>();
  const dropped: string[] = [];
  const reading = [...scaled].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const i of reading) {
    let y = Math.min(i.y, Math.max(0, to.rows - i.h));
    const moved = { ...i };
    while (y + i.h <= to.rows) {
      moved.y = y;
      if (![...placed.values()].some((p) => collides(p, moved))) break;
      y++;
    }
    if (y + i.h > to.rows) dropped.push(i.id);
    else placed.set(i.id, moved);
  }
  const out = { items: items.flatMap((i) => placed.get(i.id) ?? []), dropped };
  if (surface !== "home" || dropped.length === 0) return out;
  // The scaled boxes without their minimums: makeRoom shares the rows out itself.
  // An edge on a whole cell can round past the next one that is not (24 to 20, 25 to 19), so
  // a box starts no higher than where the ones that were above it end.
  const flat: T[] = [];
  for (const i of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const above = flat.filter((o) => o.x < i.x + i.w && i.x < o.x + o.w);
    const y = Math.max(edge(i.y), ...above.map((o) => o.y + o.h));
    flat.push({ ...i, y, h: Math.max(1, edge(i.y + i.h) - y) });
  }
  const roomier = makeRoom(flat, items, to);
  // Only a screen that gets a box back is drawn differently.
  return roomier.dropped.length < dropped.length ? roomier : out;
}

/**
 * Home's boxes when plain scaling loses some: the boxes with more height than
 * they need give it up first (growToMinimums; the clock, usually), and only
 * when that is not enough is a box left out. That is the greeting, the piece
 * that says least, if it is enough by itself, else the lowest card without
 * which the rest fits. The clock block's pieces go last. Whatever was left
 * out then gets any free steps there still are.
 */
function makeRoom<T extends Item>(flat: T[], original: T[], to: Grid): { items: T[]; dropped: string[] } {
  /** The boxes stacked at their minimums or more, or null when they do not all fit or any two overlap. */
  const fit = (list: T[]): T[] | null => {
    const grown = growToMinimums(list, to.width, to.height).items;
    const sound = grown.every(
      (i, n) => i.y + i.h <= to.rows && i.h >= minOf(i, "home", to).h && !grown.some((o, m) => m > n && collides(i, o)),
    );
    return sound ? grown : null;
  };
  const block = (i: Item) => !!HOME_WIDGETS[i.widget as HomeWidgetKey]?.clockBlock;
  const lowestFirst = [...flat].sort((a, b) => b.y - a.y || b.x - a.x);
  const greeting = flat.filter((i) => i.widget === "greeting");
  const cards = lowestFirst.filter((i) => !block(i));
  const pieces = lowestFirst.filter((i) => block(i) && i.widget !== "greeting");
  let kept = flat;
  let fitted = fit(kept);
  while (!fitted && kept.length > 0) {
    const here = (i: T) => kept.includes(i);
    const enough = [...greeting, ...cards, ...pieces].find((i) => here(i) && fit(kept.filter((k) => k !== i)));
    const out = enough ?? [...cards, ...greeting, ...pieces].find(here);
    kept = kept.filter((k) => k !== out);
    fitted = fit(kept);
  }
  const left = original.filter((i) => !kept.some((k) => k.id === i.id));
  const done = placeDropped(fitted ?? [], left, left.map((i) => i.id), to.rows, to, "home");
  // Room a card left behind goes to the boxes above it that gave up height.
  const boxes = done.items as T[];
  boxes.forEach((box, n) => {
    const h = flat.find((i) => i.id === box.id)?.h ?? box.h;
    boxes[n] = { ...box, ...growToward(box, { w: box.w, h }, boxes.filter((_, m) => m !== n), to.rows) };
  });
  const byId = new Map(boxes.map((i) => [i.id, i]));
  return { items: original.flatMap((i) => byId.get(i.id) ?? []), dropped: done.dropped };
}

/**
 * A layout's items redrawn for another screen, as many as can be kept: what
 * rescaleItems cannot place is dropped, then whatever the server's check
 * still refuses (an item that was never valid, a size the new screen's
 * columns cannot hold) is dropped one at a time until the rest is valid.
 * The dropped widgets then get whatever steps are still free (placeDropped).
 * Used when a layout is copied to a new size, so the copy keeps everything
 * that fits instead of starting empty. `dropped` holds item ids.
 */
export function fitItems(
  items: unknown,
  from: { width: number; height: number },
  to: { width: number; height: number },
  surface?: "screensaver",
): { items: LayoutItem[]; dropped: string[] };
export function fitItems(
  items: unknown,
  from: { width: number; height: number },
  to: { width: number; height: number },
  surface: "home",
): { items: HomeLayoutItem[]; dropped: string[] };
export function fitItems(
  items: unknown,
  from: { width: number; height: number },
  to: { width: number; height: number },
  surface: Surface = "screensaver",
): { items: Item[]; dropped: string[] } {
  const a = gridFor(from.width, from.height);
  const b = gridFor(to.width, to.height);
  const ids = Array.isArray(items)
    ? items.flatMap((i) => (i && typeof i === "object" && typeof (i as { id?: unknown }).id === "string" ? [(i as { id: string }).id] : []))
    : [];
  if (!a || !b || !Array.isArray(items)) return { items: [], dropped: ids };

  // Only well-formed items can be rescaled; the rest are dropped up front.
  const dropped: string[] = [];
  const wellFormed: Item[] = [];
  for (const raw of items) {
    // A box under today's minimum is kept, to be grown (Home) or held (rescaleItems) below.
    const one = validateItems([raw], from.width, from.height, surface, { minimums: false });
    if (one.ok) wellFormed.push(one.items[0]);
    else if (raw && typeof raw === "object" && typeof (raw as { id?: unknown }).id === "string") dropped.push((raw as { id: string }).id);
  }
  const rescaled = rescaleItems(wellFormed, a, b, surface);
  dropped.push(...rescaled.dropped);
  let kept = rescaled.items;
  // Home: boxes under their minimum on the new grid grow, pushing what is below them down (home-fit.ts).
  if (surface === "home") kept = growToMinimums(kept, to.width, to.height).items;
  for (;;) {
    const checked = validateItems(kept, to.width, to.height, surface);
    if (checked.ok) {
      kept = checked.items as Item[];
      break;
    }
    const bad = checked.itemId;
    if (!bad || !kept.some((i) => i.id === bad)) {
      dropped.push(...kept.map((i) => i.id));
      kept = [];
      break;
    }
    dropped.push(bad);
    kept = kept.filter((i) => i.id !== bad);
  }
  // Where not everything found its place, what plays steps back for the rest: its box is empty most of the day.
  const music = surface === "screensaver" && dropped.length > 0 ? kept.filter((i) => i.widget === "nowPlaying") : [];
  const rest = placeDropped(
    kept.filter((i) => !music.includes(i)), wellFormed.filter((i) => dropped.includes(i.id)), dropped, b.rows, to, surface,
  );
  if (music.length === 0) return rest;
  return placeDropped(rest.items, music, [...rest.dropped, ...music.map((i) => i.id)], b.rows, to, surface);
}

/** The order dropped widgets get the free cells in: the clock first, the least missed last. */
const REPLACE_ORDER: { [S in Surface]: readonly WidgetKeyOf<S>[] } = {
  screensaver: [
    "clock", "date", "events", "weatherNow", "news", "birthdays", "forecast",
    "nextEvent", "lessons", "holidays", "energy", "vehicles", "photoCount", "photoInfo", "nowPlaying",
  ] satisfies SaverWidgetKey[],
  // Home: the clock block as it stands today, then the cards in the catalogue's order.
  home: Object.keys(HOME_WIDGETS) as HomeWidgetKey[],
};

/** Which widget an item is, for "each widget once": on Home a per-child widget once per child. */
const onceKey = (i: Item, surface: Surface) => (surface === "home" ? `${i.widget}\u0000${personOf(i) ?? ""}` : i.widget);

/**
 * Gives dropped widgets the free cells that are left: in REPLACE_ORDER, each
 * at its minimum box in the first free spot (rows top to bottom, columns left
 * to right), then, in the same order, each grown toward its default box. Only
 * a widget with no free spot even at its minimum stays dropped. The ids and
 * text sizes are the original items'.
 */
function placeDropped(
  kept: Item[],
  candidates: Item[],
  dropped: string[],
  rows: number,
  to: { width: number; height: number },
  surface: Surface,
): { items: Item[]; dropped: string[] } {
  const order: readonly string[] = REPLACE_ORDER[surface];
  const rank = (i: Item) => order.indexOf(i.widget);
  const usedWidgets = new Set(kept.map((i) => onceKey(i, surface)));
  const ordered = [...candidates].sort((a, b) => rank(a) - rank(b));
  const placed: Item[] = [];
  for (const item of ordered) {
    // A second copy of a widget already on the screen stays dropped.
    if (usedWidgets.has(onceKey(item, surface))) continue;
    const spec = specOf(item.widget, at(surface, to), item.text);
    const spot = spec && firstFreeSpot([...kept, ...placed], spec.min, rows);
    if (!spot) continue;
    placed.push({ ...item, ...spot });
    usedWidgets.add(onceKey(item, surface));
  }
  for (let n = 0; n < placed.length; n++) {
    const others = [...kept, ...placed.filter((_, m) => m !== n)];
    const box = specOf(placed[n].widget, at(surface, to), placed[n].text)?.box ?? placed[n];
    placed[n] = { ...placed[n], ...growToward(placed[n], box, others, rows) };
  }
  const items = [...kept, ...placed];
  const checked = validateItems(items, to.width, to.height, surface);
  // Cannot fail (each box was placed on free cells at or above its minimum); kept as the last word.
  if (!checked.ok) return { items: kept, dropped };
  const back = new Set(placed.map((i) => i.id));
  return { items: checked.items as Item[], dropped: dropped.filter((id) => !back.has(id)) };
}
