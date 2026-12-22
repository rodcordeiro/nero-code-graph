import ts from "typescript";
import type { GraphEdge } from "../../contracts/types.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";
import { isConcrete, ownInstanceMembers } from "./interface-dispatch.js";
import { callerWithin, symbolAt } from "./resolve.js";

/** Class declaration of a command, query or event → the members that handle it. */
export type CommandHandlers = ReadonlyMap<ts.Declaration, ReadonlySet<ts.Declaration>>;

const HANDLER_METHODS = ["execute", "handle"].map(ts.escapeLeadingUnderscores);

/**
 * Local handlers by command. A class with its own `execute` or `handle` handles C when C is the first
 * type argument of an item of its base list (`ICommandHandler<C>`, whatever the name), or an argument
 * of a class decorator named `...Handler` (`@CommandHandler(C)`, `@EventsHandler(C, D)`). Neither
 * needs the package that declares the base or the decorator to be readable.
 */
export function indexCommandHandlers(draft: GraphDraft, checker: ts.TypeChecker): CommandHandlers {
  const handlers = new Map<ts.Declaration, Set<ts.Declaration>>();
  for (const declaration of draft.classDeclarations.keys()) {
    if (!ts.isClassDeclaration(declaration)) continue;
    const members = HANDLER_METHODS
      .flatMap((name) => ownInstanceMembers(declaration, name, checker))
      .filter((member) => isConcrete(member) && draft.methodIdOf(member));
    if (!members.length) continue;
    const bases = (declaration.heritageClauses ?? []).flatMap((clause) => [...clause.types]);
    const commands = [
      ...bases.map(({ typeArguments }) => typeArguments && commandOf(checker.getTypeAtLocation(typeArguments[0]), draft)),
      ...registeredBy(declaration, checker).map((argument) => localClass(symbolAt(nameOf(argument), checker), draft)),
    ];
    for (const command of commands) {
      if (!command || command === declaration) continue;
      const known = handlers.get(command) ?? new Set();
      handlers.set(command, known);
      for (const member of members) known.add(member);
    }
  }
  return handlers;
}

/**
 * Adds the `dispatches` edges from the methods of the file that hand a command over, as an argument of
 * any call, to its handlers: one per (caller, handler) pair, evidenced at the first call that takes the
 * command as its first argument, else at the first one (ADR-0004). `AMBIGUOUS` wins within a pair.
 */
export function collectCommandDispatches(
  unit: SourceUnit,
  draft: GraphDraft,
  checker: ts.TypeChecker,
  handlers: CommandHandlers,
): void {
  if (!handlers.size) return;
  const links = new Map<string, { edge: GraphEdge; first: boolean }>();
  const addLink = (edge: GraphEdge, first: boolean) => {
    const key = `${edge.from}|${edge.to}`;
    const known = links.get(key);
    const provenance = known?.edge.provenance === "AMBIGUOUS" ? "AMBIGUOUS" : edge.provenance;
    if (!known || (first && !known.first)) links.set(key, { edge: { ...edge, provenance }, first });
    else known.edge.provenance = provenance;
  };

  // `owner` is the declaration behind `outer`: collapsed handlers share an id, not a declaration.
  const visit = (node: ts.Node, outer: string | undefined, owner: ts.Node | undefined) => {
    const caller = callerWithin(node, outer, draft);
    const within = draft.methodIdOf(node) ? node : owner;
    if (caller && ts.isCallExpression(node)) {
      node.arguments.forEach((argument, index) => {
        if (ts.isSpreadElement(argument)) return;
        const command = commandOf(checker.getTypeAtLocation(argument), draft);
        const targets = [...(command && handlers.get(command) || [])].filter((target) => target !== within);
        const ids = new Set(targets.map((target) => draft.methodIdOf(target)!));
        for (const to of ids) {
          const certain = ids.size === 1 && draft.isUniqueMethod(caller) && draft.isUniqueMethod(to);
          addLink({
            from: caller, to, kind: "dispatches", provenance: certain ? "INFERRED" : "AMBIGUOUS",
            evidence: { file: unit.file, line: lineOf(unit, node) },
          }, index === 0);
        }
      });
    }
    ts.forEachChild(node, (child) => visit(child, caller, within));
  };
  visit(unit.sf, undefined, undefined);
  for (const { edge } of links.values()) draft.edges.push(edge);
}

/** Local class whose instances `type` stands for: by declaration, never by shape, and not the class value itself. */
function commandOf(type: ts.Type, draft: GraphDraft): ts.Declaration | undefined {
  const present = type.getNonNullableType();
  const target = (present as Partial<ts.TypeReference>).target ?? present;
  return target.isClass() ? localClass(target.symbol, draft) : undefined;
}

function localClass(symbol: ts.Symbol | undefined, draft: GraphDraft): ts.Declaration | undefined {
  const declaration = symbol?.valueDeclaration;
  return declaration && ts.isClassDeclaration(declaration) && draft.classIdOf(declaration) ? declaration : undefined;
}

/** Arguments of the class decorators whose name, as exported by their module, ends in `Handler`. */
function registeredBy(declaration: ts.ClassDeclaration, checker: ts.TypeChecker): ts.Expression[] {
  return (ts.getDecorators(declaration) ?? []).flatMap(({ expression }) => {
    if (!ts.isCallExpression(expression)) return [];
    const name = nameOf(expression.expression);
    const imported = checker.getSymbolAtLocation(name)?.declarations?.find(ts.isImportSpecifier)?.propertyName;
    const text = (imported ?? name).getText().trim();
    return text.endsWith("Handler") ? [...expression.arguments] : [];
  });
}

/** `C` in `ns.C`; the expression itself otherwise. */
function nameOf(expression: ts.Expression): ts.Node {
  return ts.isPropertyAccessExpression(expression) ? expression.name : expression;
}
