/**
 * The times written in a recipe step ("20–25 Minuten köcheln"), so cooking
 * mode can offer a timer for each. German, English, French and Chinese: a
 * recipe is in the language it was imported in, whatever the screen reads.
 *
 * Of a range the shorter time counts: that is when somebody has to look. What
 * is not clearly a time is left alone, a missing button being less harm than
 * a wrong one.
 */

/** A timer's own limit: MAX_TIMER_SECONDS in lib/timers.ts, which is server-only. recipe-step-times.spec.ts keeps the two equal. */
export const MAX_STEP_SECONDS = 86_400;
/** More buttons than this under one step is a list, not a help. */
const MAX_TIMES = 4;

const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };

/** Not the start of a longer word: "5 Minutensteaks" is no time. */
const END = String.raw`(?!\p{Script=Latin})`;
/** "1:30", "1 1/2", "1½", "1,5", "1 and a half", "1个半". */
const NUMBER = String.raw`(?:\d+[:：][0-5]\d(?!\d)|\d+\s+\d\/\d|\d\/\d|(?:\d+|(?<!\p{Script=Latin}-)(?:one|an?))\s+and\s+a\s+half|\d+\s+et\s+demie?|\d+个半|anderthalb|eineinhalb|\d+(?:[.,]\d+)?\s?[½¼¾⅓⅔]?|[½¼¾⅓⅔])`;
const RANGE = String.raw`(?:\s*(?:[-–—~～〜]|bis(?:\s+zu)?|to|or|oder|ou|à|到|至)\s*${NUMBER})`;
const HOUR = String.raw`(?:(?:stunden?|(?:stdn?|hrs?|h)${END}\.?|hours?|heures?)${END}|个?小时|个?钟头)`;
const MINUTE = String.raw`(?:(?:minuten?|minutes?|(?:mins?|mn)${END}\.?)${END}|分(?![之熟满])钟?)`;
/** A single "s" only after a short number: "30 s", not "1930s". */
const SECOND = String.raw`(?:(?:sekunden?|seconde?s?|(?:sek|secs?)${END}\.?|(?<!\d{3}\s?)s(?!['’]))${END}|秒钟?)`;
const MEASURE = String.raw`\s*(?:°|%|(?:g|gr|gramm|grams?|grammes?|kg|ml|cl|dl|l|cm|mm|el|tl|oz|ounces?|lbs?|(?:milli)?lit(?:er|re)s?|esslöffel|teelöffel|cuill[eè]res?|grad|degrees?|degrés?|cups?|tbsp|tsp|teaspoons?|tablespoons?|pounds?)${END})`;
/** "1 h 30", "1 heure 30"; not "1 h 30 g", and not the start of "1 hour 20-25 minutes". */
const BARE_MINUTES = String.raw`\s?(?<bare>[0-5]\d)(?!\d|[.,:\/]\d|${MEASURE}|${RANGE}?[\s-]*(?:${MINUTE}|${SECOND}))`;
/** "1 heure et demie", "an hour and a half"; not "an hour and half an hour", which is two times. */
const PART = String.raw`(?:\s+(?:(?<half>et\s+demie?|and\s+(?:a\s+)?half)|(?<threeQuarters>et\s+trois\s+quarts|and\s+three[\s-]quarters)|(?<quarter>et\s+quart|and\s+a\s+quarter))${END}(?![\s-]+(?:of|an?|hours?|heures?|minutes?)${END}|\s+d['’]|${MEASURE})|(?<halfZh>半)(?![熟个小分]))`;

/** Times written without a digit, by the unit they are a part of. */
const WORDS: [RegExp, number][] = [
  [/dreiviertelstunde|three[\s-]quarters of an hour|trois quarts d['’]heure/iu, 2700],
  [/viertelstunde|quarter of an hour|quart d['’]heure/iu, 900],
  [/halben? stunde|half an hour|half[\s-]hour|demi-heure|(?<!个)半个?(?:小时|钟头)/iu, 1800],
  [/halben? minute|half a minute|half[\s-]minute|demi-minute|(?<!个)半分钟/iu, 30],
];
/** "eine Stunde", "an hour"; not the end of "three fifths of an hour" or "twenty-one". */
const ONE = String.raw`(?<!\bof\s(?=an?\s)|\p{Script=Latin}-)(?:einer?|an?|one|une)\s+`;

/** One amount with its unit. What cannot be a timer but may start one time ("zwei Stunden", "2 Tage") is found too, as `unknown`. */
const TIME = new RegExp(
  [
    String.raw`(?:(?<![\p{Script=Latin}\d.,/:：])|(?<=\d\s?(?:h|hrs?|std|mins?|mn)))(?:`,
    `(?<words>${WORDS.map(([re]) => re.source).join("|")})${END}`,
    `|(?:(?:${ONE}(?<oneHour>stunde|hour|heure)${END}|(?<hours>${NUMBER})(?:(?:\\s+of)?\\s+an?(?=\\s)|\\s+d['’])?(?<hoursRange>${RANGE})?[\\s-]*${HOUR})(?:${BARE_MINUTES})?`,
    `|${ONE}(?<oneMinute>minute)${END}|(?<minutes>${NUMBER})(?<minutesRange>${RANGE})?[\\s-]*${MINUTE})(?:${PART})?`,
    `|(?<seconds>${NUMBER})${RANGE}?[\\s-]*${SECOND}`,
    `|(?<unknown>\\d+\\s*(?:(?:tage?n?|days?|jours?)${END}|天)|(?:stunden?|hours?|heures?|minuten?|minutes?)${END}|个?小时|个?钟头|分钟)`,
    ")",
  ].join(""),
  "giu",
);

/** What may stand between two parts of one time: "1 Stunde und 20 Minuten", "1小时零5分". */
const JOINS = new Set(["", "und", "and", "et", "零"]);

function toNumber(text: string): number {
  const [whole, sixtieths] = text.split(/[:：]/);
  if (sixtieths) return Number(whole) + Number(sixtieths) / 60;
  const plain = text
    .toLowerCase()
    .replace(/anderthalb|eineinhalb/, "1½")
    .replace(/^(?:one|an?)(?=\s)/, "1")
    .replace(/\s+and\s+a\s+half|\s+et\s+demie?|个半/, "½");
  let total = 0;
  for (const part of plain.trim().replace(/([½¼¾⅓⅔])/u, " $1").trim().split(/\s+/)) {
    const [over, under] = part.split("/");
    total += FRACTIONS[part] ?? (under ? Number(over) / Number(under) : Number(part.replace(",", ".")));
  }
  return total;
}

/** One match as seconds, and the unit it is counted in. NaN for a time that cannot be read. */
function readAmount(whole: string, g: Record<string, string | undefined>): { seconds: number; unit: number } {
  if (g.unknown) return { seconds: NaN, unit: /^\d/.test(g.unknown) ? 86_400 : /^(?:minute|分)/i.test(g.unknown) ? 60 : 3600 };
  if (g.words) {
    const seconds = WORDS.find(([re]) => re.test(whole))?.[1] ?? NaN;
    return { seconds, unit: seconds };
  }
  if (g.seconds) return { seconds: toNumber(g.seconds), unit: 1 };
  const unit = g.oneHour || g.hours ? 3600 : 60;
  const written = g.hours ?? g.minutes;
  let amount = written ? toNumber(written) : 1;
  // "1 à 2 heures et demie": what follows belongs to the longer time.
  if (!g.hoursRange && !g.minutesRange) {
    amount += g.half || g.halfZh ? 0.5 : g.quarter ? 0.25 : g.threeQuarters ? 0.75 : 0;
    amount += Number(g.bare ?? 0) / 60;
  }
  return { seconds: amount * unit, unit };
}

/** The times in a step, in seconds, in the order they are written, each once. */
export function stepTimes(text: string): number[] {
  const found: { seconds: number; unit: number; end: number }[] = [];
  for (const match of text.matchAll(TIME)) {
    const { seconds, unit } = readAmount(match[0], match.groups ?? {});
    const end = match.index + match[0].length;
    const last = found.at(-1);
    // Hours, then minutes, with nothing but "and" between them, are one time.
    // If either part cannot be read, neither can the whole.
    if (last && unit < last.unit && JOINS.has(text.slice(last.end, match.index).trim().toLowerCase())) {
      Object.assign(last, { seconds: last.seconds + seconds, unit, end });
    } else {
      found.push({ seconds, unit, end });
    }
  }
  const times = found.map((t) => Math.round(t.seconds)).filter((s) => s >= 1 && s <= MAX_STEP_SECONDS);
  return [...new Set(times)].slice(0, MAX_TIMES);
}

/** What the timer is called on every screen: the step, then as much of the recipe as fits. */
export function stepTimerLabel(step: string, recipe: string, max: number): string {
  const label = [...`${step} · ${recipe}`];
  return label.length <= max ? label.join("") : `${label.slice(0, max - 1).join("").trimEnd()}…`;
}
