import ts from "typescript";
import { isApplicable } from "./applicability.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";
import { inheritedMethods, type Hierarchy } from "./hierarchy.js";
import { callerWithin, receiverOf, resolveMethod, type CalledName } from "./resolve.js";
import type { UnresolvedCalls } from "./unresolved-calls.js";

/**
 * Adds the `calls` edges of the file: one per call site, never two identical ones. A call inside a
 * method that names its target but gets no edge is counted in `unresolved`.
 */
export function collectCalls(
  unit: SourceUnit,
  draft: GraphDraft,
  checker: ts.TypeChecker,
  imported: ReadonlySet<string>,
  unresolved: UnresolvedCalls,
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

  const visitCall = (call: ts.CallExpression, caller: string) => {
    const callee = calleeOf(call);
    const name = calledName(callee);
    if (!name) {
      // `x[key]()`: a member call whose target is unknown. `f()()` and the like name nothing.
      if (ts.isElementAccessExpression(callee)) unresolved.counts.untypedReceiver++;
      return;
    }
    const { resolved, ids, single } = resolveMethod(name, checker, draft);
    const isSuper = receiverOf(name)?.kind === ts.SyntaxKind.SuperKeyword;
    const homonyms = resolved || isSuper ? [] : candidates(name, draft, checker, imported);
    const targets = isSuper ? inheritedMethods(name, ids, draft, hierarchy)
      : resolved ? ids : homonyms.filter((id) => isApplicable(call, id, draft, checker));
    for (const id of targets) addCall(call, caller, id, single);
    if (targets.length) return;
    if (homonyms.length) unresolved.counts.discardedIncompatible++;
    else unresolved.addWithoutCandidate(name);
  };

  const visit = (node: ts.Node, outer: string | undefined) => {
    const caller = callerWithin(node, outer, draft);
    if (caller && ts.isCallExpression(node)) visitCall(node, caller);
    ts.forEachChild(node, (child) => visit(child, caller));
  };
  visit(unit.sf, undefined);
}

/** Called expression, without parentheses and `!`. */
function calleeOf(call: ts.CallExpression): ts.Expression {
  let callee: ts.Expression = call.expression;
  while (ts.isParenthesizedExpression(callee) || ts.isNonNullExpression(callee)) callee = callee.expression;
  return callee;
}

/** `m` in `x.m()`, `x["m"]()` and `m()`; other callee forms have no name to resolve. */
function calledName(callee: ts.Expression): CalledName | undefined {
  if (ts.isPropertyAccessExpression(callee)) return callee.name;
  if (ts.isElementAccessExpression(callee)) {
    return ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression : undefined;
  }
  return ts.isIdentifier(callee) ? callee : undefined;
}

/**
 * Methods an unresolved `x.m()` could reach: homonyms in the imported files. A bare `m()` or a
 * `#private` name cannot reach a member of another file, and `x.m()` cannot reach a free function.
 * A receiver whose type is known, and lacks the member, has no candidate either.
 */
function candidates(
  name: CalledName,
  draft: GraphDraft,
  checker: ts.TypeChecker,
  imported: ReadonlySet<string>,
): string[] {
  const receiver = receiverOf(name);
  if (ts.isPrivateIdentifier(name) || !receiver) return [];
  // A type that is not found (package not installed) is `any` for the checker.
  if (!(checker.getTypeAtLocation(receiver).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))) return [];
  return [...imported].flatMap((abs) => draft.memberNamed(abs, name.text) ?? []);
}
