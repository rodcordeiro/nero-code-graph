import ts from "typescript";
import { makeNodeId } from "../../contracts/node-id.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";

/**
 * Adds the `class` nodes (classes and interfaces) and `method` nodes (their callable members and
 * the module-level functions) declared in the file, with their containment edges.
 */
export function collectNodes(unit: SourceUnit, draft: GraphDraft, checker: ts.TypeChecker): void {
  addCallables(unit, draft, unit.sf.statements.flatMap(topLevelFunctions));
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node) && node.name) {
      addClass(unit, draft, node, node.name.text, node.members.filter(isCallableMember));
    } else if (ts.isInterfaceDeclaration(node)) {
      const members = node.members.filter((member) => isCallableSignature(member, checker));
      addClass(unit, draft, node, node.name.text, members);
    }
    ts.forEachChild(node, visit);
  };
  visit(unit.sf);
}

/** Named functions a module-level statement declares: `function f` and `const`/`let f = <function>`. */
function topLevelFunctions(statement: ts.Statement): ts.Declaration[] {
  if (ts.isFunctionDeclaration(statement)) return [statement];
  if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.BlockScoped)) return [];
  return statement.declarationList.declarations.filter(({ initializer }) => isFunctionValue(initializer));
}

function isCallableMember(member: ts.ClassElement): boolean {
  return ts.isMethodDeclaration(member) || ts.isAccessor(member) ||
    (ts.isPropertyDeclaration(member) && isFunctionValue(member.initializer));
}

/** Interface method, or property whose type can be called (`() => void`, an alias of it, optional or nullable). */
function isCallableSignature(member: ts.TypeElement, checker: ts.TypeChecker): boolean {
  if (ts.isMethodSignature(member)) return true;
  return ts.isPropertySignature(member) &&
    checker.getTypeAtLocation(member).getNonNullableType().getCallSignatures().length > 0;
}

/** Arrow function or function expression, even inside parentheses or a type assertion. */
function isFunctionValue(value: ts.Expression | undefined): boolean {
  while (value && (ts.isParenthesizedExpression(value) || ts.isAssertionExpression(value) ||
    ts.isSatisfiesExpression(value))) value = value.expression;
  return value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
}

function addClass(
  unit: SourceUnit,
  draft: GraphDraft,
  node: ts.ClassDeclaration | ts.InterfaceDeclaration,
  name: string,
  members: readonly ts.Declaration[],
): void {
  const { file, fileId } = unit;
  const classId = makeNodeId({ kind: "class", relativePath: file, symbol: name });
  const line = lineOf(unit, node);
  draft.addClass({ id: classId, kind: "class", name, location: { file, line }, language: "typescript" }, node);
  draft.edges.push({
    from: fileId, to: classId, kind: "contains", provenance: "EXTRACTED", evidence: { file, line },
  });
  addCallables(unit, draft, members, classId);
}

/**
 * Adds one `method` node per logical declaration: overload signatures with their implementation,
 * or a `get`/`set` pair, anchored on the first one with a body (or the first when bodiless).
 *
 * @param classId class that owns them; without it they are functions contained by the file.
 */
function addCallables(
  unit: SourceUnit,
  draft: GraphDraft,
  declarations: readonly ts.Declaration[],
  classId?: string,
): void {
  const groups = new Map<string, ts.Declaration[]>();
  for (const declaration of declarations) {
    const name = ts.getNameOfDeclaration(declaration);
    if (!name || !ts.isMemberName(name)) continue;
    // `#x`/`x`, static/instance and different forms are unrelated: separate groups collapse the id.
    const isStatic = (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Static) !== 0;
    const form = ts.isAccessor(declaration) ? "accessor" : declaration.kind;
    const key = `${isStatic} ${form} ${name.text}`;
    groups.set(key, [...(groups.get(key) ?? []), declaration]);
  }
  for (const group of groups.values()) addCallable(unit, draft, group, classId);
}

function addCallable(unit: SourceUnit, draft: GraphDraft, group: readonly ts.Declaration[], classId?: string): void {
  const { file, fileId } = unit;
  const anchor = group.find((declaration) => (declaration as ts.FunctionLikeDeclaration).body) ?? group[0];
  // The id splits at its last `#`, so a `#private` symbol goes without it.
  const name = (ts.getNameOfDeclaration(anchor) as ts.MemberName).text.replace(/^#/, "");
  const id = makeNodeId({ kind: "method", relativePath: file, symbol: name });
  const line = lineOf(unit, anchor);
  draft.addMethod(unit, { id, kind: "method", name, location: { file, line }, language: "typescript" }, group, classId);
  draft.edges.push({
    from: classId ?? fileId, to: id, kind: classId ? "method" : "contains",
    provenance: "EXTRACTED", evidence: { file, line },
  });
}
