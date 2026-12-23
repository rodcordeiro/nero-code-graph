import ts from "typescript";
import type { GraphDraft, SourceUnit } from "./graph-draft.js";
import { symbolAt } from "./resolve.js";

/** Assignments that may put another function in their target; the arithmetic ones cannot. */
export const FUNCTION_ASSIGNMENTS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
]);

/**
 * Marks in the draft the `let` and class properties, declared with a function, that the file assigns
 * again. Run it on every file, with all nodes collected, before the passes that resolve calls. A
 * method (`this.m = this.m.bind(this)`) and an interface member keep their declaration as target.
 */
export function collectReassignments(unit: SourceUnit, draft: GraphDraft, checker: ts.TypeChecker): void {
  const visit = (node: ts.Node) => {
    for (const name of assignedNames(node)) {
      for (const declaration of symbolAt(name, checker)?.declarations ?? []) {
        if (ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration)) draft.markReassigned(declaration);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(unit.sf);
}

/** Names that `node`, as an assignment or a `for (x of xs)`, gives a new value. */
function assignedNames(node: ts.Node): ts.Node[] {
  if (ts.isBinaryExpression(node)) return FUNCTION_ASSIGNMENTS.has(node.operatorToken.kind) ? namesIn(node.left) : [];
  return ts.isForOfStatement(node) && !ts.isVariableDeclarationList(node.initializer) ? namesIn(node.initializer) : [];
}

/** Names in an assignment target. */
function namesIn(target: ts.Expression): ts.Node[] {
  let inner = target;
  while (ts.isParenthesizedExpression(inner) || ts.isNonNullExpression(inner) || ts.isAssertionExpression(inner) ||
    ts.isSatisfiesExpression(inner)) inner = inner.expression;
  if (ts.isIdentifier(inner)) return [inner];
  if (ts.isPropertyAccessExpression(inner)) return [inner.name];
  if (ts.isElementAccessExpression(inner)) {
    return ts.isStringLiteralLike(inner.argumentExpression) ? [inner.argumentExpression] : [];
  }
  if (ts.isSpreadElement(inner)) return namesIn(inner.expression);
  if (ts.isBinaryExpression(inner)) return namesIn(inner.left);
  if (ts.isArrayLiteralExpression(inner)) return inner.elements.flatMap(namesIn);
  if (!ts.isObjectLiteralExpression(inner)) return [];
  return inner.properties.flatMap((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return [property.name];
    if (ts.isPropertyAssignment(property)) return namesIn(property.initializer);
    return ts.isSpreadAssignment(property) ? namesIn(property.expression) : [];
  });
}
