import ts from "typescript";
import { SAMPLE_LIMIT, type SampledCount } from "../../contracts/types.js";
import type { GraphDraft } from "./graph-draft.js";
import type { Hierarchy, TypeDeclaration } from "./hierarchy.js";

/** Local interface that a class declares to implement, directly or not. */
type Port = {
  declaration: ts.InterfaceDeclaration;
  /** Type of the reference that leads to it (`Repo<User>`): members are compared as instantiated there. */
  seenAs: ts.Type;
  /** False when `seenAs` still has the type parameters of a generic base class. */
  instantiated: boolean;
};

/**
 * Adds the `dispatches` edges from each interface member to its implementations: always `INFERRED`,
 * one per (member, implementation) pair, evidenced at the first implementing class by path (ADR-0004).
 */
export function collectInterfaceDispatches(draft: GraphDraft, checker: ts.TypeChecker, hierarchy: Hierarchy): void {
  const seen = new Set<string>();
  const classes = [...draft.classDeclarations]
    .filter((entry): entry is [ts.ClassDeclaration, typeof entry[1]] => ts.isClassDeclaration(entry[0]))
    .sort(([, a], [, b]) => a.location!.file < b.location!.file ? -1 : Number(a.location!.file > b.location!.file));
  for (const [declaration, node] of classes) {
    const symbol = classSymbol(declaration, checker);
    if (!symbol) continue;
    for (const port of portsOf(symbol, declaration, checker, hierarchy)) {
      for (const member of port.declaration.members) {
        const from = draft.methodIdOf(member);
        const name = from && member.name && checker.getSymbolAtLocation(member.name)?.escapedName;
        if (!from || !name) continue;
        const targets = implementationsOf(name, declaration, draft, checker, hierarchy);
        if (!targets.length || !isCompatible(symbol, port, name, checker)) continue;
        for (const to of targets) {
          if (seen.has(`${from}|${to}`)) continue;
          seen.add(`${from}|${to}`);
          draft.edges.push({ from, to, kind: "dispatches", provenance: "INFERRED", evidence: { ...node.location! } });
        }
      }
    }
  }
}

/** Interface members with no outgoing `dispatches`, whether or not the interface has any local relation. */
export function interfaceMethodsWithoutImplementation(draft: GraphDraft): SampledCount {
  const dispatching = new Set(draft.edges.filter((edge) => edge.kind === "dispatches").map((edge) => edge.from));
  const without = new Set<string>();
  for (const declaration of draft.classDeclarations.keys()) {
    if (!ts.isInterfaceDeclaration(declaration)) continue;
    for (const member of declaration.members) {
      const id = draft.methodIdOf(member);
      if (id && !dispatching.has(id)) without.add(id);
    }
  }
  return sampled([...without]);
}

/** Count of distinct `ids`, with the first ones in order as samples. */
export function sampled(ids: readonly string[]): SampledCount {
  return { count: ids.length, sampleIds: [...ids].sort().slice(0, SAMPLE_LIMIT) };
}

/** Instance members `declaration` itself declares under `name`; type-only (`declare`, merged interface) ones stay out. */
export function ownInstanceMembers(
  declaration: ts.ClassLikeDeclaration,
  name: ts.__String,
  checker: ts.TypeChecker,
): ts.Declaration[] {
  const declared = classSymbol(declaration, checker)?.members?.get(name)?.declarations ?? [];
  return declared.filter((member) =>
    !ts.isInterfaceDeclaration(member.parent) && !hasModifier(member, ts.ModifierFlags.Ambient));
}

/** Whether a class member has code that runs: not `abstract`, an overload signature or a bodiless field. */
export function isConcrete(member: ts.Declaration): boolean {
  if (ts.isPropertyDeclaration(member)) return member.initializer !== undefined;
  return (ts.isMethodDeclaration(member) || ts.isAccessor(member)) && member.body !== undefined;
}

/** Symbol of a named class: its `members` are the instance ones, its `exports` the static ones. */
export function classSymbol(declaration: ts.ClassLikeDeclaration, checker: ts.TypeChecker): ts.Symbol | undefined {
  return declaration.name && checker.getSymbolAtLocation(declaration.name);
}

function hasModifier(declaration: ts.Declaration, flag: ts.ModifierFlags): boolean {
  return (ts.getCombinedModifierFlags(declaration) & flag) !== 0;
}

/** Every local interface up the base lists of the class, of its local bases and of the interfaces themselves. */
function portsOf(
  symbol: ts.Symbol,
  declaration: ts.ClassDeclaration,
  checker: ts.TypeChecker,
  hierarchy: Hierarchy,
): Port[] {
  const ports: Port[] = [];
  const visit = (declared: TypeDeclaration, seenAs: ts.Type | undefined, instantiated: boolean, path: Set<ts.Node>) => {
    if (path.has(declared)) return;
    const within = new Set(path).add(declared);
    if (seenAs && ts.isInterfaceDeclaration(declared)) ports.push({ declaration: declared, seenAs, instantiated });
    const { base, implemented, extended } = hierarchy.basesOf(declared);
    for (const target of [...implemented, ...extended, ...(seenAs && base ? [base] : [])]) {
      const type = seenAs ?? checker.getTypeAtLocation(target.reference);
      for (const next of target.declarations) visit(next, type, instantiated, within);
    }
  };
  const own = (symbol.declarations ?? []).filter((declared): declared is TypeDeclaration =>
    ts.isClassLike(declared) || ts.isInterfaceDeclaration(declared));
  for (const declared of own) visit(declared, undefined, true, new Set());
  for (const base of hierarchy.baseChain(declaration)) {
    const generic = base.declarations.some((declared) => declared.typeParameters?.length);
    for (const declared of base.declarations) visit(declared, undefined, !generic, new Set());
  }
  return ports;
}

/**
 * Nodes that implement `name` for the class: its own member or the nearest one up its local bases.
 * A member that implements nothing (abstract, private, no function) still hides those of the bases.
 */
function implementationsOf(
  name: ts.__String,
  declaration: ts.ClassDeclaration,
  draft: GraphDraft,
  checker: ts.TypeChecker,
  hierarchy: Hierarchy,
): string[] {
  const bases = hierarchy.baseChain(declaration).flatMap((base) => base.declarations.filter(ts.isClassLike));
  for (const level of [declaration, ...bases]) {
    const members = ownInstanceMembers(level, name, checker);
    if (!members.length) continue;
    const implementing = members.filter((member) => isConcrete(member) &&
      !hasModifier(member, ts.ModifierFlags.NonPublicAccessibilityModifier));
    return [...new Set(implementing.map((member) => draft.methodIdOf(member)))].filter((id) => id !== undefined);
  }
  return [];
}

/**
 * Whether the member of the class can stand for the interface member. The checker decides on the
 * instantiated types; when they are not known (type parameters of a generic base), the required
 * parameters must fit those of the interface.
 */
function isCompatible(
  symbol: ts.Symbol,
  port: Port,
  name: ts.__String,
  checker: ts.TypeChecker,
): boolean {
  const implementation = memberType(checker.getDeclaredTypeOfSymbol(symbol), name, checker);
  const expected = memberType(port.seenAs, name, checker);
  if (!implementation || !expected) return false;
  if (checker.isTypeAssignableTo(implementation, expected)) return true;
  if (port.instantiated) return false;
  const accepted = Math.max(...expected.getCallSignatures().map((signature) => parameterCounts(signature, checker).most));
  return implementation.getCallSignatures().some((signature) => parameterCounts(signature, checker).least <= accepted);
}

function memberType(owner: ts.Type, name: ts.__String, checker: ts.TypeChecker): ts.Type | undefined {
  const member = checker.getPropertyOfType(owner, ts.unescapeLeadingUnderscores(name));
  return member && checker.getTypeOfSymbol(member).getNonNullableType();
}

/** Fewest and most arguments a signature takes. */
function parameterCounts(signature: ts.Signature, checker: ts.TypeChecker): { least: number; most: number } {
  let least = 0;
  let most = 0;
  for (const { valueDeclaration } of signature.parameters) {
    const parameter = valueDeclaration && ts.isParameter(valueDeclaration) ? valueDeclaration : undefined;
    if (parameter?.dotDotDotToken) return { least, most: Infinity };
    most++;
    if (!parameter || !checker.isOptionalParameter(parameter)) least = most;
  }
  return { least, most };
}
