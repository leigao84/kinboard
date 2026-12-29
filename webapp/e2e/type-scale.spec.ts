import { test, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { TYPE } from "../src/components/type-scale";

/*
  One type scale for the redesigned pages (src/components/type-scale.ts).

  The owner, 2026-12-11: "We still have inconsistent font sizes on the
  redesigned pages." Measured before the fix, the same role came in up to five
  sizes: a section heading was 13px uppercase on Aufgaben, Einkauf, Geburtstage
  and Fotos, 14px on Mahlzeiten, 16px in the Kalender, 18px on Belohnungen and
  the Home Assistant pages, 20px on Stundenplan and in a recipe; and the
  kitchen wall stepped Stundenplan, Kalender and Einkauf up again to 20-30px.

  This reads the sources of the pages in scope and fails when one of them
  picks its own size again:

    1. no wall-only, kiosk-only or portrait-only type step, and no breakpoint
       type step (`md:text-lg`): every screen gets the same sizes;
    2. every h2/h3 takes its size from TYPE (or is sr-only), never a raw
       `text-*` size or `.text-kiosk-label`;
    3. nothing above `text-lg` outside the listed exceptions (hero figures,
       cooking mode).

  Static on purpose, so it runs in the `unit` project with no server: the
  measured sizes are in the PR, and the classes are what a regression changes.
*/

const SRC = resolve(__dirname, "../src");

/** The pages of the type-scale pass; the components they render are found from their imports. */
const PAGES = [
  "app/todos",
  "app/meals",
  "app/birthdays",
  "app/recipes/page.tsx",
  "app/recipes/[id]/page.tsx",
  "app/shopping",
  "app/rewards",
  "app/calendar",
  "app/schedule",
  "app/photos",
  "app/home-automation",
  "app/energy",
  "app/vehicles",
  // loaded through the plugin registries, which the import walk cannot see
  "plugins/energy/components",
  "plugins/energy/drivers/generic-ha-energy.tsx",
  "plugins/vehicles/components",
];

/**
 * What the pages render but this guard leaves alone, by path prefix:
 *  - `components/ui/`: the primitives (Button, Badge, DialogTitle, Label)
 *    whose own sizes are part of the scale;
 *  - `components/pocket-money/`: Taschengeld's components, which the rewards
 *    page shares and that page's own audit is redesigning;
 *  - `components/settings/`, `components/widgets/`, `widget-card.tsx`:
 *    Settings and Home, out of scope (the HA sheet imports one helper from a
 *    widget file, which is how they are reached);
 *  - `lib/`: creature and festival artwork, not text.
 */
const NOT_GUARDED = [
  "components/ui/",
  "components/pocket-money/",
  "components/settings/",
  "components/widgets/",
  "components/widget-card.tsx",
  "lib/",
];

/**
 * Sizes above the scale, or steps, that are meant: a figure that is the
 * point of its card, the cooking mode (read from the stove on every screen),
 * and the month and week grids' dates and hours, whose phone cells are 48px
 * wide. Each entry names the file, a snippet of the line, and the exact size
 * classes it allows there; any other size on that line is still caught.
 */
const ALLOWED: { file: string; snippet: string; sizes: string[]; why: string }[] = [
  { file: "app/rewards/page.tsx", snippet: 'data-testid="creature-name"', sizes: ["text-2xl"], why: "the creature's name over its picture" },
  { file: "app/rewards/page.tsx", snippet: 'data-testid="stage-name"', sizes: ["text-xl"], why: "the stage, the card's headline figure" },
  { file: "app/recipes/[id]/page.tsx", snippet: 'md:text-xl">{recipe.title}', sizes: ["md:text-xl"], why: "cooking mode's bar" },
  { file: "app/recipes/[id]/page.tsx", snippet: 'id="cook-ingredients"', sizes: ["text-xl", "md:text-2xl"], why: "cooking mode" },
  { file: "app/recipes/[id]/page.tsx", snippet: 'id="cook-steps"', sizes: ["text-xl", "md:text-2xl"], why: "cooking mode" },
  { file: "app/recipes/[id]/page.tsx", snippet: "text-left text-lg transition-opacity md:text-xl", sizes: ["md:text-xl"], why: "cooking mode's ingredient ticks" },
  { file: "app/recipes/[id]/page.tsx", snippet: "text-xl leading-relaxed md:text-2xl", sizes: ["text-xl", "md:text-2xl"], why: "cooking mode's steps" },
  { file: "app/todos/todo-row.tsx", snippet: "{task.icon}", sizes: ["text-xl"], why: "the to-do's emoji, not text" },
  { file: "plugins/vehicles/components/vehicle-card.tsx", snippet: 'data-testid="vehicle-battery"', sizes: ["text-4xl"], why: "the battery figure" },
  { file: "plugins/vehicles/components/vehicle-card.tsx", snippet: "text-3xl font-semibold tabular-nums", sizes: ["text-3xl"], why: "the range figure" },
  { file: "plugins/vehicles/components/vehicle-compact.tsx", snippet: 'data-testid="vehicle-compact-battery"', sizes: ["text-2xl"], why: "the battery figure" },
  { file: "plugins/vehicles/components/vehicle-history.tsx", snippet: "text-2xl font-semibold tabular-nums", sizes: ["text-2xl"], why: "the session's figures" },
  { file: "plugins/energy/components/energy-now-line.tsx", snippet: 'size === "page" ? "text-lg font-medium leading-relaxed sm:text-xl"', sizes: ["sm:text-xl"], why: "the energy page's one-sentence summary, the bar's own" },
  { file: "components/home-assistant/entity-detail-sheet.tsx", snippet: 'data-testid="timer-countdown"', sizes: ["text-4xl"], why: "a timer's countdown, the sheet's figure" },
  { file: "components/home-assistant/entity-detail-sheet.tsx", snippet: "text-2xl font-semibold text-right break-words", sizes: ["text-2xl"], why: "a sensor's value, the sheet's figure" },
  { file: "components/home-assistant/statistics-card.tsx", snippet: 'cn("text-2xl font-semibold", styles.text)', sizes: ["text-2xl"], why: "a statistic's figure" },
  { file: "components/emoji-picker.tsx", snippet: "aspect-square items-center justify-center rounded-md text-xl", sizes: ["text-xl"], why: "emoji, not text" },
  { file: "components/emoji-picker.tsx", snippet: 'cn("h-10 min-w-10 px-2 text-xl leading-none", className)', sizes: ["text-xl"], why: "the picked emoji, not text" },
  { file: "components/calendar/month-view.tsx", snippet: '${wall ? "size-9" : "size-5 sm:size-6"} text-3xs sm:text-xs', sizes: ["sm:text-xs"], why: "a month cell's date" },
  { file: "components/calendar/week-view.tsx", snippet: 'allDayLabel: "text-3xs sm:text-xs"', sizes: ["sm:text-xs"], why: "the week grid's gutter" },
  { file: "components/calendar/week-view.tsx", snippet: 'hourLabel: "text-3xs sm:text-xs"', sizes: ["sm:text-xs"], why: "the week grid's gutter" },
  { file: "app/meals/meal-sheet.tsx", snippet: 'className="min-h-11 px-1 text-xs sm:text-sm whitespace-normal leading-tight"', sizes: ["sm:text-sm"], why: "four meal types side by side on a 390px phone" },
];

function sourceFiles(): string[] {
  const all = new Set<string>();
  const queue: string[] = [];
  // The navigation a page's layout brings is the shell's, not the page's.
  const shell = join(SRC, "components/with-navigation.tsx");
  const add = (p: string) => {
    if (all.has(p) || p === shell) return;
    all.add(p);
    queue.push(p);
  };
  const walk = (p: string) => {
    if (statSync(p).isDirectory()) for (const e of readdirSync(p)) walk(join(p, e));
    else if (/\.tsx?$/.test(p)) add(p);
  };
  for (const s of PAGES) {
    const p = join(SRC, s);
    expect(existsSync(p), `page ${s} is gone: update PAGES`).toBe(true);
    walk(p);
  }
  // Everything the pages import, transitively, so a component a page renders
  // is held to the scale too, not only the page file.
  const resolveImport = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
    if (!base) return null;
    for (const c of [base, `${base}.tsx`, `${base}.ts`, join(base, "index.tsx"), join(base, "index.ts")]) {
      if (existsSync(c) && statSync(c).isFile()) return c;
    }
    return null;
  };
  while (queue.length) {
    const f = queue.shift()!;
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const r = resolveImport(f, m[1] ?? m[2]);
      if (r && /\.tsx?$/.test(r)) add(r);
    }
  }
  return [...all].filter((p) => p.endsWith(".tsx") && !NOT_GUARDED.some((n) => relative(SRC, p).startsWith(n)));
}

type Hit = { file: string; line: number; text: string };

/** A font size: a named step, or an arbitrary length (not a colour). */
const SIZE = String.raw`text-(?:xs|sm|base|lg|[2-9]?xl|2xs|3xs|\[\d[\d.]*(?:px|rem|em)\])(?![\w-])`;
const HAS_SIZE = new RegExp(String.raw`(?<![\w-])${SIZE}`);
/** A condition that means "this kind of screen". */
const SCREEN = String.raw`(?:[\w.!]*(?:wall|kiosk|portrait|large)\w*|[\w.]+\s*[!=]==?\s*["'\x60](?:wall|kiosk|portrait|large)["'\x60])`;
const STR = String.raw`(?:"[^"\n]*"|'[^'\n]*'|\x60[^\x60]*\x60)`;

/** The checks, over one file's source. */
function check(file: string, source: string) {
  const lines = source.split("\n");
  const steps: Hit[] = [];
  const headings: Hit[] = [];
  const large: Hit[] = [];
  const at = (index: number) => source.slice(0, index).split("\n").length;
  const allowed = (line: number, token: string) =>
    ALLOWED.some((a) => a.file === file && lines[line - 1].includes(a.snippet) && a.sizes.includes(token));
  const hit = (into: Hit[], index: number, token?: string) => {
    const line = at(index);
    if (token && allowed(line, token)) return;
    into.push({ file, line, text: lines[line - 1].trim() });
  };

  // 1. A type step for one kind of screen.
  //    a) a variant: a breakpoint (sm: … 2xl:), orientation, the wall's own
  //       variants, an arbitrary media query, or a label inside a child.
  const variant = new RegExp(
    String.raw`(?<![\w-])((?:sm|md|lg|xl|2xl|portrait|landscape|wall-portrait|wall|kiosk|max-[\w-]+|min-[\w-]+|\[[^\]\s]*\]|data-[\w-]+|\[html\[data-kiosk\]_&\]):)+(?:${SIZE}|leading-\w+|tracking-\w+)`,
    "g",
  );
  for (const m of source.matchAll(variant)) {
    const token = m[0];
    // leading/tracking only count on the wall's own variants
    if (!/text-/.test(token) && !/^(?:wall-portrait|wall|kiosk|portrait):/.test(token)) continue;
    // group-*/peer-*/aria-* state variants are not screens
    if (/^\[&[^\]]*\]:/.test(token) && !/\[&_label\]:text-(?:lg|[2-9]?xl)/.test(token)) continue;
    hit(steps, m.index!, token);
  }
  //    b) a conditional on the screen that picks a size: `wall ? "…" : "…"`,
  //       `size === "wall" ? …`, `wall && "text-lg"`.
  const ternary = new RegExp(String.raw`${SCREEN}\s*\?\s*(${STR})\s*:\s*(${STR})`, "gi");
  for (const m of source.matchAll(ternary)) {
    if (HAS_SIZE.test(m[1]) || HAS_SIZE.test(m[2])) hit(steps, m.index!);
  }
  const and = new RegExp(String.raw`${SCREEN}\s*&&\s*(${STR})`, "gi");
  for (const m of source.matchAll(and)) {
    if (HAS_SIZE.test(m[1])) hit(steps, m.index!);
  }
  //    c) a lookup table with a `wall`/`kiosk`/`portrait`/`large` entry whose
  //       sizes differ from its sibling `default` (or that has sizes and no
  //       sibling to agree with).
  const sizesOf = (body: string) => {
    const out = new Map<string, string>();
    for (const m of body.matchAll(new RegExp(String.raw`(\w+)\s*:\s*(${STR})`, "g"))) {
      out.set(m[1], (m[2].match(new RegExp(String.raw`(?<![\w-])${SIZE}`, "g")) ?? []).sort().join(" "));
    }
    return out;
  };
  const objectAt = (from: number) => {
    let depth = 0;
    for (let i = from; i < source.length; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}" && --depth === 0) return source.slice(from, i + 1);
    }
    return source.slice(from);
  };
  for (const m of source.matchAll(/\b(wall|kiosk|portrait|large)\s*:\s*\{/gi)) {
    const body = objectAt(m.index! + m[0].length - 1);
    const mine = sizesOf(body);
    const before = source.slice(0, m.index!);
    const sib = before.lastIndexOf("default:");
    const theirs = sib >= 0 ? sizesOf(objectAt(source.indexOf("{", sib))) : new Map<string, string>();
    for (const [key, sizes] of mine) {
      if (sizes && sizes !== (theirs.get(key) ?? "")) hit(steps, m.index!);
    }
  }
  for (const m of source.matchAll(new RegExp(String.raw`\b(wall|kiosk|portrait)\s*:\s*(${STR})`, "gi"))) {
    if (HAS_SIZE.test(m[2])) hit(steps, m.index!);
  }

  // 2. Headings size themselves from TYPE.
  for (const m of source.matchAll(/<h[23]\b[^>]*?className=(\{`[^`]*`\}|\{[^}]*\}|"[^"]*")/g)) {
    const cls = m[1];
    if (/\bsr-only\b/.test(cls)) continue;
    const size = cls.match(new RegExp(String.raw`(?<![\w:-])${SIZE}`));
    if (size) hit(headings, m.index!, size[0]);
    else if (cls.includes("text-kiosk-label")) hit(headings, m.index!);
  }

  // 3. Nothing above text-lg but the listed exceptions.
  for (const m of source.matchAll(/(?<![\w-])((?:[\w-]+:)*)text-[2-9]?xl(?![\w-])/g)) {
    hit(large, m.index!, m[0]);
  }
  return { steps, headings, large };
}

function scan() {
  const all = { steps: [] as Hit[], headings: [] as Hit[], large: [] as Hit[] };
  for (const path of sourceFiles()) {
    const rel = relative(SRC, path);
    const r = check(rel, readFileSync(path, "utf8"));
    all.steps.push(...r.steps);
    all.headings.push(...r.headings);
    all.large.push(...r.large);
  }
  return all;
}

const show = (hits: Hit[]) => hits.map((h) => `${h.file}:${h.line}  ${h.text}`).join("\n");

test.describe("type scale on the redesigned pages", () => {
  test("the scale is the Home Assistant surfaces' sizes", () => {
    // If one of these moves, it moves on every page at once: that is a design
    // decision for the owner, not a side effect.
    expect(TYPE).toEqual({
      pageTitle: "font-display text-2xl font-light",
      pageSubtitle: "text-sm text-muted-foreground",
      section: "font-display text-lg font-medium",
      label: "text-[0.8125rem] font-medium uppercase tracking-wide text-[hsl(var(--label-foreground))]",
      subheading: "text-sm font-medium",
      rowTitle: "text-base font-medium",
      meta: "text-sm text-muted-foreground",
      notice: "font-display text-base font-semibold",
      count: "text-sm tabular-nums text-muted-foreground",
      axis: "text-sm font-medium",
      chip: "text-xs font-semibold",
    });
  });

  test("no page steps its type up for the wall, a kiosk, a portrait screen or a breakpoint", () => {
    const { steps } = scan();
    expect(steps, `type steps for one kind of screen:\n${show(steps)}`).toEqual([]);
  });

  test("every section heading takes its size from TYPE", () => {
    const { headings } = scan();
    expect(headings, `headings with their own size:\n${show(headings)}`).toEqual([]);
  });

  test("nothing is larger than a section heading except the listed figures", () => {
    const { large } = scan();
    expect(large, `sizes above the scale:\n${show(large)}`).toEqual([]);
  });

  test("the checks catch what they are for", () => {
    // Each of these is a way the pages used to differ; the check must see it.
    const bad = [
      `<h2 className="text-kiosk-label">Heute</h2>`,
      `<h2 className="font-display text-xl font-semibold">Zutaten</h2>`,
      `<h3 className={\`font-semibold text-sm \${today}\`}>Mo</h3>`,
      `<span className={cn("block", wall ? "text-2xl" : "text-base")}>Mathe</span>`,
      `<p className="font-medium wall-portrait:text-2xl">x</p>`,
      `<span className="font-medium [@media(min-width:1000px)_and_(orientation:portrait)]:text-xl">Milch</span>`,
      `<h2 className="font-semibold md:text-lg">Rezept</h2>`,
      `<p className="text-3xl">Titel</p>`,
      // the other spellings of a wall-only size (review of #884)
      `const LOOK = { default: { title: "text-base", meta: "text-sm" }, wall: { title: "text-lg font-semibold", meta: "text-base" } };`,
      `<p className={size === "wall" ? "text-lg" : "text-sm"}>x</p>`,
      `<p className={kiosk ? "text-lg" : "text-sm"}>x</p>`,
      `<p className={isKiosk ? "text-base" : "text-sm"}>x</p>`,
      `<p className={cn("font-medium", wall && "text-lg")}>x</p>`,
      `<p className="font-medium portrait:text-lg">x</p>`,
      `<p className="font-medium 2xl:text-lg">x</p>`,
      `<p className="font-medium landscape:text-base">x</p>`,
      `<p className="font-medium [@media(min-height:1400px)]:text-lg">x</p>`,
      `<p className="font-medium max-sm:text-xs">x</p>`,
      `<p className="font-medium md:text-[15px]">x</p>`,
      // an allowed line still catches a size it does not allow
      `<p data-testid="creature-name" className="text-2xl md:text-3xl">Fluff</p>`,
    ];
    for (const src of bad) {
      const r = check(src.includes("creature-name") ? "app/rewards/page.tsx" : "app/example/page.tsx", src);
      expect(r.steps.length + r.headings.length + r.large.length, src).toBeGreaterThan(0);
    }
    const good = [
      `<h2 className={TYPE.section}>Heute</h2>`,
      `<h2 className={\`px-1 \${TYPE.section}\`}>Heute</h2>`,
      `<h2 className="sr-only">Status</h2>`,
      `<div className={wall ? "grid-cols-2" : "grid-cols-1"} />`,
      `const LOOK = { default: { title: "text-base", pad: "p-2" }, wall: { title: "text-base", pad: "p-4" } };`,
      `<h2 className={\`text-[hsl(var(--label-foreground))] \${TYPE.section}\`}>x</h2>`,
      `<p className="md:text-[#abc]">x</p>`,
    ];
    for (const src of good) {
      const r = check("app/example/page.tsx", src);
      expect([...r.steps, ...r.headings, ...r.large], src).toEqual([]);
    }
  });
});
