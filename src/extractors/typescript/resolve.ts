import ts from "typescript";
import { SAMPLE_LIMIT, type SampledCount } from "../../contracts/types.js";
import type { GraphDraft } from "./graph-draft.js";
import { exportTargets, moduleExports } from "./star-exports.js";

/** Name of the called member or function: `m` in `x.m()`, `x["m"]()` and `m()`. */
export type CalledName = ts.MemberName | ts.StringLiteralLike;

/** `x` in `x.m()` and `x["m"]()`; absent in `m()`. */
export function receiverOf(name: CalledName): ts.Expression | undefined {
  const { parent } = name;
  const isMember = (ts.isPropertyAccessExpression(parent) && parent.name === name) ||
    (ts.isElementAccessExpression(parent) && parent.argumentExpression === name);
  return isMember ? parent.expression : undefined;
}

/** What the checker says about a referenced name. */
export type MethodResolution = {
  /** False when the checker has no symbol: only then may a pass fall back to name candidates. */
  resolved: boolean;
  /** Local `method` nodes among the declarations; empty for external or non-node targets. */
  ids: string[];
  /**
   * One declared target, and the name is sure to reach it: a single node id, no declaration outside
   * the graph, no assignment that replaces it and no mapped type in between.
   */
  single: boolean;
};

/** Symbol a name refers to, following import and re-export aliases; undefined when the checker has none. */
export function symbolAt(name: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  let symbol = referenceAt(name, checker);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol && !checker.isUnknownSymbol(symbol) ? symbol : undefined;
}

/** Symbol of the name itself, which may be an import or re-export alias. */
function referenceAt(name: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  // In `{ m }` the name declares a property and references a value: only the value is a target.
  const symbol = ts.isShorthandPropertyAssignment(name.parent)
    ? checker.getShorthandAssignmentValueSymbol(name.parent)
    : checker.getSymbolAtLocation(name);
  if (!symbol && ts.isStringLiteralLike(name) && ts.isElementAccessExpression(name.parent)) {
    // The checker looks `x["m"]` up in the type of `x` as it is, `undefined` included.
    return checker.getTypeAtLocation(name.parent.expression).getNonNullableType().getProperty(name.text);
  }
  return symbol;
}

/** The exports a name may reach through conflicting `export *`, in `f` or `ns.f`; empty without a conflict. */
function conflictingExports(name: CalledName, checker: ts.TypeChecker): ts.Symbol[] {
  const receiver = receiverOf(name);
  let targets: ts.Symbol[] = [];
  if (!receiver) {
    const reference = referenceAt(name, checker);
    if (reference) targets = exportTargets(reference, checker);
  } else {
    const owner = symbolAt(ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver, checker);
    if (owner && owner.flags & ts.SymbolFlags.ValueModule) targets = moduleExports(owner, name.text, checker);
  }
  return targets.length > 1 ? targets : [];
}

/** Type as its declaration gives it: `Repo<T>` for the instantiated `Repo<User>`; other types come back as they are. */
export function declaredType(type: ts.Type): ts.Type {
  return (type as Partial<ts.TypeReference>).target ?? type;
}

/**
 * Resolves a name to local `method` nodes through the checker, following import and re-export
 * aliases. Several declarations (union, intersection, merged interfaces, conflicting `export *`)
 * give several ids.
 */
export function resolveMethod(name: CalledName, checker: ts.TypeChecker, draft: GraphDraft): MethodResolution {
  const symbol = symbolAt(name, checker);
  if (!symbol) return { resolved: false, ids: [], single: false };
  const conflicting = conflictingExports(name, checker);
  const declarations = (conflicting.length ? conflicting : [symbol]).flatMap((target) => target.declarations ?? []);
  const targets = new Set(declarations.map((declaration) => draft.methodIdOf(declaration)));
  const ids = [...targets].filter((id) => id !== undefined);
  const single = targets.size === 1 && ids.length === 1 &&
    !declarations.some((declaration) => draft.isReassigned(declaration)) && !isMappedMember(name, checker);
  return { resolved: true, ids, single };
}

/**
 * Whether `x.m` takes `m` from a mapped type (`Pick`, `Partial`, `Remote<T>`). The checker gives such
 * a member the declarations of the original one, but the value may be any object of that shape.
 */
function isMappedMember(name: CalledName, checker: ts.TypeChecker): boolean {
  const receiver = receiverOf(name);
  return receiver !== undefined && !ts.isPrivateIdentifier(name) &&
    hasMappedMember(checker.getTypeAtLocation(receiver), name.text, checker);
}

function hasMappedMember(type: ts.Type, name: string, checker: ts.TypeChecker): boolean {
  const owner = checker.getApparentType(type.getNonNullableType());
  if (!checker.getPropertyOfType(owner, name)) return false;
  if (owner.isUnionOrIntersection()) return owner.types.some((member) => hasMappedMember(member, name, checker));
  const declared = declaredType(owner);
  if (((declared as Partial<ts.ObjectType>).objectFlags ?? 0) & ts.ObjectFlags.Mapped) return true;
  // A class or interface may inherit the member from a mapped type.
  return declared.isClassOrInterface() && !declared.symbol.members?.has(ts.escapeLeadingUnderscores(name)) &&
    checker.getBaseTypes(declared).some((base) => hasMappedMember(base, name, checker));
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

/** Count of distinct `ids`, with the first ones in order as samples. */
export function sampled(ids: readonly string[]): SampledCount {
  return { count: ids.length, sampleIds: [...ids].sort().slice(0, SAMPLE_LIMIT) };
}
