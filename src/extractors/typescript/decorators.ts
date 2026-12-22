import ts from "typescript";

/** Name of a decorator as its module exports it, through a namespace (`common.Get()`) or an import alias. */
export function decoratorName({ expression }: ts.Decorator, checker: ts.TypeChecker): string {
  const name = nameOf(ts.isCallExpression(expression) ? expression.expression : expression);
  const imported = checker.getSymbolAtLocation(name)?.declarations?.find(ts.isImportSpecifier)?.propertyName;
  return (imported ?? name).getText().trim();
}

/** `C` in `ns.C`; the expression itself otherwise. */
export function nameOf(expression: ts.Expression): ts.Node {
  return ts.isPropertyAccessExpression(expression) ? expression.name : expression;
}
