import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * Which source files and packages a file pulls in, by reading the imports.
 * `import type` and `import()` are told apart from a static import: the first
 * is gone after compiling, the second is a chunk of its own, fetched later.
 *
 * It follows every re-export, so it sees at least what the bundler does; the
 * bundler may drop an unused one. The real sizes are checked on the build
 * (scripts/ci/check-first-load-js.mjs).
 */
const ROOT = join(__dirname, "../..");
const SRC = join(ROOT, "src");

export interface Parsed {
  source: ts.SourceFile;
  statics: string[];
  dynamics: string[];
}

const parsed = new Map<string, Parsed>();

/** A source file with its imports, parsed once. */
export function parse(file: string): Parsed {
  const known = parsed.get(file);
  if (known) return known;
  const source = ts.createSourceFile(
    file,
    /\.(json|css)$/.test(file) ? "" : readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const statics: string[] = [];
  const dynamics: string[] = [];
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s)) {
      const clause = s.importClause;
      const names = clause?.namedBindings;
      const onlyTypes =
        clause?.isTypeOnly ||
        (!!names && !clause?.name && ts.isNamedImports(names) && names.elements.length > 0 && names.elements.every((e) => e.isTypeOnly));
      if (!onlyTypes) statics.push((s.moduleSpecifier as ts.StringLiteral).text);
    } else if (ts.isExportDeclaration(s) && s.moduleSpecifier && !s.isTypeOnly) {
      const names = s.exportClause;
      if (names && ts.isNamedExports(names) && names.elements.every((e) => e.isTypeOnly)) continue;
      statics.push((s.moduleSpecifier as ts.StringLiteral).text);
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [target] = node.arguments;
      if (target && ts.isStringLiteralLike(target)) dynamics.push(target.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const result = { source, statics, dynamics };
  parsed.set(file, result);
  return result;
}

function resolveSource(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null;
  if (!base) return null;
  const found = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find(
    (f) => existsSync(f) && statSync(f).isFile(),
  );
  if (!found) throw new Error(`${relative(ROOT, from)} imports ${specifier}, which is not there`);
  return found;
}

export interface Reach {
  /** Source files, relative to webapp/. */
  files: string[];
  packages: string[];
  /** How a file or a package gets in, entry first; null when it does not. */
  chain(name: string): string[] | null;
}

/** Everything `entry` (relative to webapp/) reaches; with `dynamic`, what it may fetch later too, except `without` and what only that brings in. */
export function reach(entry: string, { dynamic = false, without = [] as string[] } = {}): Reach {
  const start = join(ROOT, entry);
  const files = new Map<string, string | null>([[start, null]]);
  const packages = new Map<string, string>();
  const queue = [start];
  const left = without.map((f) => join(ROOT, f));
  for (let file = queue.shift(); file; file = queue.shift()) {
    const { statics, dynamics } = parse(file);
    for (const specifier of dynamic ? [...statics, ...dynamics] : statics) {
      const target = resolveSource(file, specifier);
      if (target === null) {
        if (!packages.has(specifier)) packages.set(specifier, file);
      } else if (!files.has(target) && !left.includes(target)) {
        files.set(target, file);
        queue.push(target);
      }
    }
  }
  return {
    files: [...files.keys()].map((f) => relative(ROOT, f)),
    packages: [...packages.keys()],
    chain(name) {
      const steps: string[] = [];
      let at = packages.get(name) ?? (files.has(join(ROOT, name)) ? join(ROOT, name) : null);
      if (!at) return null;
      for (; at; at = files.get(at) ?? null) steps.push(relative(ROOT, at));
      if (packages.has(name)) steps.unshift(name);
      return steps.reverse();
    },
  };
}
