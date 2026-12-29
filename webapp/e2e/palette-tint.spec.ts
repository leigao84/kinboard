import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import ts from "typescript";
import { Checkbox } from "../src/components/ui/checkbox";
import { buttonVariants } from "../src/components/ui/button";
import { domRender } from "./helpers/dom-render";

/**
 * A palette is the overall colour of the screen; the month is the accent and
 * a wash over the page. In dark mode the palettes sat at 11-16% saturation and
 * 9-12% lightness, within 1.3-6 Delta E of each other (Sand and Warm grey
 * 1.3, i.e. the same colour), so on a wall display choosing one changed
 * nothing anyone could see. These pin that they stay apart, stay readable,
 * that the picker shows them as they are, and that the month's wash is on
 * every page. No stack.
 */
const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
const css = read("src/app/globals.css");
const themePage = read("src/app/settings/theme/page.tsx");

/** The custom properties of the first rule with exactly this selector. */
function tokens(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(match, `${selector} is defined in globals.css`).not.toBeNull();
  return Object.fromEntries(
    [...match![2].matchAll(/--([a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

type Rgb = [number, number, number];
function rgb(hsl: string): Rgb {
  const [h, s, l] = hsl.replace(/%/g, "").split(/\s+/).map(Number);
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (color: Rgb) => {
  const [r, g, b] = color.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const contrast = (a: string, b: string) => ratio(rgb(a), rgb(b));
/** `top` at `alpha` over `bottom`. */
const over = (top: Rgb, bottom: Rgb, alpha: number) => top.map((c, i) => c * alpha + bottom[i] * (1 - alpha)) as Rgb;
/** CIE76 Delta E: about 2.3 is the smallest difference people notice. */
function deltaE(a: string, b: string): number {
  const lab = (hsl: string) => {
    const [r, g, bl] = rgb(hsl).map(linear);
    const x = (0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    const z = (0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883;
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

// Sand is the base: no palette class, so its dark tokens are `.dark`.
const DARK: Record<string, string> = {
  sand: ".dark",
  salbei: ".dark.palette-salbei",
  warmgrey: ".dark.palette-warmgrey",
  graphite: ".dark.palette-graphite",
  tiedenwerk: ".dark.palette-tiedenwerk",
};
const LIGHT: Record<string, string> = {
  sand: ":root",
  salbei: ".palette-salbei",
  warmgrey: ".palette-warmgrey",
  graphite: ".palette-graphite",
  tiedenwerk: ".palette-tiedenwerk",
};

test("in dark mode no two palettes look alike", () => {
  const ids = Object.keys(DARK);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = [tokens(DARK[ids[i]]), tokens(DARK[ids[j]])];
      expect(deltaE(a.card, b.card), `${ids[i]} / ${ids[j]} cards`).toBeGreaterThanOrEqual(5);
      expect(deltaE(a.background, b.background), `${ids[i]} / ${ids[j]} backgrounds`).toBeGreaterThanOrEqual(3);
    }
  }
});

test("the tinted dark palettes keep their text readable", () => {
  for (const id of ["sand", "salbei", "warmgrey", "tiedenwerk"]) {
    const t = tokens(DARK[id]);
    for (const surface of ["background", "card", "secondary", "muted"]) {
      expect(contrast(t.foreground, t[surface]), `${id}: foreground on ${surface}`).toBeGreaterThanOrEqual(7);
      for (const text of ["muted-foreground", "label-foreground"]) {
        expect(contrast(t[text], t[surface]), `${id}: ${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Every look a screen can have: light or dark, a palette, a month. The cascade as globals.css orders it. */
function* looks(): Generator<{ name: string; t: Record<string, string> }> {
  for (const mode of ["light", "dark"] as const) {
    for (const palette of Object.keys(LIGHT)) {
      for (const month of MONTHS) {
        const layers = [":root", `.theme-${month}`, ...(palette === "sand" ? [] : [LIGHT[palette]])];
        if (mode === "dark") layers.push(".dark", `.dark.theme-${month}`, ...(palette === "sand" ? [] : [DARK[palette]]));
        yield { name: `${mode} ${palette} ${month}`, t: Object.assign({}, ...layers.map(tokens)) };
      }
    }
  }
}

/** The colour token a class list ends up with for `text-` or `bg-`, and its opacity. */
function token(classes: string, prefix: "text" | "bg", state = ""): { name: string; alpha: number } {
  const known = new Set(Object.keys(tokens(":root")));
  const found = classes.split(/\s+/).flatMap((c) => {
    const m = new RegExp(`^${state}${prefix}-([a-z-]+?)(?:/\\[?([\\d.]+)\\]?)?$`).exec(c);
    return m && known.has(m[1]) ? [{ name: m[1], alpha: m[2] ? (Number(m[2]) > 1 ? Number(m[2]) / 100 : Number(m[2])) : 1 }] : [];
  });
  expect(found, `one ${state}${prefix}- colour token in "${classes}"`).toHaveLength(1);
  return found[0];
}

test("button labels are readable in every month, palette and mode", () => {
  const failures: string[] = [];
  for (const variant of ["default", "outline"] as const) {
    const classes = buttonVariants({ variant });
    const text = token(classes, "text").name;
    // The filled button's hover is only a hint of the page showing through; the
    // outline one's tint gets stronger, so its text has to clear that too.
    const fills = [token(classes, "bg"), ...(variant === "outline" ? [token(classes, "bg", "hover:")] : [])];
    for (const { name, t } of looks()) {
      for (const surface of ["card", "background"]) {
        for (const fill of fills) {
          const measured = ratio(rgb(t[text]), over(rgb(t[fill.name]), rgb(t[surface]), fill.alpha));
          if (measured < 4.5) failures.push(`${name}: ${variant} on ${surface} ${measured.toFixed(2)}`);
        }
      }
    }
  }
  expect(failures).toEqual([]);
});

/** Where a file gives an outline or link button the plain accent as its label, which wins over the variant's own shade. */
function plainAccentLabels(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  /** Every string in an expression, so both sides of a condition and each cn() argument count. */
  const strings = (node: ts.Node | undefined): string[] => {
    if (!node) return [];
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) return [node.text];
    const out: string[] = [];
    ts.forEachChild(node, (child) => void out.push(...strings(child)));
    return out;
  };
  const found: string[] = [];
  const check = (node: ts.Node, props: ts.NodeArray<ts.JsxAttributeLike | ts.ObjectLiteralElementLike>) => {
    const prop = (name: string) => strings(props.find((p) => p.name?.getText(tree) === name));
    if (!prop("variant").some((v) => v === "outline" || v === "link")) return;
    if (prop("className").some((c) => /(?:^|[\s:])text-(?:month-)?primary(?![\w-])/.test(c))) {
      found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`);
    }
  };
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(tree) === "Button") {
      check(node, node.attributes.properties);
    } else if (ts.isCallExpression(node) && node.expression.getText(tree) === "buttonVariants") {
      const [options] = node.arguments;
      if (options && ts.isObjectLiteralExpression(options)) check(node, options.properties);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

test("no outline or link button swaps its readable label for the plain accent", () => {
  const caught = (jsx: string) => plainAccentLabels("x.tsx", jsx).length;
  expect(caught('<Button variant="outline" className="h-11 text-primary" />')).toBe(1);
  expect(caught('<Button variant={on ? "default" : "outline"} className={cn("h-11", on && "hover:text-primary/80")} />')).toBe(1);
  expect(caught('<a className={buttonVariants({ variant: "link", className: "text-month-primary" })} />')).toBe(1);
  expect(caught('<Button variant="outline" className="text-primary-strong" />')).toBe(0);
  expect(caught('<Button variant="ghost" className="text-primary" />')).toBe(0);

  const files = readdirSync(join(process.cwd(), "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap((f) => plainAccentLabels(`src/${f}`, read(`src/${f}`)))).toEqual([]);
});

test("a checked checkbox shows its tick in every month, palette and mode", async () => {
  const dom = await domRender();
  let tick = "";
  let box = "";
  try {
    await dom.render(createElement(Checkbox, { checked: true, onCheckedChange: () => {} }));
    const svg = dom.document.querySelector("svg")!;
    tick = svg.getAttribute("class")!;
    box = svg.parentElement!.className;
  } finally {
    dom.close();
  }
  const [text, fill] = [token(tick, "text").name, token(box, "bg").name];
  // A mark, not text: WCAG asks for 3:1.
  const failures = [...looks()].filter(({ t }) => contrast(t[text], t[fill]) < 3).map(({ name }) => name);
  expect(failures).toEqual([]);
});

test("the picker's swatches are the palettes' own colours, in light and in dark", () => {
  for (const [id, mode, selector] of [
    ...Object.entries(LIGHT).map(([id, sel]) => [id, "light", sel]),
    ...Object.entries(DARK).map(([id, sel]) => [id, "dark", sel]),
  ]) {
    const t = tokens(selector);
    const entry = new RegExp(`id: "${id}",[\\s\\S]*?${mode}: \\{ bg: "([^"]+)", card: "([^"]+)", border: "([^"]+)"`).exec(themePage);
    expect(entry, `${id} ${mode} swatch`).not.toBeNull();
    expect([entry![1], entry![2], entry![3]], `${id} ${mode}`).toEqual([t.background, t.card, t.border]);
  }
  expect(themePage).toContain("({ id, ...(isDarkMode ? dark : light) })");
});

test("the month's wash is one layer behind every page, stronger in dark mode", () => {
  expect(css).toMatch(/body \{\s*position: relative;\s*z-index: 0;\s*\}/);
  const before = /body::before \{([^}]*)\}/.exec(css)?.[1] ?? "";
  for (const rule of ["position: fixed;", "inset: 0;", "z-index: -1;", "pointer-events: none;"]) {
    expect(before).toContain(rule);
  }
  // The month's colour, unless a festival sets its own two (RFC-020 §2.4, festivals-scene.spec.ts).
  expect(before).toContain("hsl(var(--festival-top, var(--month-primary)) / var(--month-wash-top))");
  expect(before).toContain("hsl(var(--festival-bottom, var(--month-primary)) / var(--month-wash-bottom))");
  const light = /:root \{ --month-wash-top: ([\d.]+); --month-wash-bottom: ([\d.]+); \}/.exec(css);
  const dark = /\.dark \{ --month-wash-top: ([\d.]+); --month-wash-bottom: ([\d.]+); \}/.exec(css);
  expect(light && dark).toBeTruthy();
  expect(Number(dark![1])).toBeGreaterThan(Number(light![1]));
  expect(Number(dark![1])).toBeGreaterThanOrEqual(0.1);
  // The old per-page gradient would draw a second wash over the first.
  expect(css).toMatch(/\.page-gradient \{\s*display: none;\s*\}/);
  // Nothing else may sit at a negative z-index: inside body's stacking
  // context it would land under the wash.
  expect(css.match(/z-index: *-/g)?.length).toBe(1);
});
