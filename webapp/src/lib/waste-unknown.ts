import { differenceInCalendarDays } from "date-fns";
import { eventLocalRange } from "@/lib/all-day";
import { unknownWasteWord } from "@/lib/waste-types";
import type { WasteWords } from "@/lib/waste-words";
import type { Event } from "@/types/database";

export interface UnknownCollection {
  /** The word that would make it known (unknownWasteWord). */
  word: string;
  /** The next entry with it. */
  title: string;
  date: Date;
  daysUntil: number;
}

/** More than this is a calendar of something else, not a list to work through. */
export const MAX_UNKNOWN_COLLECTIONS = 8;

/**
 * The entries that look like a collection and name no bin the app knows, one
 * per missing word, soonest first. With a waste calendar that is every such
 * entry on it; without one, an entry anywhere whose title sounds like it.
 */
export function unknownCollections(
  events: readonly (Pick<Event, "title" | "start_at" | "end_at" | "all_day" | "starts_on" | "ends_on"> & { calendar?: { is_waste_collection?: boolean | null } | null })[],
  today: number,
  zone: string | undefined,
  hasWasteCalendar: boolean,
  words: WasteWords,
): UnknownCollection[] {
  const byWord = new Map<string, UnknownCollection>();
  for (const event of events) {
    if (hasWasteCalendar && !event.calendar?.is_waste_collection) continue;
    const word = unknownWasteWord(event.title, words, hasWasteCalendar);
    if (!word) continue;
    const date = eventLocalRange(event, zone).start;
    const daysUntil = differenceInCalendarDays(date, today);
    const known = byWord.get(word.toLowerCase());
    if (daysUntil < 0 || (known && known.date <= date)) continue;
    byWord.set(word.toLowerCase(), { word, title: event.title, date, daysUntil });
  }
  return [...byWord.values()].sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, MAX_UNKNOWN_COLLECTIONS);
}
