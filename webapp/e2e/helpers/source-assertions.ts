import ts from "typescript";

/**
 * How many of a spec's assertions look at the app's source as text:
 * `expect(readFileSync("src/…")).toContain(…)`, also when the text went
 * through variables and functions of the spec first. source-reading.spec.ts
 * holds each older spec to the number it has.
 *
 * Followed by name and scope, not by value, so it is an estimate that errs
 * on the high side: a list built from file names under src/ counts too.
 */
const READS = /^(?:readFileSync|readdirSync|readFile|readdir)$/;
/** Spec helpers whose exports are the app's source already. */
const SOURCE_HELPERS = /(?:route-source|used-messages)$/;
const SOURCE_PATH = /^(?:(?:.*\/)?src(?:\/.*)?|(?:\.\.\/)*(?:app|components|hooks|lib|plugins|features)\/.*\.tsx?)$/;

const READ = 1;
const SOURCE = 2;
const SOURCE_TEXT = READ | SOURCE;

export function countSourceAssertions(files: string[]): Map<string, number> {
  const program = ts.createProgram(files, { noResolve: true, noLib: true, types: [] });
  const checker = program.getTypeChecker();
  return new Map(files.map((file) => [file, countIn(program.getSourceFile(file)!, checker)]));
}

function countIn(spec: ts.SourceFile, checker: ts.TypeChecker): number {
  /** What a name of the spec holds: something read from a file, a path under src/, or both. */
  const holds = new Map<ts.Symbol, number>();

  const partsOf = (node: ts.Node): number => {
    if (ts.isIdentifier(node)) {
      if (READS.test(node.text)) return READ;
      const { parent } = node;
      if ((ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) && parent.name === node) return 0;
      const symbol = checker.getSymbolAtLocation(node);
      return (symbol && holds.get(symbol)) ?? 0;
    }
    if (ts.isStringLiteralLike(node)) return SOURCE_PATH.test(node.text) ? SOURCE : 0;
    if (ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) return /^\S*\bsrc\/\S*$/.test(node.text) ? SOURCE : 0;
    // The module itself, not its text.
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(spec) === "require")) return 0;
    let parts = 0;
    ts.forEachChild(node, (child) => void (parts |= partsOf(child)));
    return parts;
  };

  let changed = true;
  const note = (name: ts.BindingName, parts: number): void => {
    if (!ts.isIdentifier(name)) {
      for (const element of name.elements) if (ts.isBindingElement(element)) note(element.name, parts);
      return;
    }
    const symbol = checker.getSymbolAtLocation(name);
    const before = (symbol && holds.get(symbol)) ?? 0;
    if (!symbol || (before | parts) === before) return;
    holds.set(symbol, before | parts);
    changed = true;
  };
  const follow = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && SOURCE_HELPERS.test(node.moduleSpecifier.text)) {
      const names = node.importClause?.namedBindings;
      if (names && ts.isNamedImports(names)) for (const { name } of names.elements) note(name, SOURCE_TEXT);
    } else if (ts.isVariableDeclaration(node)) {
      const loop = node.parent.parent;
      const value = node.initializer ?? (ts.isForOfStatement(loop) ? loop.expression : undefined);
      if (value) note(node.name, partsOf(value));
    } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      note(node.name, partsOf(node.body));
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      note(node.left, partsOf(node.right));
    }
    ts.forEachChild(node, follow);
  };
  while (changed) {
    changed = false;
    follow(spec);
  }

  let count = 0;
  const look = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && /^expect(?:\.soft)?$/.test(node.expression.getText(spec)) && node.arguments.length > 0) {
      if (partsOf(node.arguments[0]) === SOURCE_TEXT) count++;
    }
    ts.forEachChild(node, look);
  };
  look(spec);
  return count;
}
