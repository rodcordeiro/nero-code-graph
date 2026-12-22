import ts from "typescript";
import type { MethodWithoutCallsReason, SampledCount } from "../../contracts/types.js";
import { decoratorName } from "./decorators.js";
import type { GraphDraft } from "./graph-draft.js";
import type { Hierarchy } from "./hierarchy.js";
import { classSymbol, sampled } from "./interface-dispatch.js";

/** Decorators of methods that the framework calls: routes, messaging, scheduling and events. */
const ENTRYPOINT_DECORATORS: ReadonlySet<string> = new Set([
  "Get", "Post", "Put", "Patch", "Delete", "All",
  "MessagePattern", "EventPattern",
  "Cron", "Interval", "Timeout",
  "OnEvent",
]);

const ENTRYPOINT_FUNCTIONS: ReadonlySet<string> = new Set(["main", "bootstrap"]);

/** Strongest reason first: a collapsed id takes the reason of its strongest declaration. */
const REASONS: readonly MethodWithoutCallsReason[] =
  ["entrypoint", "interfaceMemberWithoutCallers", "implementationWithoutInbound", "unexplained"];

/**
 * Classifies the `method` nodes with no incoming `calls` or `dispatches`; run it after every edge
 * exists. As in `dotnet-ast`, a link from a method to itself counts as incoming. Accessors stay
 * out: reading or assigning them is not measured. Reasons:
 * - `entrypoint`: a framework decorator, a top-level `main` or `bootstrap`, or an override of a
 *   member that no local base declares;
 * - `interfaceMemberWithoutCallers`: a member declared on an interface;
 * - `implementationWithoutInbound`: an override of a local base member, or a public instance member
 *   of a class with an unresolved item in its base list, which may require it;
 * - `unexplained`: anything else (dead-code candidate).
 *
 * @param sources files of the checkout: a declaration in any other one is external.
 */
export function classifyMethodsWithoutCalls(
  draft: GraphDraft,
  checker: ts.TypeChecker,
  hierarchy: Hierarchy,
  sources: ReadonlySet<ts.SourceFile>,
): Record<MethodWithoutCallsReason, SampledCount> {
  const inbound = new Set(draft.edges
    .filter((edge) => edge.kind === "calls" || edge.kind === "dispatches")
    .map((edge) => edge.to));
  const ids: Record<MethodWithoutCallsReason, string[]> = {
    entrypoint: [], interfaceMemberWithoutCallers: [], implementationWithoutInbound: [], unexplained: [],
  };
  for (const { id, kind } of draft.nodes) {
    if (kind !== "method" || inbound.has(id)) continue;
    const members = draft.declarationsOf(id).filter((member) => !ts.isAccessor(member));
    if (!members.length) continue;
    const found = new Set(members.map((member) => reasonOf(member, checker, hierarchy, sources)));
    ids[REASONS.find((reason) => found.has(reason)) ?? "unexplained"].push(id);
  }
  return {
    entrypoint: sampled(ids.entrypoint),
    interfaceMemberWithoutCallers: sampled(ids.interfaceMemberWithoutCallers),
    implementationWithoutInbound: sampled(ids.implementationWithoutInbound),
    unexplained: sampled(ids.unexplained),
  };
}

function reasonOf(
  member: ts.Declaration,
  checker: ts.TypeChecker,
  hierarchy: Hierarchy,
  sources: ReadonlySet<ts.SourceFile>,
): MethodWithoutCallsReason {
  const owner = member.parent;
  if (ts.isInterfaceDeclaration(owner)) return "interfaceMemberWithoutCallers";
  if (!ts.isClassLike(owner)) {
    const name = ts.getNameOfDeclaration(member);
    return name && ts.isIdentifier(name) && ENTRYPOINT_FUNCTIONS.has(name.text) ? "entrypoint" : "unexplained";
  }
  const decorators = ts.canHaveDecorators(member) ? ts.getDecorators(member) ?? [] : [];
  if (decorators.some((decorator) => ENTRYPOINT_DECORATORS.has(decoratorName(decorator, checker)))) return "entrypoint";
  const overridden = overriddenBase(member, owner, checker, hierarchy, sources);
  if (overridden) return overridden === "external" ? "entrypoint" : "implementationWithoutInbound";
  const flags = ts.getCombinedModifierFlags(member);
  const isPublicInstance = !(flags & (ts.ModifierFlags.NonPublicAccessibilityModifier | ts.ModifierFlags.Static)) &&
    !ts.isPrivateIdentifier(ts.getNameOfDeclaration(member)!);
  return isPublicInstance && hierarchy.basesOf(owner).unresolved.length ? "implementationWithoutInbound" : "unexplained";
}

/**
 * Which base class declares the member that `member` overrides, local ones first. The `override`
 * keyword is optional: without it, an external base counts only when the checker sees its member.
 */
function overriddenBase(
  member: ts.Declaration,
  owner: ts.ClassLikeDeclaration,
  checker: ts.TypeChecker,
  hierarchy: Hierarchy,
  sources: ReadonlySet<ts.SourceFile>,
): "local" | "external" | undefined {
  const name = checker.getSymbolAtLocation(ts.getNameOfDeclaration(member)!)?.escapedName;
  if (name === undefined) return undefined;
  const flags = ts.getCombinedModifierFlags(member);
  const isStatic = (flags & ts.ModifierFlags.Static) !== 0;
  const chain = hierarchy.baseChain(owner).flatMap((base) => base.declarations.filter(ts.isClassLike));
  const declaredLocally = chain.some((base) => {
    const symbol = classSymbol(base, checker);
    return (isStatic ? symbol?.exports : symbol?.members)?.has(name);
  });
  if (declaredLocally) return "local";
  if (flags & ts.ModifierFlags.Override) return "external";

  const last = chain.at(-1) ?? owner;
  const reference = last.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
  if (!reference || hierarchy.basesOf(last).base) return undefined;
  const base = checker.getTypeAtLocation(isStatic ? reference.expression : reference);
  const inherited = checker.getPropertyOfType(base, ts.unescapeLeadingUnderscores(name));
  return inherited?.declarations?.some((declared) => !sources.has(declared.getSourceFile())) ? "external" : undefined;
}
