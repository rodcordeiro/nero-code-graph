import ts from "typescript";
import type { GraphDraft } from "./graph-draft.js";

/** What the checker says about a referenced name. */
export type MethodResolution = {
  /** False when the checker has no symbol: only then may a pass fall back to name candidates. */
  resolved: boolean;
  /** Local `method` nodes among the declarations; empty for external or non-node targets. */
  ids: string[];
  /** One declared target: a single node id, and no declaration outside the graph. */
  single: boolean;
};

/** Symbol a name refers to, through import and re-export aliases; absent when the checker does not know it. */
export function symbolOf(name: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  // In `{ m }` the name declares a property and references a value: only the value is a target.
  let symbol = ts.isShorthandPropertyAssignment(name.parent)
    ? checker.getShorthandAssignmentValueSymbol(name.parent)
    : checker.getSymbolAtLocation(name);
  if (!symbol && ts.isStringLiteralLike(name) && ts.isElementAccessExpression(name.parent)) {
    // The checker looks `x["m"]` up in the type of `x` as it is, `undefined` included.
    symbol = checker.getTypeAtLocation(name.parent.expression).getNonNullableType().getProperty(name.text);
  }
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol && !checker.isUnknownSymbol(symbol) ? symbol : undefined;
}

/**
 * Resolves a name to local `method` nodes through the checker, following import and re-export
 * aliases. Several declarations (union, intersection, merged interfaces) give several ids.
 */
export function resolveMethod(name: ts.Node, checker: ts.TypeChecker, draft: GraphDraft): MethodResolution {
  const symbol = symbolOf(name, checker);
  if (!symbol) return { resolved: false, ids: [], single: false };
  const targets = new Set((symbol.declarations ?? []).map((declaration) => draft.methodIdOf(declaration)));
  const ids = [...targets].filter((id) => id !== undefined);
  return { resolved: true, ids, single: targets.size === 1 && ids.length === 1 };
}

/**
 * `method` node that owns the code inside `node`, given the owner of the code around it. A method
 * node owns its body; constructors, other field initializers, `static` blocks and decorators (which
 * run when the class is defined) have no owner; anything else (lambdas, nested functions and
 * classes, object literals) stays with the outer owner.
 */
export function callerWithin(node: ts.Node, outer: string | undefined, draft: GraphDraft): string | undefined {
  const own = draft.methodIdOf(node);
  if (own) return own;
  return ts.isConstructorDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isClassStaticBlockDeclaration(node) ||
    ts.isDecorator(node) ? undefined : outer;
}
