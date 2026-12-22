import ts from "typescript";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";
import type { Hierarchy } from "./hierarchy.js";
import { callerWithin, resolveMethod } from "./resolve.js";

/** Adds the `calls` edges of the file: one per call site, never two identical ones. */
export function collectCalls(
  unit: SourceUnit,
  draft: GraphDraft,
  checker: ts.TypeChecker,
  imported: ReadonlySet<string>,
  hierarchy: Hierarchy,
): void {
  const seen = new Set<string>();
  const addCall = (call: ts.CallExpression, from: string, to: string, confirmed: boolean) => {
    const provenance = confirmed && draft.isUniqueMethod(from) && draft.isUniqueMethod(to) ? "EXTRACTED" : "AMBIGUOUS";
    const line = lineOf(unit, call);
    const key = `${from}|${to}|${line}|${provenance}`;
    if (seen.has(key)) return;
    seen.add(key);
    draft.edges.push({ from, to, kind: "calls", provenance, evidence: { file: unit.file, line } });
  };

  const visit = (node: ts.Node, outer: string | undefined) => {
    const caller = callerWithin(node, outer, draft);
    const name = caller && ts.isCallExpression(node) ? calledName(node) : undefined;
    if (caller && name) {
      const { resolved, ids, single } = resolveMethod(name, checker, draft);
      const targets = isSuperMember(name) ? inheritedMethods(name, ids, draft, hierarchy)
        : resolved ? ids : candidates(name, draft, imported);
      for (const id of targets) {
        addCall(node as ts.CallExpression, caller, id, single);
      }
    }
    ts.forEachChild(node, (child) => visit(child, caller));
  };
  visit(unit.sf, undefined);
}

/** `m` in `x.m()` and `m()`; other callee forms have no name to resolve. */
function calledName(call: ts.CallExpression): ts.MemberName | undefined {
  if (ts.isPropertyAccessExpression(call.expression)) return call.expression.name;
  return ts.isIdentifier(call.expression) ? call.expression : undefined;
}

/** Whether the name is `m` in `super.m`. */
export function isSuperMember(name: ts.MemberName): boolean {
  return ts.isPropertyAccessExpression(name.parent) && name.parent.expression.kind === ts.SyntaxKind.SuperKeyword;
}

/**
 * Of the methods `super.m` resolves to, those declared up the local base classes. Past an external
 * base or a mixin nothing is certain: no edge, and never a candidate by name.
 */
export function inheritedMethods(name: ts.Node, ids: string[], draft: GraphDraft, hierarchy: Hierarchy): string[] {
  let scope = name.parent;
  // In an object literal, `super` is the literal's prototype and not the base class.
  while (scope && !ts.isClassLike(scope) && !ts.isObjectLiteralExpression(scope)) scope = scope.parent;
  if (!scope || !ts.isClassLike(scope)) return [];
  const bases = new Set<ts.Node>(hierarchy.baseChain(scope).flatMap((base) => base.declarations));
  return ids.filter((id) => draft.declarationsOf(id).some((declaration) => bases.has(declaration.parent)));
}

/**
 * Methods an unresolved `x.m()` could reach: homonyms in the imported files. A bare `m()` or a
 * `#private` name cannot reach a member of another file, and `x.m()` cannot reach a free function.
 */
function candidates(name: ts.MemberName, draft: GraphDraft, imported: ReadonlySet<string>): string[] {
  if (!ts.isIdentifier(name) || !ts.isPropertyAccessExpression(name.parent)) return [];
  return [...imported].flatMap((abs) => draft.memberNamed(abs, name.text) ?? []);
}
