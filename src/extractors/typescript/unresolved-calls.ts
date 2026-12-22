import ts from "typescript";
import type { UnresolvedCallReason } from "../../contracts/types.js";
import { symbolAt } from "./resolve.js";

/** Name of the called member or function: `m` in `x.m()`, `x["m"]()` and `m()`. */
export type CalledName = ts.MemberName | ts.StringLiteralLike;

/** `x` in `x.m()` and `x["m"]()`; absent in `m()`. */
export function receiverOf(name: CalledName): ts.Expression | undefined {
  const { parent } = name;
  const isMember = (ts.isPropertyAccessExpression(parent) && parent.name === name) ||
    (ts.isElementAccessExpression(parent) && parent.argumentExpression === name);
  return isMember ? parent.expression : undefined;
}

/** `stats.unresolvedCalls`: call sites without a `calls` edge, by the reasons of the pack contract. */
export class UnresolvedCalls {
  readonly counts: Record<UnresolvedCallReason, number> =
    { untypedReceiver: 0, externalType: 0, noLocalCandidate: 0, discardedIncompatible: 0 };

  /** @param localFiles sources of the checkout; whatever is declared elsewhere is external. */
  constructor(private readonly checker: ts.TypeChecker, private readonly localFiles: ReadonlySet<ts.SourceFile>) {}

  /** Counts a call that had no candidate at all. */
  addWithoutCandidate(name: CalledName): void {
    this.counts[this.reasonOf(name)]++;
  }

  private reasonOf(name: CalledName): UnresolvedCallReason {
    const target = symbolAt(name, this.checker);
    if (target) return this.isExternal(target) ? "externalType" : "noLocalCandidate";
    const receiver = receiverOf(name);
    if (!receiver) return this.isUnresolvedImport(name) ? "externalType" : "noLocalCandidate";
    const type = this.checker.getTypeAtLocation(receiver);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
      return this.hasUnresolvedType(receiver) ? "externalType" : "untypedReceiver";
    }
    const owner = this.checker.getApparentType(type.getNonNullableType()).getSymbol();
    return owner && this.isExternal(owner) ? "externalType" : "noLocalCandidate";
  }

  private isExternal({ declarations = [] }: ts.Symbol): boolean {
    return declarations.length > 0 && declarations.every((declaration) => !this.localFiles.has(declaration.getSourceFile()));
  }

  /**
   * An `any` receiver whose type is written but not found (a package that is not installed): an
   * unresolved import, `super` of such a base, `new T()`, `x as T`, or a name declared as `T`.
   */
  private hasUnresolvedType(receiver: ts.Expression): boolean {
    if (ts.isParenthesizedExpression(receiver) || ts.isNonNullExpression(receiver)) {
      return this.hasUnresolvedType(receiver.expression);
    }
    if (receiver.kind === ts.SyntaxKind.SuperKeyword) return true;
    if (ts.isAssertionExpression(receiver)) return this.isUnresolvedReference(receiver.type);
    if (this.isUnresolvedCreation(receiver) || this.isUnresolvedImport(receiver)) return true;
    const declaration = symbolAt(ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver, this.checker)
      ?.valueDeclaration;
    if (!declaration || !(ts.isVariableDeclaration(declaration) || ts.isParameter(declaration) ||
      ts.isPropertyDeclaration(declaration) || ts.isPropertySignature(declaration))) return false;
    if (declaration.type) return this.isUnresolvedReference(declaration.type);
    const initializer = ts.isPropertySignature(declaration) ? undefined : declaration.initializer;
    return initializer !== undefined && this.isUnresolvedCreation(initializer);
  }

  /** `new T()` with `T` not found. */
  private isUnresolvedCreation(value: ts.Expression): boolean {
    if (!ts.isNewExpression(value)) return false;
    const root = rootOf(value.expression);
    return ts.isIdentifier(root) && !symbolAt(root, this.checker);
  }

  /** A reference to a type that is not found, alone or in a union (`T | undefined`). */
  private isUnresolvedReference(type: ts.TypeNode): boolean {
    if (ts.isUnionTypeNode(type)) return type.types.some((member) => this.isUnresolvedReference(member));
    return ts.isTypeReferenceNode(type) && !symbolAt(type.typeName, this.checker);
  }

  /** `a` or `a.b.c` with `a` imported from a module that is not found. */
  private isUnresolvedImport(value: ts.Expression): boolean {
    const root = rootOf(value);
    if (!ts.isIdentifier(root) || symbolAt(root, this.checker)) return false;
    return ((this.checker.getSymbolAtLocation(root)?.flags ?? 0) & ts.SymbolFlags.Alias) !== 0;
  }
}

/** `a` in `a.b.c`. */
function rootOf(value: ts.Expression): ts.Expression {
  while (ts.isPropertyAccessExpression(value)) value = value.expression;
  return value;
}
