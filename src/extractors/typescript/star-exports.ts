import ts from "typescript";

/**
 * Everything the exported name behind `symbol` may stand for. The checker keeps only the first of the
 * modules that a barrel re-exports with `export *` under the same name; this follows all of them.
 *
 * @param symbol a reference before its aliases are followed (`f` of `import { f } from "./barrel"`).
 */
export function exportTargets(symbol: ts.Symbol, checker: ts.TypeChecker, seen = new Set<ts.Symbol>()): ts.Symbol[] {
  if (!(symbol.flags & ts.SymbolFlags.Alias)) return [symbol];
  if (seen.has(symbol)) return [];
  seen.add(symbol);
  for (const declaration of symbol.declarations ?? []) {
    if (!ts.isImportSpecifier(declaration) && !ts.isExportSpecifier(declaration)) continue;
    const specifier = ts.isImportSpecifier(declaration)
      ? declaration.parent.parent.parent.moduleSpecifier
      : declaration.parent.parent.moduleSpecifier;
    const module = specifier && checker.getSymbolAtLocation(specifier);
    if (module) return moduleExports(module, (declaration.propertyName ?? declaration.name).text, checker, seen);
  }
  const next = checker.getImmediateAliasedSymbol(symbol);
  return next ? exportTargets(next, checker, seen) : [];
}

/** {@link exportTargets} of the export called `name`: its own, else those of every `export *` of the module. */
export function moduleExports(
  module: ts.Symbol,
  name: string,
  checker: ts.TypeChecker,
  seen = new Set<ts.Symbol>(),
): ts.Symbol[] {
  const targets = new Set<ts.Symbol>();
  const visited = new Set<ts.Symbol>();
  const visit = (current: ts.Symbol) => {
    if (visited.has(current)) return;
    visited.add(current);
    const own = current.exports?.get(ts.escapeLeadingUnderscores(name));
    if (own) {
      for (const target of exportTargets(own, checker, seen)) targets.add(target);
      return;
    }
    for (const star of current.exports?.get(ts.InternalSymbolName.ExportStar)?.declarations ?? []) {
      const specifier = ts.isExportDeclaration(star) ? star.moduleSpecifier : undefined;
      const next = specifier && checker.getSymbolAtLocation(specifier);
      if (next) visit(next);
    }
  };
  visit(module);
  return [...targets];
}
