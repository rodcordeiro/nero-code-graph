import ts from "typescript";
import { inheritedMethods } from "./calls.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";
import type { Hierarchy } from "./hierarchy.js";
import { callerWithin, resolveMethod } from "./resolve.js";
import { receiverOf } from "./unresolved-calls.js";

const ASSIGNMENTS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
]);

/**
 * Adds the `dispatches` edges of the file's method groups: a local method or function referenced
 * without being called, as an argument, in `m.bind(...)` or assigned to a callback property. The
 * edge goes from the registering method to the referenced one, on the line of the reference.
 */
export function collectMethodGroups(
  unit: SourceUnit,
  draft: GraphDraft,
  checker: ts.TypeChecker,
  hierarchy: Hierarchy,
): void {
  const seen = new Set<string>();
  const visit = (node: ts.Node, outer: string | undefined) => {
    const caller = callerWithin(node, outer, draft);
    const name = caller && referencedName(node);
    if (caller && name && !isAccessorRead(name, checker)) {
      const { ids, single } = resolveMethod(name, checker, draft);
      const line = lineOf(unit, node);
      const isSuper = receiverOf(name)?.kind === ts.SyntaxKind.SuperKeyword;
      for (const to of isSuper ? inheritedMethods(name, ids, draft, hierarchy) : ids) {
        const key = `${caller}|${to}|${line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const certain = single && draft.isUniqueMethod(caller) && draft.isUniqueMethod(to);
        draft.edges.push({
          from: caller, to, kind: "dispatches", provenance: certain ? "INFERRED" : "AMBIGUOUS",
          evidence: { file: unit.file, line },
        });
      }
    }
    ts.forEachChild(node, (child) => visit(child, caller));
  };
  visit(unit.sf, undefined);
}

/** Name to resolve when `node` is a reference (`m`, `x.m`, or the `{ m }` shorthand) handed over as a callback. */
function referencedName(node: ts.Node): ts.MemberName | undefined {
  if (ts.isShorthandPropertyAssignment(node)) return isHandedOver(node.parent) ? node.name : undefined;
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return undefined;
  if (!isBound(node) && !isHandedOver(node)) return undefined;
  return ts.isIdentifier(node) ? node : node.name;
}

/** `m` in `m.bind(...)`. */
function isBound(value: ts.Expression): boolean {
  const outer = withWrappers(value);
  const access = outer.parent;
  return ts.isPropertyAccessExpression(access) && access.expression === outer && access.name.text === "bind" &&
    ts.isCallExpression(access.parent) && access.parent.expression === access;
}

/**
 * Whether the value is an argument (call or `new`) or is assigned to a property: `x.p = value`, a
 * JSX attribute, or a property of an object literal that is itself handed over.
 */
function isHandedOver(value: ts.Expression): boolean {
  const outer = withWrappers(value);
  const { parent } = outer;
  if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) return parent.arguments?.includes(outer) ?? false;
  if (ts.isPropertyAssignment(parent)) return parent.initializer === outer && isHandedOver(parent.parent);
  if (ts.isJsxExpression(parent)) return ts.isJsxAttribute(parent.parent);
  return ts.isBinaryExpression(parent) && parent.right === outer && ASSIGNMENTS.has(parent.operatorToken.kind) &&
    (ts.isPropertyAccessExpression(parent.left) || ts.isElementAccessExpression(parent.left));
}

/** The outermost expression that is still `value`: parentheses, type assertions, `satisfies` and `!`. */
function withWrappers(value: ts.Expression): ts.Expression {
  let outer = value;
  while (ts.isParenthesizedExpression(outer.parent) || ts.isAssertionExpression(outer.parent) ||
    ts.isSatisfiesExpression(outer.parent) || ts.isNonNullExpression(outer.parent)) outer = outer.parent;
  return outer;
}

/** Using a `get x` as a value runs it: what is handed over is its result, not the accessor. */
function isAccessorRead(name: ts.MemberName, checker: ts.TypeChecker): boolean {
  return checker.getSymbolAtLocation(name)?.declarations?.some((declaration) => ts.isAccessor(declaration)) ?? false;
}
