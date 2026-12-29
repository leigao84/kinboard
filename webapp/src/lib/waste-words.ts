/**
 * The words a family added for its bins (#799), beside the built-in ones of
 * lib/waste-types.ts: `{ recyclable: ["LVP"], rest: ["Windel"] }`, stored under
 * SETTINGS_KEYS.wasteWords. How a word is looked for in a title is said there.
 */
import type { WasteTypeId } from "@/lib/waste-types";

export type WasteWords = Partial<Record<WasteTypeId, string[]>>;

export const WASTE_TYPE_IDS = ["rest", "bio", "paper", "recyclable", "packaging"] as const satisfies readonly WasteTypeId[];

export const MIN_WASTE_WORD = 2;
export const MAX_WASTE_WORD = 60;
export const MAX_WASTE_WORDS = 30;

const tidy = (word: string) => word.normalize("NFC").replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/** A word as it is stored, or null when it is none: too short, too long, or without a letter. */
export function wasteWord(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const word = tidy(value);
  return word.length >= MIN_WASTE_WORD && word.length <= MAX_WASTE_WORD && /\p{L}/u.test(word) ? word : null;
}

/** The bin a word was given to already. */
export function binOfWasteWord(words: WasteWords, word: string): WasteTypeId | null {
  return WASTE_TYPE_IDS.find((id) => words[id]?.some((w) => same(w, word))) ?? null;
}

/** What is stored, made safe to use: a restored backup may hold anything. */
export function parseWasteWords(value: unknown): WasteWords {
  const words: WasteWords = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return words;
  for (const id of WASTE_TYPE_IDS) {
    const list = (value as Record<string, unknown>)[id];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if ((words[id]?.length ?? 0) >= MAX_WASTE_WORDS) break;
      const word = wasteWord(entry);
      if (word && !binOfWasteWord(words, word)) words[id] = [...(words[id] ?? []), word];
    }
  }
  return words;
}

/** Whether a value can be stored as it is: nothing in it would be passed over when read. */
export function isWasteWords(value: unknown): value is WasteWords {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const read = parseWasteWords(value);
  return Object.entries(value).every(
    ([id, list]) => Array.isArray(list) && (WASTE_TYPE_IDS as readonly string[]).includes(id) && list.length === (read[id as WasteTypeId]?.length ?? 0),
  );
}

/** With the word given to this bin, and to no other. */
export function withWasteWord(words: WasteWords, id: WasteTypeId, word: string): WasteWords {
  const without = withoutWasteWord(words, word);
  return { ...without, [id]: [...(without[id] ?? []), tidy(word)] };
}

export function withoutWasteWord(words: WasteWords, word: string): WasteWords {
  return Object.fromEntries(
    WASTE_TYPE_IDS.map((id) => [id, (words[id] ?? []).filter((w) => !same(w, word))] as const).filter(([, list]) => list.length > 0),
  );
}
