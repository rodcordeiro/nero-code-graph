import { resolve } from "node:path";
import type { Extractor } from "../codegraph/ports.js";
import { makeNodeId } from "../contracts/node-id.js";
import { GRAPH_SCHEMA_VERSION, type GraphDocument } from "../contracts/types.js";
import { collectCalls } from "./typescript/calls.js";
import { collectCommandDispatches, indexCommandHandlers } from "./typescript/command-handler.js";
import { GraphDraft, type SourceUnit } from "./typescript/graph-draft.js";
import { collectHierarchy, Hierarchy } from "./typescript/hierarchy.js";
import { collectImports } from "./typescript/imports.js";
import { collectInterfaceDispatches, interfaceMethodsWithoutImplementation } from "./typescript/interface-dispatch.js";
import { collectMethodGroups } from "./typescript/method-group.js";
import { classifyMethodsWithoutCalls } from "./typescript/methods-without-calls.js";
import { collectNodes } from "./typescript/nodes.js";
import { createBoundProgram, fingerprintTsSources, listTsFiles, rel } from "./typescript/program.js";
import { collectReassignments } from "./typescript/reassignments.js";
import { UnresolvedCalls } from "./typescript/unresolved-calls.js";

export { fingerprintTsSources } from "./typescript/program.js";

export type TypescriptAstExtractorOptions = {
  /** Absolute bound root (already allowlisted by caller). */
  boundRoot: string;
  includeGlobs?: string[];
};

/**
 * Code-only TypeScript Extractor (no LLM). The type checker decides call targets;
 * import reach only bounds the candidates of calls it cannot resolve.
 */
export class TypescriptAstExtractor implements Extractor {
  readonly id = "typescript-ast";
  readonly version = "0.3.0";

  constructor(private readonly options: TypescriptAstExtractorOptions) {}

  async fingerprint(): Promise<string> {
    return fingerprintTsSources(this.options.boundRoot);
  }

  async extract(input: {
    repoKey: string;
    rootLabel: string;
  }): Promise<GraphDocument> {
    const root = resolve(this.options.boundRoot);
    const files = listTsFiles(root);
    const { program, modules } = createBoundProgram(root, files);
    const checker = program.getTypeChecker();
    const draft = new GraphDraft();

    const units = files.map((abs): SourceUnit => {
      const file = rel(root, abs);
      const name = file.split("/").pop()!;
      const fileId = makeNodeId({ kind: "file", relativePath: file, symbol: name });
      draft.addNode({ id: fileId, kind: "file", name, location: { file, line: 1 }, language: "typescript" });
      return { abs, file, fileId, sf: program.getSourceFile(abs)! };
    });

    // Every node and import exists before the passes that resolve against them.
    const importedBy = new Map<SourceUnit, ReadonlySet<string>>();
    for (const unit of units) {
      importedBy.set(unit, collectImports(unit, draft, root, modules));
      collectNodes(unit, draft, checker);
    }
    for (const unit of units) collectReassignments(unit, draft, checker);
    const hierarchy = new Hierarchy(draft, checker);
    const unresolvedBases = collectHierarchy(draft, hierarchy);
    const sources = new Set(units.map((unit) => unit.sf));
    const unresolvedCalls = new UnresolvedCalls(checker, sources);
    for (const unit of units) collectCalls(unit, draft, checker, importedBy.get(unit)!, unresolvedCalls, hierarchy);
    for (const unit of units) collectMethodGroups(unit, draft, checker, hierarchy);
    collectInterfaceDispatches(draft, checker, hierarchy);
    const handlers = indexCommandHandlers(draft, checker);
    for (const unit of units) collectCommandDispatches(unit, draft, checker, handlers);

    const { nodes, edges } = draft;
    return {
      schemaVersion: GRAPH_SCHEMA_VERSION,
      target: { repoKey: input.repoKey, rootLabel: input.rootLabel },
      builtAt: new Date().toISOString(),
      sourceFingerprint: fingerprintTsSources(root),
      extractorId: this.id,
      extractorVersion: this.version,
      nodes,
      edges,
      stats: {
        nodeCount: nodes.length,
        edgeCount: edges.length,
        unresolvedCalls: unresolvedCalls.counts,
        unresolvedBases,
        dispatchLinks: edges.filter((edge) => edge.kind === "dispatches").length,
        interfaceMethodsWithoutImplementation: interfaceMethodsWithoutImplementation(draft),
        methodsWithoutCalls: classifyMethodsWithoutCalls(draft, checker, hierarchy, sources),
      },
    };
  }
}
