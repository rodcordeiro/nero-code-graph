import ts from "typescript";
import type { GraphDraft } from "./graph-draft.js";

/**
 * Whether an unresolved `x.m(...)` could reach the `method` node `id`: some signature that a caller
 * in another file sees fits the arguments and the explicit type arguments of the call. A
 * declaration with no known signature (accessor, `any`) fits.
 */
export function isApplicable(call: ts.CallExpression, id: string, draft: GraphDraft, checker: ts.TypeChecker): boolean {
  return draft.declarationsOf(id).filter(isReachableMember).some((declaration) => {
    // The type of an overloaded member leaves out the signature of its implementation.
    const signatures = checker.getTypeAtLocation(declaration).getNonNullableType().getCallSignatures();
    return signatures.length === 0 || signatures.some((signature) => fits(call, signature, checker));
  });
}

/** A collapsed id may also hold functions and `#private` members, which no `x.m()` of another file reaches. */
function isReachableMember(declaration: ts.Declaration): boolean {
  const name = ts.getNameOfDeclaration(declaration);
  return (ts.isClassLike(declaration.parent) || ts.isInterfaceDeclaration(declaration.parent)) &&
    !(name && ts.isPrivateIdentifier(name));
}

function fits(call: ts.CallExpression, signature: ts.Signature, checker: ts.TypeChecker): boolean {
  if (call.typeArguments?.length && !signature.typeParameters?.length) return false;
  if (call.arguments.some(ts.isSpreadElement)) return true;
  const count = call.arguments.length;
  // `this` is never among `signature.parameters`.
  const parameters = signature.parameters.map((symbol) => symbol.valueDeclaration);
  if (!parameters.every((parameter) => parameter !== undefined && ts.isParameter(parameter))) return true;
  const isRest = (parameter: ts.ParameterDeclaration) => parameter.dotDotDotToken !== undefined;
  if (count > parameters.length && !parameters.some(isRest)) return false;
  return parameters.slice(count).every((parameter) =>
    isRest(parameter) || checker.isOptionalParameter(parameter) || acceptsVoid(parameter, checker));
}

/** A trailing `void` parameter may be left out. */
function acceptsVoid(parameter: ts.ParameterDeclaration, checker: ts.TypeChecker): boolean {
  const type = checker.getTypeAtLocation(parameter);
  return (type.isUnion() ? type.types : [type]).some((member) => (member.flags & ts.TypeFlags.Void) !== 0);
}
