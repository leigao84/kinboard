"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { NowPlaying, useIdleMusic } from "@/components/media/now-playing";
import { musicPlace, type MusicPlace, type SaverBox } from "@/lib/screensaver-music-place";

/** Where a block stands and how large it is, without the burn-in drift and the slide-in. */
const box = (el: HTMLElement): SaverBox => ({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });

/** How far the clock and the lines under it reach: in the stack its block is as wide as the screen, its text is not. */
function clockWidth(el: HTMLElement): number {
  const text = document.createRange();
  return Math.max(0, ...[...el.children].map((line) => {
    text.selectNodeContents(line);
    return Math.min((line as HTMLElement).offsetWidth, Math.ceil(text.getBoundingClientRect().width) + 24);
  }));
}

/**
 * What plays, on the built-in screensaver. On a portrait screen it stands on
 * the right above the clock, beside the events, or in their stack where the
 * screen is too narrow for both. On a landscape one it stands in the middle
 * between the clock and the events, or above the clock when there is no room.
 * Which of these, and how high it may be: lib/screensaver-music-place.ts.
 */
export function ScreensaverMusic({ wide, large, clock, events, lists, weather, column, block, news, blockKey, style, onCard, onTop }: {
  /** The clock and the events stand in opposite corners. */
  wide: boolean;
  /** Large details: a wider events column, and more room between the sections. */
  large: boolean;
  clock: RefObject<HTMLDivElement | null>;
  events: RefObject<HTMLDivElement | null>;
  /** There are events, birthdays or lessons to show. */
  lists: boolean;
  weather: RefObject<HTMLDivElement | null>;
  /** The top left: the news, and the block under them. */
  column: RefObject<HTMLDivElement | null>;
  block: RefObject<HTMLDivElement | null>;
  news: boolean;
  /** Which block stands there now, if any. */
  blockKey: string;
  style: CSSProperties;
  /** The card's element while there is one: the lists around it keep clear of it. */
  onCard: (el: HTMLDivElement | null) => void;
  /** In the stack: the line the events above it may not pass. */
  onTop: (top: number | null) => void;
}) {
  const music = useIdleMusic();
  const plays = music.list.length > 0;
  const [place, setPlace] = useState<MusicPlace | null>(null);
  /** The heights the block has had at this screen size. */
  const blocks = useRef(new Set<number>());
  useLayoutEffect(() => {
    if (!plays) return;
    const measure = () => {
      const clockEl = clock.current;
      const parent = clockEl?.offsetParent as HTMLElement | null;
      if (!clockEl || !parent) return;
      const time = box(clockEl);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const list = wide && events.current && events.current.offsetHeight > 0 ? box(events.current) : null;
      const col = column.current;
      const high = block.current?.offsetHeight ?? 0;
      if (high > 0) blocks.current.add(high);
      // The screen itself on a landscape one, the bottom stack elsewhere: the clock stands at the foot of both.
      const area = wide
        ? { left: time.left, top: 0, width: parent.clientWidth - 2 * time.left, height: time.top + time.height }
        : box(parent);
      const next = musicPlace({
        wide,
        area,
        clock: { width: wide ? time.width : clockWidth(clockEl), height: time.height },
        events: { width: wide ? (list ? area.left + area.width - list.left : 0) : rem * (large ? 36 : 24), least: lists ? rem * (large ? 10 : 6.75) : 0 },
        weather: weather.current && weather.current.offsetHeight > 0 ? box(weather.current) : null,
        column: col && { left: col.offsetLeft, top: col.offsetTop, width: col.offsetWidth, news, blocks: blockKey ? [...blocks.current] : [] },
        gap: rem * (large ? 2.5 : 1.5),
        screenHeight: window.innerHeight,
      });
      // Placed from the foot of what it hangs in, which on a landscape screen is the screen's.
      const placed = next && { ...next, left: next.left - (wide ? 0 : parent.offsetLeft), bottom: next.bottom + (wide ? parent.clientHeight - area.height : 0) };
      setPlace((was) => (JSON.stringify(was) === JSON.stringify(placed) ? was : placed));
      onTop(placed?.top ?? null);
    };
    const resized = () => {
      blocks.current.clear();
      measure();
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [clock.current, events.current, weather.current, column.current, block.current]) if (el) ro.observe(el);
    window.addEventListener("resize", resized);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", resized);
      onTop(null);
    };
  }, [plays, wide, large, news, lists, blockKey, clock, events, weather, column, block, onTop]);

  if (!plays || !place) return null;
  const flow = place.how === "flow";
  return (
    <div
      ref={onCard}
      data-saver-block="music"
      className={`${flow ? "" : "absolute"} screensaver-slide-up`}
      style={{ width: place.width, ...(flow ? {} : { left: place.left, bottom: place.bottom }), ...style }}
    >
      <NowPlaying music={music} width={place.width} height={place.height} em={place.em} label={large ? "large" : "normal"} />
    </div>
  );
}
