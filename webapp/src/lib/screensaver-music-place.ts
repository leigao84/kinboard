/**
 * Where what plays stands on the built-in screensaver, and what the blocks
 * around it have to leave. Boxes are in the coordinates of what they hang in,
 * without the burn-in drift and the slide-in; heights count from the top.
 */
import { largeCardHeight, leastHeight } from "./now-playing-fit";

export interface SaverBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SaverRoom {
  /** The clock and the events stand in opposite corners (landscape from 1024px). */
  wide: boolean;
  /** What the bottom stack may use: the screen's edges, and the clock's foot as its bottom. */
  area: SaverBox;
  clock: { width: number; height: number };
  /** The events column: its width, and the least it needs once its lists are cut (0 without any). */
  events: { width: number; least: number };
  weather: SaverBox | null;
  /** The column at the top left. Its block (a quote, a question, the pinned note) changes height: each seen so far. */
  column: { left: number; top: number; width: number; news: boolean; blocks: number[] } | null;
  /** Between two sections. */
  gap: number;
  screenHeight: number;
}

export interface MusicPlace {
  /** `flow`: in the stack between the clock and the events, which make room. */
  how: "flow" | "free";
  left: number;
  /** Above the clock's foot. */
  bottom: number;
  width: number;
  height: number;
  em: number;
  /** In the stack: the line the events above it may not pass. */
  top?: number;
}

/** The card as it was drawn: this wide, with text of 20px. */
const WIDTH = 474;
const EM = 20;
/** The narrowest it may be beside the events: five buttons for a finger. */
const MIN_WIDTH = 288;
/** Between the clock and the events it stands from here. */
const MIN_BETWEEN = 320;
/** Between the card and what stands beside it. */
const BESIDE = 24;
/** The news heading, its first headline and the space under them. */
const NEWS_HEAD = 130;
/** Between the news and the block under them (mt-5). */
export const UNDER_NEWS = 20;
/** The top edge, and the touch hint there. */
const EDGE = 80;

export const cardEm = (width: number) => Math.min(EM, Math.max(16, (width / WIDTH) * EM));

/**
 * The places are tried in order, and the first with room for a player and the
 * line that counts the others is taken. With none it is not drawn at all:
 * nothing may be covered.
 *
 * Under the news a block of the family's own choice may stand. The news give
 * way first, down to their heading; a block that leaves no room for even the
 * smallest card gives way too, while something plays. The tallest block that
 * does fit counts, so the card keeps its size when the next quote is shorter.
 */
export function musicPlace({ wide, area, clock, events, weather, column, gap, screenHeight }: SaverRoom): MusicPlace | null {
  const foot = area.top + area.height;
  const right = area.left + area.width;
  const roof = (left: number, width: number) =>
    weather && left < weather.left + weather.width && left + width > weather.left ? weather.top + weather.height + gap : EDGE;
  /** The highest a stack may begin that ends at `floor`; the news stay when it keeps `keeps` with them. */
  const under = (floor: number, above: number, left: number, width: number, least: number, keeps: (without: number) => number) => {
    if (!column || left >= column.left + column.width || left + width <= column.left) return above;
    const line = (news: boolean, block: number) =>
      Math.max(above, column.top + (news ? NEWS_HEAD : 0) + (block ? block + (news ? UNDER_NEWS : gap) : 0));
    const block = Math.max(0, ...column.blocks.filter((h) => floor - line(false, h) >= least));
    const without = line(false, block);
    const withNews = line(true, block);
    return column.news && floor - withNews >= keeps(floor - without) ? withNews : without;
  };

  const spot = (left: number, end: number, bottom: number, height: (width: number, least: number) => number): MusicPlace | null => {
    const width = Math.min(WIDTH, end - left);
    const em = cardEm(width);
    const least = leastHeight(width, em);
    const room = height(width, least);
    return room >= least ? { how: "free", left, bottom, width, height: room, em } : null;
  };

  if (wide) {
    const start = area.left + clock.width + BESIDE;
    const end = events.width ? right - events.width - BESIDE : right;
    const above = foot - clock.height - gap;
    const middle = Math.max(start, Math.min(end - WIDTH, area.left + (area.width - WIDTH) / 2));
    return (
      (end - start >= MIN_BETWEEN
        ? spot(middle, end, 0, (width, least) => foot - under(foot, roof(middle, width), middle, width, least, () => least))
        : null) ??
      (end - area.left >= MIN_WIDTH
        ? spot(area.left, end, clock.height + gap, (width, least) => above - under(above, roof(area.left, width), area.left, width, least, () => least))
        : null)
    );
  }

  const above = foot - clock.height - gap;
  const beside = Math.max(area.left + events.width + BESIDE, right - WIDTH);
  if (right - beside >= MIN_WIDTH) {
    // Above the clock, or down beside it where that is too low and the clock does not reach so far.
    const place =
      spot(beside, right, clock.height + gap, (width) => above - roof(beside, width)) ??
      (area.left + clock.width + BESIDE <= beside ? spot(beside, right, 0, (width) => foot - roof(beside, width)) : null);
    if (place) return place;
  }
  let top = 0;
  const stack = spot(area.left, right, 0, (width, least) => {
    const floor = above - (events.least ? events.least + gap : 0);
    const large = largeCardHeight(width, cardEm(width));
    top = under(floor, roof(area.left, events.width), area.left, Math.max(width, events.width), least, (without) => (without >= large ? large : least));
    return Math.min(floor - top, above - roof(area.left, width), screenHeight * 0.36);
  });
  if (stack) return { ...stack, how: "flow", top };
  // Last, right of the clock alone.
  const next = area.left + clock.width + BESIDE;
  return right - next >= MIN_WIDTH ? spot(next, right, 0, (width) => Math.min(clock.height + gap / 2, foot - roof(next, width))) : null;
}
