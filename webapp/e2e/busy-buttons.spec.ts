import { expect, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

// architecture rule: a button keeps its icon or its words until its spinner shows, on every page.

/**
 * A spinner stays invisible for its first half second
 * (globals.css), so a button that swaps its icon or its words for one shows a
 * gap until then. Which buttons do is only in the code: each has its own
 * request to hold back, some at a real camera or Home Assistant.
 *
 * An icon goes through BusyIcon, which keeps it until the spinner comes; words
 * stay beside the spinner. The behaviour itself is press-and-wait-ui.spec.ts.
 */
const SRC = join(__dirname, "../src");

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
  );

const isSpinner = (n: ts.Node) => ts.isJsxSelfClosingElement(n) && /^(Loader2|LoaderCircle)$/.test(n.tagName.getText());
const has = (n: ts.Node, what: (n: ts.Node) => boolean): boolean => what(n) || !!ts.forEachChild(n, (c) => has(c, what) || undefined);
const isIcon = (n: ts.Node) => ts.isJsxSelfClosingElement(n) && !isSpinner(n) && /^[A-Z]/.test(n.tagName.getText());
const isNothing = (n: ts.Node) => /^(null|false|undefined)$/.test(n.getText());
/** Words: text in the markup, or a value drawn in it, or the bare value itself. */
const isWords = (n: ts.Node) =>
  (ts.isJsxText(n) && n.text.trim() !== "") || (ts.isJsxExpression(n) && !ts.isJsxAttribute(n.parent) && !!n.expression && !has(n.expression, ts.isJsxSelfClosingElement));

export function blankButtons(name: string, source: string): string[] {
  const sf = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (n: ts.Node, inButton: boolean) => {
    const button = inButton || (ts.isJsxElement(n) && /button$|Action$/i.test(n.openingElement.tagName.getText()));
    if (button && ts.isConditionalExpression(n) && has(n.whenTrue, isSpinner)) {
      // What the button shows at rest: the last "otherwise".
      let rest: ts.Node = n.whenFalse;
      const bare = (x: ts.Node): ts.Node => (ts.isParenthesizedExpression(x) ? bare(x.expression) : x);
      for (rest = bare(rest); ts.isConditionalExpression(rest); ) rest = bare(rest.whenFalse);
      if (has(rest, isIcon) || (!isNothing(rest) && !has(n.whenTrue, isWords))) {
        out.push(`${name}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(n, (c) => visit(c, button));
  };
  visit(sf, false);
  return out;
}

test("the scanner finds an icon and words that give way to a spinner", () => {
  const check = (inside: string) => blankButtons("x.tsx", `const a = <Button>{${inside}}</Button>;`).length;
  expect(check(`busy ? <Loader2 /> : <Play />`)).toBe(1);
  expect(check(`busy ? (<Loader2 />) : done ? (<Check />) : (<Play />)`)).toBe(1);
  expect(check(`busy ? <Loader2 /> : t("add")`)).toBe(1);
  expect(check(`busy ? <><Loader2 />{t("saving")}</> : <><Check />{t("save")}</>`)).toBe(1);
  // …and leaves words beside a spinner, and a spinner where nothing was, alone.
  expect(check(`busy ? <><Loader2 />{t("saving")}</> : t("save")`)).toBe(0);
  expect(check(`busy ? <Loader2 /> : null`)).toBe(0);
  expect(check(`busy && <Loader2 />`)).toBe(0);
  expect(check(`busy ? <span className="busy-icon"><span>{t("add")}</span><Loader2 /></span> : t("add")`)).toBe(0);
});

test("no button is blank, or loses its icon, before its spinner comes", () => {
  const all = files(SRC);
  // If this ever finds next to nothing, the walk is broken, not the codebase.
  expect(all.length).toBeGreaterThan(300);
  expect(all.flatMap((f) => blankButtons(relative(SRC, f), readFileSync(f, "utf8")))).toEqual([]);
});
