/**
 * Which bin a calendar entry is about.
 *
 * Extracted from the widget so the API can classify a collection too. It was a
 * client component, and importing it server-side would have pulled React into
 * the server bundle to answer a question about strings.
 *
 * Only the matching lives here. Icons and colours stayed with the widget,
 * because they are presentation and nothing else needs them.
 */

import { MAX_WASTE_WORD, type WasteWords } from "@/lib/waste-words";

export type WasteTypeId = "rest" | "bio" | "paper" | "recyclable" | "packaging";

export const WASTE_TYPES: { id: WasteTypeId; keywords: string[] }[] = [
  {
    id: "rest",
    keywords: [
      // de
      "restabfall", "restmüll", "restmuell", "schwarze tonne", "graue tonne", "hausmüll", "hausmuell",
      // en
      "general waste", "residual waste", "household waste", "black bin", "grey bin", "gray bin", "landfill",
      // fr
      "ordures ménagères", "ordures menageres", "déchets résiduels", "bac gris", "bac noir",
    ],
  },
  {
    id: "bio",
    keywords: [
      // de
      "bioabfall", "biotonne", "biomüll", "biomuell", "grüne tonne", "gruene tonne", "grünabfall", "gruenabfall",
      // en
      "food waste", "organic waste", "garden waste", "green bin", "brown bin", "compost", "caddy",
      // fr
      "déchets verts", "dechets verts", "biodéchets", "biodechets", "bac vert", "compost",
    ],
  },
  {
    id: "paper",
    keywords: [
      // de
      "papier", "pappe", "altpapier", "blaue tonne", "karton",
      // en
      "paper", "cardboard", "blue bin",
      // fr
      "papier", "carton", "bac bleu",
    ],
  },
  {
    id: "recyclable",
    keywords: [
      // de
      "wertstoff", "gelbe tonne", "gelber sack", "gelben sack", "gelbe säcke", "gelbe saecke", "gelben säcke", "gelben saecke",
      "verpackung", "duale system",
      // en
      "recycling", "recyclables", "dry mixed", "yellow bin", "co-mingled", "commingled",
      // fr
      "recyclage", "emballages", "tri sélectif", "tri selectif", "bac jaune", "sac jaune",
    ],
  },
  {
    id: "packaging",
    keywords: [
      // de
      "leichtverpackung",
      // en
      "light packaging", "plastic packaging",
      // fr
      "emballages légers", "emballages legers",
    ],
  },
];

/** One word that stands for a bin: a built-in one, or the family's own (lib/waste-words.ts). */
interface Keyword { type: WasteTypeId; keyword: string; own: boolean }

const BUILT_IN: Keyword[] = WASTE_TYPES.flatMap(({ id, keywords }) => keywords.map((keyword) => ({ type: id, keyword, own: false })));

/** An own word below this length counts only as a word of its own. */
export const WASTE_WORD_WHOLE_BELOW = 5;
/** A letter or digit that a word of its own does not stand next to. Chinese writes no spaces, so there any place will do. */
const WORD_CHAR = /(?!\p{Script=Han})[\p{L}\p{N}]/u;

/**
 * Whether the text at `from` is this word and not a piece of another one.
 *
 * A built-in word counts anywhere: they are long and chosen ("restmüll" in
 * "Restmülltonne"). What a family types is not checked by anyone, so its word
 * starts where a word starts, and a short one ("LVP", "Glas") ends where it
 * ends too: "Rest" is not in "Restaurant", "Windel" is in "Windeltonne".
 */
function countsAt(lower: string, { keyword, own }: Keyword, from: number): boolean {
  if (!own) return true;
  if (WORD_CHAR.test(keyword[0]) && WORD_CHAR.test(lower[from - 1] ?? "")) return false;
  return keyword.length >= WASTE_WORD_WHOLE_BELOW || !WORD_CHAR.test(lower[from + keyword.length] ?? "");
}

/** Every place a title names a bin; the longest word first, of two as long the family's own. */
function allMatches(lower: string, words: WasteWords): Match[] {
  const own = Object.entries(words).flatMap(([type, list]) => (list ?? []).map((word) => ({ type: type as WasteTypeId, keyword: normalWasteText(word), own: true })));
  return [...own, ...BUILT_IN].flatMap((k) => {
    const found: Match[] = [];
    for (let from = lower.indexOf(k.keyword); from >= 0; from = lower.indexOf(k.keyword, from + 1)) {
      if (countsAt(lower, k, from)) found.push({ type: k.type, keyword: k.keyword, from, to: from + k.keyword.length });
    }
    return found;
  }).sort((a, b) => b.keyword.length - a.keyword.length);
}

/** One space between words (a line break stays, it separates bins), and an ü that a feed wrote as u and two dots made one letter. */
const tidyText = (text: string): string => text.normalize("NFC").replace(/[^\S\n]+/g, " ").trim();

/** A title or a word as it is compared. */
const normalWasteText = (text: string): string => tidyText(text).toLowerCase();

/**
 * Which bin, if any, a calendar entry is about.
 *
 * Every language's keywords are checked regardless of the interface locale,
 * deliberately. A household in Germany may subscribe to an English-language
 * council feed, and a household in the UK may run Tiedenwerk in German; matching
 * only the active locale would show an empty widget in both cases, silently.
 * Before this, only German matched at all — an English calendar produced
 * nothing, with no indication anything was wrong.
 *
 * Longest keyword first, so a specific match beats a general one: "light
 * packaging" must not be decided by "packaging", and "garden waste" must not
 * be swallowed by "waste". `words` are the family's own, beside the built-in ones.
 */
export function detectWasteType(title: string, words: WasteWords = {}): { id: WasteTypeId } | null {
  const [best] = allMatches(normalWasteText(title), words);
  return best ? { id: best.type } : null;
}

/** What separates the bins of a list: "Restmüll und Biotonne", "Restmüll u. Papier", "Restabfall / Papier". */
const LIST_SEPARATOR = /\s(?:und|and|et)\s|\su\.\s*|[,;/&+|\n]/gi;
const LIST = new RegExp(LIST_SEPARATOR.source, "i");
/** "Restmüll - Papier" is a list too, but just as often a dash leads to a street, so it never makes an unknown bin. */
const DASH = /\s[-–—]\s/;
/** A word that is some bin or refuse: "Sperrmüll", "Glastonne". */
const BIN_WORD = /\p{L}(?:müll|muell|abfall|tonne|sack)(?!\p{L})/iu;

interface Match { type: WasteTypeId; keyword: string; from: number; to: number }

/**
 * Whether two names mean one bin: "Food waste recycling", "Blue bin (general
 * waste)", "Gelber Sack (Leichtverpackungen)". "Restmüll (Biotonne)" is two.
 *
 * `between` is the text from one to the other. After a dash only a colour's
 * contents count ("Blue bin - recycling"; "Food waste - recycling" is a
 * list), and in a list only the yellow bin's own two names do ("Gelber Sack /
 * Leichtverpackungen").
 */
function sameBin(a: Match, b: Match, between: string): boolean {
  const colour = (m: Match) => /^\S+ bin$/.test(m.keyword);
  const recycling = (m: Match) => /^(recycl|dry mixed)/.test(m.keyword);
  const pair = new Set([a.type, b.type]);
  if (pair.has("recyclable") && pair.has("packaging")) return !LIST.test(between) || between.trim() === "/";
  if (LIST.test(between)) return false;
  if (colour(a) !== colour(b)) return true;
  // Residual waste is not recycled: there it is a second bin.
  return !DASH.test(between) && (recycling(a) || recycling(b)) && !pair.has("rest");
}

/** Every keyword in the title, without those a longer one covers or describes. */
function binMatches(lower: string, words: WasteWords): Match[] {
  const all = allMatches(lower, words);
  const kept: Match[] = [];
  for (const match of all) {
    const covered = kept.some((k) => {
      if (match.from < k.to && k.from < match.to) return true;
      const between = match.from < k.from ? lower.slice(match.to, k.from) : lower.slice(k.to, match.from);
      return sameBin(k, match, between);
    });
    if (!covered) kept.push(match);
  }
  return kept;
}

/** The bin of a part that leaves its ending to another: "Rest-" in "Rest- und Biomüll", "Gelbe" in "Gelbe und blaue Tonne". */
function sharedEnding(part: string, lower: string, words: WasteWords): WasteTypeId | null {
  const names = part.endsWith("-")
    ? ["abfall", "müll", "tonne"].map((ending) => part.slice(0, -1) + ending)
    : [
        ...(lower.match(/tonne|sack|säcke|saecke|\bbin(?=s?\b)/g) ?? []).map((ending) => `${part} ${ending}`),
        ...(/\bbacs?\b/.test(lower) ? [`bac ${part}`] : []),
      ];
  for (const name of names) {
    const type = detectWasteType(name, words);
    if (type) return type.id;
  }
  return null;
}

/**
 * Every bin a calendar entry names, in the order it names them, and whether
 * it seems to name another collection the app does not know: "Restmüll und
 * Sperrmüll", "Restmüll, LVP".
 */
export function readWasteTitle(title: string, words: WasteWords = {}): { types: WasteTypeId[]; other: boolean } {
  const { found, unknown } = readParts(normalWasteText(title), words);
  const types = [...new Set(found.sort((a, b) => a.from - b.from).map((f) => f.type))];
  return { types, other: types.length > 0 && unknown.length > 0 };
}

export const detectWasteTypes = (title: string, words: WasteWords = {}): WasteTypeId[] => readWasteTitle(title, words).types;

/** The bins a title names, and its parts that name none the app knows. */
function readParts(lower: string, words: WasteWords): { found: { type: WasteTypeId; from: number }[]; unknown: string[] } {
  const matches = binMatches(lower, words);
  const found = matches.map(({ type, from }) => ({ type, from }));
  // The title without the words that named a bin, each with the letters around it.
  const left = matches.reduce((text, m) => {
    let { from, to } = m;
    while (/\p{L}/u.test(lower[from - 1] ?? "")) from--;
    while (/\p{L}/u.test(lower[to] ?? "")) to++;
    return text.slice(0, from) + " ".repeat(to - from) + text.slice(to);
  }, lower);
  const unknown: string[] = [];
  let from = 0;
  for (const part of lower.split(LIST_SEPARATOR)) {
    const start = lower.indexOf(part, from);
    const end = start + part.length;
    from = end;
    // A word of the family's may hold a separator itself: "Glas & Metall".
    if (matches.some((m) => m.from < end && m.to > start)) {
      const rest = left.slice(start, end);
      if (BIN_WORD.test(rest)) unknown.push(rest);
      continue;
    }
    // Names a bin in full that another part already stands for ("Gelber Sack / Leichtverpackungen").
    if (detectWasteType(part, words)) continue;
    const type = sharedEnding(part.trim(), lower, words);
    if (type) found.push({ type, from: start });
    else if (/\p{L}/u.test(part)) unknown.push(part);
  }
  return { found, unknown };
}

/** A calendar entry that may be a collection, told from its title alone. "Dr. Müller" is none. */
const LOOKS_LIKE_COLLECTION = [
  /(?:müll|muell)(?!er|heim)|abfall|abfuhr|tonnen?(?!\p{L})|wertstoff|altglas|altkleider|altmetall|sperrgut|schadstoff|gr(?:ü|ue)nschnitt/iu,
  /(?<!\p{L})(?:bins?|refuse|rubbish|trash|garbage|waste|recycling|poubelles?|déchets?|dechets?|encombrants)(?!\p{L})/iu,
  /垃圾|回收/u,
];

/** What is collected beside the bins, each a word of its own: next to a known bin "Glas" is one, "Glashütte" is a town. */
const COLLECTED = /(?<!\p{L})(?:glas|metall|schrott|elektro\p{L}*|laub|windeln?|grüngut|gruengut|christb(?:ä|ae)ume?|weihnachtsb(?:ä|ae)ume?|textilien|glass|metal|garden|verre|métal|textiles?)(?!\p{L})/iu;
/** "LVP", "PPK". */
const ABBREVIATION = /^\p{Lu}{2,5}$/u;

/** Words around a bin's name that say nothing about which bin it is. */
const FILLER = /(?<!\p{L})(?:abholung|abfuhr|leerung|entleerung|collection|pickup|collecte|der|die|das|des|von|the|of|for|du|de|la)(?!\p{L})/giu;
/** From here on a title says where or when, not what. */
const PLACE_OR_TIME = /\s[-–—]\s.*|[([].*|\d.*|(?<!\p{L})(?:tour|bezirk|gebiet|ortsteil|zone|revier|route|week|woche|kw|ab|bis)(?!\p{L}).*/iu;

/**
 * The word of an entry that names no bin the app knows, to give to one: "LVP"
 * for "Restmüll, LVP Tour 4". Null when the entry is read in full. Without a
 * waste calendar (`waste` false) only a title that looks like a collection is
 * asked about, so a dentist's appointment is not. Beside a bin the app knows,
 * what else the title says is often a place ("Restmüll, Musterstadt"), so there
 * only what sounds like a collection or is an abbreviation is.
 *
 * Adding the answer to a bin makes the entry known: when the short form would
 * not be found in the title, the title itself is the word.
 */
export function unknownWasteWord(title: string, words: WasteWords, waste: boolean): string | null {
  const lower = normalWasteText(title);
  const { found, unknown } = readParts(lower, words);
  if (unknown.length === 0) return null;
  if (!waste && (found.length > 0 || !LOOKS_LIKE_COLLECTION.some((r) => r.test(lower)))) return null;
  // A list that names no bin at all is one name to the family ("Glas und Metall").
  const bare = (text: string) => text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/\s+/g, " ");
  const shorten = (text: string) => bare(text.replace(PLACE_OR_TIME, " ").replace(FILLER, " "));
  const original = tidyText(title);
  // As the calendar writes it.
  const written = (word: string) => (original.length === lower.length ? original.slice(lower.indexOf(word), lower.indexOf(word) + word.length) : word);
  // A title all in capitals does not tell an abbreviation from a place.
  const abbreviated = (text: string) => original !== original.toUpperCase() && ABBREVIATION.test(written(shorten(text)));
  const named = (text: string) => [...LOOKS_LIKE_COLLECTION, BIN_WORD, COLLECTED].some((r) => r.test(text)) || abbreviated(text);
  const missing = found.length > 0 ? unknown.find(named) : lower;
  if (missing === undefined) return null;
  const part = bare(missing);
  const short = shorten(part);
  const usable = (word: string) => word.length >= 2 && word.length <= MAX_WASTE_WORD && allMatches(lower, { rest: [word] }).some((m) => m.keyword === word);
  const word = [short, part, lower].find(usable) ?? null;
  return word && written(word);
}
