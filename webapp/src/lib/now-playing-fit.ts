/**
 * How the players that play are drawn in the room the idle screen has for
 * them: the first as a large card, the others as rows under it, and a "+n"
 * line for those left over. In a room too low or too narrow for the large
 * card the first is a row as well; only when not even that fits is everything
 * drawn smaller. All in px, worked out from the text size.
 */

/** The least a finger needs. */
const TOUCH = 48;

export interface NowPlayingSizes {
  /** The text size it is drawn at: the box's, or less in a small one. */
  em: number;
  /** The width inside the large card. */
  inner: number;
  pad: number;
  gap: number;
  /** A button's side; the large card's play button is `play`. */
  touch: number;
  play: number;
  cover: number;
  /** The cover's row: room for the room, two lines of title and the artist, also beside a small cover. */
  head: number;
  /** `skip`: room for back and next beside the volume and pause, and a name still long enough to read. */
  row: { pad: number; cover: number; height: number; volume: boolean; skip: boolean };
}

export interface NowPlayingFit extends NowPlayingSizes {
  large: boolean;
  /** Players shown, the large one among them. */
  shown: number;
}

function sizesAt(width: number, em: number): NowPlayingSizes {
  const pad = 0.9 * em;
  const inner = width - 2 * pad;
  const touch = Math.floor(Math.max(TOUCH, Math.min(3.2 * em, inner / 6)));
  const cover = Math.round(Math.min(6.4 * em, 0.3 * width));
  const rowPad = 0.6 * em;
  const rowCover = Math.round(Math.min(3.6 * em, 0.18 * width));
  const rowName = width - 2 * rowPad - rowCover - 4 * touch - 5 * 0.7 * em;
  return {
    em, inner, pad, gap: pad, touch, play: Math.round(touch * 1.1875), cover,
    head: Math.max(cover, Math.ceil(5.8 * em)),
    row: { pad: rowPad, cover: rowCover, height: 2 * rowPad + Math.max(rowCover, touch), volume: width >= 230, skip: rowName >= 8 * em },
  };
}

/** Whether the volume stands beside this many small buttons and the play button, long enough to set it with a finger. */
export const sliderFits = (s: NowPlayingSizes, small: number) =>
  s.inner - small * s.touch - s.play - 0.5 * s.em * (small + 1) >= Math.max(140, 8 * s.em);

/** The heading over the cards, with the space under it. */
export const headingHeight = (em: number) => 1.85 * em;
/** Between two cards. */
export const cardGap = (em: number) => 0.6 * em;
/** The "+n" line (LIST_MORE_CLASS). */
const moreHeight = (em: number) => 1.2 * em;
export const PROGRESS = 6;

/** With the line that shows how far a song is, also for a station without one: a room holds either. */
const largeHeight = (s: NowPlayingSizes) => 2 * s.pad + s.head + s.gap + PROGRESS + s.gap + s.play;

/** Five buttons side by side, one of them the large one. */
const largeFits = (s: NowPlayingSizes, width: number) => 4 * s.touch + s.play <= width - 2 * s.pad;

/** The large card is drawn down to this much smaller before it turns into a row. */
const LEAST_LARGE = 0.8;
/** The least a place needs: one player as a row and the line that counts the others, a little smaller. */
export function leastHeight(width: number, em: number): number {
  const size = LEAST_LARGE * em;
  return headingHeight(size) + sizesAt(width, size).row.height + cardGap(size) + moreHeight(size);
}
/** What one player as a large card needs at the least; no height will do where its buttons do not fit side by side. */
export function largeCardHeight(width: number, em: number): number {
  const s = sizesAt(width, LEAST_LARGE * em);
  return largeFits(s, width) ? headingHeight(s.em) + largeHeight(s) : Infinity;
}

export function nowPlayingFit({ count, width, height, em }: {
  count: number;
  width: number;
  height: number;
  em: number;
}): NowPlayingFit {
  const smaller = (from: number, to: number) => Array.from({ length: Math.round((from - to) / 0.05) + 1 }, (_, i) => (from - i * 0.05) * em);
  const attempt = (size: number, large: boolean): NowPlayingFit | null => {
    const s = sizesAt(width, size);
    if (large && !largeFits(s, width)) return null;
    let used = headingHeight(size) + (large ? largeHeight(s) : s.row.height);
    const next = cardGap(size) + s.row.height;
    const more = cardGap(size) + moreHeight(size);
    if (used + (count > 1 ? more : 0) > height && !(count > 1 && used + (count - 1) * next <= height)) return null;
    let shown = 1;
    while (shown < count && used + next + (shown + 1 < count ? more : 0) <= height) {
      used += next;
      shown++;
    }
    return { ...s, large, shown };
  };
  for (const size of smaller(1, LEAST_LARGE)) {
    const fit = attempt(size, true);
    if (fit) return fit;
  }
  for (const size of smaller(1, 0.5)) {
    const fit = attempt(size, false);
    if (fit) return fit;
  }
  return { ...sizesAt(width, 0.5 * em), large: false, shown: 1 };
}
