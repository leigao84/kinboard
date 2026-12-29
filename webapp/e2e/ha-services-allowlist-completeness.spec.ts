import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { act, createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import en from "../messages/en.json";
import { SCREEN_SERVICES, screenMayCall } from "../src/lib/ha/allowed-services";
import { scenesOf } from "../src/lib/ha/room-rows";
import type { CatalogueItem } from "../src/types/database";
import { domRender } from "./helpers/dom-render";
import type { HAEntity, HAServiceCall } from "../src/types/home-assistant";

/*
  The screens' service route forwards only lib/ha/allowed-services.ts. A
  control that sends a pair missing from it would fail for the household with
  a 403 nobody saw coming, so this spec collects what the screens can send and
  holds the list to it, both ways:

  - Statically: every object literal with `domain` and `service` handed to a
    sender (`run`, `runMany`, `callService`, `mutateAsync`) anywhere in the
    app's client code, with each side resolved to its literal values — a
    ternary to both branches, a wrapper's parameter (`call("set_hvac_mode")`)
    to every argument passed to the wrapper, and a domain read off the entity
    to the domains the sheet's dispatcher (`domainControls`) routes there.
    Anything that cannot be resolved fails, so a new shape has to be taught
    here rather than slipping past — and so does a descriptor written in a
    shape the scan does not read (a spread that could carry `domain` or
    `service`, a quoted or computed key), rather than being skipped. A hook
    that reads the domain off the entity (DYNAMIC_DOMAINS) is held to what
    its callers actually hand it.
  - By rendering: the room-screen tile (`EntityTile`, `RunChip`) for an
    entity of every domain the sheet knows plus a group and an integration's
    own domain, in every state a control keys on, with every control pressed —
    its domain comes from the entity, so it is captured, not read.

  And the reverse: every entry in the list is sent by something, so the list
  cannot grow past what the screens use.
*/

const ROOT = join(__dirname, "..", "src");
const ENTITY_ACTIONS = join("components", "home-assistant", "entity-actions.tsx");
const ENTITY_TILE = join("components", "home-assistant", "entity-tile.tsx");

/** Callees that send a descriptor to Home Assistant (via the services route). */
const SENDERS = new Set(["run", "runMany", "callService", "mutateAsync"]);
/** Callees that take a descriptor only to look at it. */
const READERS = new Set(["dangerousAction", "opens"]);

/**
 * Descriptors whose domain is read off an entity id outside the sheet, by the
 * hook or component that builds them: who calls them decides the domains.
 * For a hook, `method` is the function it returns that takes the entity id
 * first; every call of it anywhere in the screens' code is resolved to the
 * entity's domain (a literal id, or the domains the sheet routes to the
 * calling component), and the domains found must be exactly `domains`. A
 * hook nobody calls is dead and fails too: drop it rather than list it.
 * The tile's are captured by rendering it (below).
 */
const DYNAMIC_DOMAINS: Record<string, { method: string; domains: readonly string[] } | "rendered"> = {
  // ToggleActions (switch, input_boolean) and AutomationActions call `toggle`.
  [`${join("hooks", "use-home-assistant.ts")}:useToggleEntity`]: { method: "toggle", domains: ["switch", "input_boolean", "automation"] },
  [`${ENTITY_TILE}:useRunControl`]: "rendered",
  [`${ENTITY_TILE}:EntityTile`]: "rendered",
};

/** Server code: not the screens. The assistant's own list is lib/home/policy.ts. */
const SKIP = [join("app", "api") + sep, join("lib", "home") + sep, join("lib", "mcp") + sep, join("plugins", "media", "server") + sep];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

const parse = (file: string) =>
  ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

function calleeName(call: ts.CallExpression): string | undefined {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return undefined;
}

/** The name of the file-level function or const a node sits in. */
function topLevelName(node: ts.Node): { name: string; body: ts.Node } | undefined {
  let n: ts.Node = node;
  while (n.parent && !ts.isSourceFile(n.parent)) n = n.parent;
  if (ts.isFunctionDeclaration(n) && n.name) return { name: n.name.text, body: n };
  if (ts.isVariableStatement(n)) {
    const decl = n.declarationList.declarations[0];
    if (decl && ts.isIdentifier(decl.name)) return { name: decl.name.text, body: n };
  }
  return undefined;
}

/** Sheet component → the domains `domainControls` routes to it. */
function dispatcherDomains(file: ts.SourceFile): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  walk(file, (n) => {
    if (!ts.isFunctionDeclaration(n) || n.name?.text !== "domainControls") return;
    walk(n, (s) => {
      if (!ts.isSwitchStatement(s)) return;
      let labels: string[] = [];
      for (const clause of s.caseBlock.clauses) {
        if (ts.isCaseClause(clause) && ts.isStringLiteral(clause.expression)) labels.push(clause.expression.text);
        if (clause.statements.length === 0) continue;
        walk(clause, (j) => {
          if ((ts.isJsxSelfClosingElement(j) || ts.isJsxOpeningElement(j)) && ts.isIdentifier(j.tagName)) {
            const set = out.get(j.tagName.text) ?? new Set<string>();
            labels.forEach((l) => set.add(l));
            out.set(j.tagName.text, set);
          }
        });
        labels = [];
      }
    });
  });
  return out;
}

/** The labels of the `case` a node sits in, when the switch is on `domain` (fall-through included). */
function enclosingDomainCase(node: ts.Node): string[] | undefined {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (!ts.isCaseClause(n)) continue;
    const block = n.parent;
    const sw = block.parent;
    if (!ts.isSwitchStatement(sw) || sw.expression.getText() !== "domain") return undefined;
    const clauses = block.clauses;
    let i = clauses.indexOf(n);
    const labels: string[] = [];
    while (i >= 0) {
      const c = clauses[i];
      if (!ts.isCaseClause(c) || !ts.isStringLiteral(c.expression)) return undefined;
      labels.push(c.expression.text);
      i -= 1;
      if (i >= 0 && clauses[i].statements.length > 0) break;
    }
    return labels;
  }
  return undefined;
}

class Unresolved extends Error {}

/** Every string an expression can be, or throws Unresolved. */
function literals(expr: ts.Expression, scope: ts.Node, seen = new Set<ts.Node>()): string[] {
  if (seen.has(expr)) throw new Unresolved(expr.getText());
  seen.add(expr);
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text];
  if (ts.isParenthesizedExpression(expr)) return literals(expr.expression, scope, seen);
  if (ts.isConditionalExpression(expr)) return [...literals(expr.whenTrue, scope, seen), ...literals(expr.whenFalse, scope, seen)];
  if (ts.isIdentifier(expr)) return identifierLiterals(expr, scope, seen);
  throw new Unresolved(expr.getText());
}

function identifierLiterals(id: ts.Identifier, scope: ts.Node, seen: Set<ts.Node>): string[] {
  // The nearest enclosing function that declares it as a parameter, or a const in scope.
  for (let n: ts.Node | undefined = id.parent; n; n = n.parent) {
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) {
      const index = n.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === id.text);
      if (index >= 0) return parameterLiterals(n, index, scope, seen);
    }
    if (ts.isBlock(n) || ts.isSourceFile(n)) {
      for (const st of n.statements) {
        if (!ts.isVariableStatement(st)) continue;
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.name.text === id.text && d.initializer) return literals(d.initializer, scope, seen);
        }
      }
    }
  }
  throw new Unresolved(id.text);
}

/** Parameter `index` of a wrapper (`const call = (service, data) => run({...})`): every argument passed there. */
function parameterLiterals(
  fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration,
  index: number,
  scope: ts.Node,
  seen: Set<ts.Node>,
): string[] {
  const param = fn.parameters[index];
  const decl = fn.parent;
  const name = ts.isFunctionDeclaration(fn) ? fn.name?.text : ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) ? decl.name.text : undefined;
  if (!name) throw new Unresolved(fn.getText().slice(0, 80));
  const out: string[] = [];
  let calls = 0;
  walk(scope, (n) => {
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || n.expression.text !== name) return;
    calls += 1;
    const arg = n.arguments[index];
    if (arg) out.push(...literals(arg, scope, seen));
    else if (param.initializer) out.push(...literals(param.initializer, scope, seen));
    else throw new Unresolved(n.getText());
  });
  if (calls === 0) throw new Unresolved(`${name}: never called`);
  return out;
}

/** The key of a property, when it is a plain identifier; quoted, computed or anything else is `undefined`. */
function plainKey(p: ts.ObjectLiteralElementLike): string | undefined {
  if (ts.isShorthandPropertyAssignment(p)) return p.name.text;
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && ts.isIdentifier(p.name)) return p.name.text;
  return undefined;
}

/** A key that names `domain` or `service` some way other than a plain identifier: `"service": …`, `["domain"]: …`. */
function oddDescriptorKey(p: ts.ObjectLiteralElementLike): boolean {
  if (ts.isSpreadAssignment(p) || plainKey(p) !== undefined || !p.name) return false;
  const name = p.name;
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return ["domain", "service"].includes(name.text);
  // A computed key that is not a literal could be anything, `domain` included.
  if (ts.isComputedPropertyName(name)) {
    const e = name.expression;
    return ts.isStringLiteralLike(e) ? ["domain", "service"].includes(e.text) : true;
  }
  return false;
}

/**
 * A spread that provably adds neither `domain` nor `service`: an object
 * literal (behind `cond && …`, a ternary or parentheses) whose own keys are
 * plain and are neither. A spread of anything else (`...base`) could carry
 * them, and the scan would not see it.
 */
function spreadIsHarmless(expr: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expr)) return spreadIsHarmless(expr.expression);
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return spreadIsHarmless(expr.right);
  if (ts.isConditionalExpression(expr)) return spreadIsHarmless(expr.whenTrue) && spreadIsHarmless(expr.whenFalse);
  if (ts.isObjectLiteralExpression(expr)) {
    return expr.properties.every((p) =>
      ts.isSpreadAssignment(p) ? spreadIsHarmless(p.expression) : plainKey(p) !== undefined && !["domain", "service"].includes(plainKey(p)!),
    );
  }
  return false;
}

/**
 * Why this object literal cannot be read as a descriptor, when it looks like
 * one but is not of the plain `{ domain, service, … }` shape the scan reads:
 * a quoted or computed `domain`/`service` key, or a spread next to one that
 * could carry the other (`spreadIsHarmless`). `undefined` when it is plain, or no
 * descriptor at all.
 */
function unreadableDescriptor(obj: ts.ObjectLiteralExpression, sentTo: string | undefined): string | undefined {
  const keys = obj.properties.map(plainKey);
  const hasDomain = keys.includes("domain");
  const hasService = keys.includes("service");
  const spread = obj.properties.some((p) => ts.isSpreadAssignment(p) && !spreadIsHarmless(p.expression));
  const odd = obj.properties.filter(oddDescriptorKey);
  const sender = sentTo !== undefined && SENDERS.has(sentTo);
  if (odd.length > 0 && (hasDomain || hasService || spread || sender || odd.some((p) => p.name?.getText().includes("service")))) {
    return `a descriptor key written as ${odd.map((p) => p.name?.getText()).join(", ")}; write \`domain\` and \`service\` as plain keys`;
  }
  if (spread && (hasDomain || hasService)) return "a descriptor built with a spread; write domain and service out in the literal";
  if (sender && spread) return `a spread handed to ${sentTo}; write domain and service out in the literal`;
  if (sender && hasDomain !== hasService) return `a descriptor with only ${hasDomain ? "domain" : "service"} handed to ${sentTo}`;
  return undefined;
}

function property(obj: ts.ObjectLiteralExpression, key: string): ts.Expression | undefined {
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === key) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === key) return p.name;
  }
  return undefined;
}

interface Collected {
  pairs: Map<string, string[]>; // "domain.service" → where
  problems: string[];
  rendered: number;
  hits: Set<string>;
}

function collectStatically(): Collected {
  const pairs = new Map<string, string[]>();
  const problems: string[] = [];
  const hits = new Set<string>();
  let rendered = 0;
  for (const full of sourceFiles(ROOT)) {
    const rel = relative(ROOT, full);
    if (SKIP.some((s) => rel.startsWith(s))) continue;
    const text = readFileSync(full, "utf8");
    if (!/\bdomain\b/.test(text) || !/\bservice\b/.test(text)) continue;
    const file = parse(full);
    const sheet = rel === ENTITY_ACTIONS ? dispatcherDomains(file) : undefined;
    walk(file, (n) => {
      if (!ts.isObjectLiteralExpression(n)) return;
      const parent = n.parent;
      const sentTo = ts.isCallExpression(parent) && parent.arguments.includes(n) ? calleeName(parent) : undefined;
      const unreadable = unreadableDescriptor(n, sentTo);
      if (unreadable) {
        problems.push(`${rel}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${unreadable}`);
        return;
      }
      const domainExpr = property(n, "domain");
      const serviceExpr = property(n, "service");
      if (!domainExpr || !serviceExpr) return;
      const where = `${rel}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const call = n.parent;
      if (!ts.isCallExpression(call) || !call.arguments.includes(n)) {
        problems.push(`${where}: a descriptor not passed straight to a call; teach this spec where it goes`);
        return;
      }
      const callee = calleeName(call);
      if (callee && READERS.has(callee)) return;
      if (!callee || !SENDERS.has(callee)) {
        problems.push(`${where}: a descriptor handed to ${callee ?? "?"}; add it to SENDERS or READERS`);
        return;
      }
      const top = topLevelName(n);
      try {
        let domains: string[];
        if (ts.isStringLiteral(domainExpr)) {
          domains = [domainExpr.text];
        } else {
          const key = `${rel}:${top?.name}`;
          const byCase = enclosingDomainCase(n);
          const routed = top && sheet?.get(top.name);
          const manual = DYNAMIC_DOMAINS[key];
          if (manual === "rendered") {
            rendered += 1;
            hits.add(key);
            return;
          }
          if (byCase) domains = byCase;
          else if (routed) domains = [...routed];
          else if (manual) {
            hits.add(key);
            domains = [...manual.domains];
          } else throw new Unresolved(`domain ${domainExpr.getText()} in ${key}`);
        }
        const services = literals(serviceExpr, top?.body ?? file);
        for (const d of domains) {
          for (const s of services) {
            const pair = `${d}.${s}`;
            pairs.set(pair, [...(pairs.get(pair) ?? []), where]);
          }
        }
      } catch (err) {
        if (err instanceof Unresolved) problems.push(`${where}: cannot resolve ${err.message}`);
        else throw err;
      }
    });
  }
  return { pairs, problems, rendered, hits };
}

/** The sheet's dispatcher, read once: component → the domains routed to it. */
const SHEET_ROUTES = dispatcherDomains(parse(join(ROOT, ENTITY_ACTIONS)));

/**
 * Every call of a DYNAMIC_DOMAINS hook's method in the screens' code →
 * the domains of the entity it is handed. Unresolvable shapes are problems.
 */
function dynamicCallerDomains(hook: string, method: string): { domains: Set<string>; callers: number; problems: string[] } {
  const domains = new Set<string>();
  const problems: string[] = [];
  let callers = 0;
  for (const full of sourceFiles(ROOT)) {
    const rel = relative(ROOT, full);
    if (SKIP.some((s) => rel.startsWith(s))) continue;
    if (!readFileSync(full, "utf8").includes(hook)) continue;
    const file = parse(full);
    const at = (n: ts.Node) => `${rel}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    walk(file, (n) => {
      if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || n.expression.text !== hook) return;
      callers += 1;
      const decl = n.parent;
      const top = topLevelName(n);
      const scope = top?.body ?? file;
      // How the method is reached from here: `const { toggle } = hook()` → toggle(…); `const h = hook()` → h.toggle(…).
      let matches: (call: ts.CallExpression) => boolean;
      if (ts.isVariableDeclaration(decl) && ts.isObjectBindingPattern(decl.name)) {
        const local = decl.name.elements.find((el) => (el.propertyName ?? el.name).getText() === method)?.name.getText();
        if (!local) return;
        matches = (c) => ts.isIdentifier(c.expression) && c.expression.text === local;
      } else if (ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name)) {
        const local = decl.name.text;
        matches = (c) =>
          ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === method && c.expression.expression.getText() === local;
      } else {
        problems.push(`${at(n)}: ${hook}() used in a shape this spec cannot follow`);
        return;
      }
      walk(scope, (c) => {
        if (!ts.isCallExpression(c) || !matches(c)) return;
        const arg = c.arguments[0];
        if (arg && ts.isStringLiteralLike(arg) && arg.text.includes(".")) {
          domains.add(arg.text.split(".")[0]);
          return;
        }
        const byCase = enclosingDomainCase(c);
        const routed = rel === ENTITY_ACTIONS && top ? SHEET_ROUTES.get(top.name) : undefined;
        const found = byCase ?? (routed ? [...routed] : undefined);
        if (!found) {
          problems.push(`${at(c)}: cannot tell the domain of ${method}(${arg?.getText() ?? ""})`);
          return;
        }
        found.forEach((d) => domains.add(d));
      });
    });
  }
  return { domains, callers, problems };
}

const allowedPairs = () => Object.entries(SCREEN_SERVICES).flatMap(([d, list]) => list.map((s) => `${d}.${s}`));

test.describe("static: what the app's code sends", () => {
  const collected = collectStatically();

  test("every descriptor is resolved to literal domains and services", () => {
    expect(collected.problems).toEqual([]);
    expect(collected.pairs.size).toBeGreaterThan(100);
    // The tile's own descriptors are left to the render test below.
    expect(collected.rendered).toBeGreaterThan(0);
    expect([...collected.hits].sort()).toEqual(Object.keys(DYNAMIC_DOMAINS).sort());
  });

  test("a hook whose domain comes from the entity lists exactly the domains its callers hand it", () => {
    const problems: string[] = [];
    for (const [key, entry] of Object.entries(DYNAMIC_DOMAINS)) {
      if (entry === "rendered") continue;
      const hook = key.slice(key.lastIndexOf(":") + 1);
      const found = dynamicCallerDomains(hook, entry.method);
      problems.push(...found.problems);
      if (found.callers === 0) problems.push(`${key}: nobody calls it; drop the hook and its entry`);
      const got = [...found.domains].sort().join(", ");
      const listed = [...entry.domains].sort().join(", ");
      if (got !== listed) problems.push(`${key}: its callers hand it [${got}], the entry lists [${listed}]`);
    }
    expect(problems).toEqual([]);
  });

  test("every pair the screens send is on the allowlist", () => {
    const missing = [...collected.pairs.entries()]
      .filter(([pair]) => {
        const [domain, service] = pair.split(".");
        return !screenMayCall(domain, service);
      })
      .map(([pair, where]) => `${pair} (${where.join(", ")})`);
    expect(missing).toEqual([]);
  });

  test("every pair on the allowlist is sent by something", () => {
    expect(allowedPairs().filter((pair) => !collected.pairs.has(pair))).toEqual([]);
  });

  test("known controls are found, so the scan is not vacuous", () => {
    for (const pair of [
      "light.turn_off", // room-status All off
      "homeassistant.turn_on", // the sheet's fallback
      "climate.set_hvac_mode", // a wrapper's argument
      "cover.open_cover_tilt", // tiltService
      "media_player.play_media", // the media plugin
      "automation.trigger",
      "input_datetime.set_datetime",
      "date.set_value", // a case of the sheet's own switch on the domain
      "switch.turn_on", // useToggleEntity
    ]) {
      expect(collected.pairs.has(pair), pair).toBe(true);
    }
    expect(collected.pairs.has("input_datetime.set_value")).toBe(false);
  });
});

test.describe("rendered: what the room-screen tile sends", () => {
  type Tiles = typeof import("../src/components/home-assistant/entity-tile");

  const sheetDomains = (() => {
    const map = dispatcherDomains(parse(join(ROOT, ENTITY_ACTIONS)));
    return [...new Set([...map.values()].flatMap((s) => [...s]))];
  })();

  const STATES = ["on", "off", "locked", "unlocked", "open", "closed", "opening", "playing", "paused", "idle", "heat", "5", "a", "unknown"];
  const ATTRIBUTES = {
    supported_features: 0x7fffffff,
    temperature: 20,
    min_temp: 7,
    max_temp: 30,
    target_temp_step: 0.5,
    current_position: 40,
    options: ["a", "b"],
    mode: "box",
    min: 0,
    max: 10,
    step: 1,
  };

  test("every control on a tile of any domain sends an allowed pair", async () => {
    const dom = await domRender();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    for (const key of Object.keys(require.cache)) {
      if (/[\\/]@radix-ui[\\/]|[\\/]src[\\/](components|hooks)[\\/]/.test(key)) delete require.cache[key];
    }
    const tiles = require("../src/components/home-assistant/entity-tile") as Tiles;
    const sent: HAServiceCall[] = [];
    const run = async (_id: string, _expected: string | null, call: HAServiceCall) => {
      sent.push(call);
      return true;
    };
    const intl: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = { locale: "en", messages: en, timeZone: "UTC" };
    const domains = [...sheetDomains, "group", "tesla_custom"];
    expect(domains.length).toBeGreaterThan(30);
    try {
      for (const domain of domains) {
        for (const state of STATES) {
          const id = `${domain}.probe`;
          const e: HAEntity = {
            entity_id: id,
            domain,
            name: id,
            state,
            attributes: { friendly_name: id, ...ATTRIBUTES },
            last_changed: "2026-12-07T10:00:00Z",
          };
          const common = { entityId: id, entity: e, displayState: state === "unknown" ? undefined : state, unconfirmed: false, name: id, loading: false, run, runTapTwice: false };
          // A chip is drawn only for what the scenes row takes (room-rows.ts scenesOf).
          const chip = scenesOf([{ entity_id: id, name: id, position: 0 } as unknown as CatalogueItem], []).length > 0;
          for (const node of [
            createElement(tiles.EntityTile, { ...common, size: "regular", onOpen: () => {} }),
            ...(chip ? [createElement(tiles.RunChip, common)] : []),
          ]) {
            await dom.render(createElement(QueryClientProvider, { client }, createElement(NextIntlClientProvider, intl as ComponentProps<typeof NextIntlClientProvider>, node)));
            const controls = Array.from(
              dom.document.querySelectorAll<HTMLElement>("button, [role='switch'], select"),
            ).filter((el) => !el.hasAttribute("data-tile-open"));
            for (const el of controls) {
              if (el instanceof dom.window.HTMLSelectElement) {
                const option = Array.from(el.options).find((o) => !o.disabled && o.value !== el.value);
                if (!option) continue;
                await act(async () => {
                  el.value = option.value;
                  el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
                });
              } else {
                await act(async () => el.click());
              }
            }
            await dom.render(null);
          }
        }
      }
    } finally {
      dom.close();
      client.clear();
    }
    const pairs = new Set(sent.map((c) => `${c.domain}.${c.service}`));
    // Not vacuous: the tile's kinds all fired.
    for (const pair of [
      "light.turn_on",
      "scene.turn_on",
      "button.press",
      "lock.unlock",
      "cover.stop_cover",
      "valve.open_valve",
      "media_player.media_play_pause",
      "climate.set_temperature",
      "number.set_value",
      "select.select_option",
    ]) {
      expect(pairs.has(pair), pair).toBe(true);
    }
    const missing = [...pairs].filter((pair) => {
      const [domain, service] = pair.split(".");
      return !screenMayCall(domain, service);
    });
    expect(missing).toEqual([]);
  });
});
