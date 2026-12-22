import ts from "typescript";
import type { GraphEdge } from "../../contracts/types.js";
import type { GraphDraft } from "./graph-draft.js";
import { symbolAt } from "./resolve.js";

/** Declaration with a base list. Class expressions have no node, but `super` inside them still resolves. */
export type TypeDeclaration = ts.ClassLikeDeclaration | ts.InterfaceDeclaration;

/** Local type a base reference resolves to. */
export type LocalType = {
  /** Id of its `class` node. */
  id: string;
  /** Every declaration of the type: more than one when declarations merge into the node. */
  declarations: readonly TypeDeclaration[];
  /** The item of the base list that resolves to it, with its type arguments. */
  reference: ts.ExpressionWithTypeArguments;
};

/** Base list of ONE declaration, resolved against the local types. */
export type TypeBases = {
  /** Local class a class `extends`. */
  base?: LocalType;
  /** Local types a class `implements`. */
  implemented: LocalType[];
  /** Local types an interface `extends`. */
  extended: LocalType[];
  /** References with no single local type: external, missing, mixin or dynamic. */
  unresolved: ts.ExpressionWithTypeArguments[];
};

/** Base lists of the checkout. Usable once every file had its nodes collected. */
export class Hierarchy {
  private readonly cache = new Map<TypeDeclaration, TypeBases>();

  constructor(private readonly draft: GraphDraft, private readonly checker: ts.TypeChecker) {}

  /** Local bases, and unresolved references, that `declaration` itself lists. */
  basesOf(declaration: TypeDeclaration): TypeBases {
    const known = this.cache.get(declaration);
    if (known) return known;
    const bases: TypeBases = { implemented: [], extended: [], unresolved: [] };
    for (const clause of declaration.heritageClauses ?? []) {
      const extendsClass = !ts.isInterfaceDeclaration(declaration) && clause.token === ts.SyntaxKind.ExtendsKeyword;
      for (const reference of clause.types) {
        const target = extendsClass ? this.localClass(reference) : this.localType(reference);
        if (!target) bases.unresolved.push(reference);
        else if (extendsClass) bases.base = target;
        else (ts.isInterfaceDeclaration(declaration) ? bases.extended : bases.implemented).push(target);
      }
    }
    this.cache.set(declaration, bases);
    return bases;
  }

  /** Local classes `declaration` inherits from, nearest first, up to the first base that is not local. */
  baseChain(declaration: TypeDeclaration): LocalType[] {
    const chain: LocalType[] = [];
    const seen = new Set([declaration]);
    let base = this.basesOf(declaration).base;
    while (base) {
      const declared = base.declarations.find(ts.isClassLike);
      if (!declared || seen.has(declared)) break;
      seen.add(declared);
      chain.push(base);
      base = this.basesOf(declared).base;
    }
    return chain;
  }

  /** `class extends X` needs the value of `X`: a variable is dynamic even when an interface shares its name. */
  private localClass(reference: ts.ExpressionWithTypeArguments): LocalType | undefined {
    const symbol = symbolAt(reference.expression, this.checker);
    const id = symbol?.valueDeclaration && this.draft.classIdOf(symbol.valueDeclaration);
    if (!id) return undefined;
    const declarations = typeDeclarations(symbol).filter((declared) => this.draft.classIdOf(declared) === id);
    return { id, declarations, reference };
  }

  private localType(reference: ts.ExpressionWithTypeArguments): LocalType | undefined {
    let symbol = symbolAt(reference.expression, this.checker);
    if (symbol && symbol.flags & ts.SymbolFlags.TypeAlias) {
      const type = this.checker.getTypeAtLocation(reference);
      const target = (type as Partial<ts.TypeReference>).target ?? type;
      symbol = target.isClassOrInterface() ? target.symbol : undefined;
    }
    const declarations = typeDeclarations(symbol);
    const [id, ...others] = new Set(declarations.map((declared) => this.draft.classIdOf(declared)));
    return id && !others.length ? { id, declarations, reference } : undefined;
  }
}

function typeDeclarations(symbol: ts.Symbol | undefined): TypeDeclaration[] {
  return (symbol?.declarations ?? []).filter((declared): declared is TypeDeclaration =>
    ts.isClassLike(declared) || ts.isInterfaceDeclaration(declared));
}

/**
 * Adds `inherits` (`extends`) and `implements` edges between local types, evidenced at the
 * declaration that lists the base; a collapsed class id on either side makes them `AMBIGUOUS`.
 *
 * @returns base references that do not resolve to a single local type (`stats.unresolvedBases`).
 */
export function collectHierarchy(draft: GraphDraft, hierarchy: Hierarchy): number {
  let unresolvedBases = 0;
  for (const [declaration, node] of draft.classDeclarations) {
    const { base, implemented, extended, unresolved } = hierarchy.basesOf(declaration);
    unresolvedBases += unresolved.length;
    const add = (kind: GraphEdge["kind"], targets: readonly LocalType[]) => {
      // The same base twice (`Port<A>, Port<B>`) is one relation.
      for (const to of new Set(targets.map((target) => target.id))) {
        const confirmed = draft.isUniqueClass(node.id) && draft.isUniqueClass(to);
        draft.edges.push({
          from: node.id, to, kind, provenance: confirmed ? "EXTRACTED" : "AMBIGUOUS", evidence: { ...node.location! },
        });
      }
    };
    add("inherits", base ? [base] : extended);
    add("implements", implemented);
  }
  return unresolvedBases;
}
