import { describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { Extractor } from "../../src/codegraph/ports.js";
import type { GraphDocument, GraphEdge, GraphNode } from "../../src/contracts/types.js";

/** Extractor adapter that returns a fixed document (stats included) through the real port. */
function stubExtractor(nodes: GraphNode[], edges: GraphEdge[], stats: GraphDocument["stats"]): Extractor {
  return {
    id: "stub",
    version: "1.0.0",
    async extract(input) {
      return {
        schemaVersion: 1,
        target: input,
        builtAt: "2026-01-01T00:00:00.000Z",
        sourceFingerprint: "fp",
        extractorId: "stub",
        extractorVersion: "1.0.0",
        nodes,
        edges,
        stats,
      };
    },
  };
}

const at = { file: "a.cs", line: 1 };
const node = (id: string, kind: GraphNode["kind"]): GraphNode => ({ id, kind, name: id, location: at });

async function built(extractor: Extractor) {
  const cg = new CodeGraph({ extractor, store: new MemoryGraphStore() });
  const doc = await cg.rebuild({ repoKey: "quality", rootLabel: "fixture" });
  return { cg, doc };
}

describe("CodeGraph quality block", () => {
  it("keeps the extractor stats through rebuild, recounting only nodes and edges, and passes them to status", async () => {
    const extractorStats = {
      nodeCount: 999,
      edgeCount: 999,
      unresolvedBases: 2,
      unresolvedCalls: { untypedReceiver: 1, externalType: 3, noLocalCandidate: 0, discardedIncompatible: 4 },
      dispatchLinks: 5,
      methodsWithoutCalls: {
        entrypoint: { count: 1, sampleIds: ["method:a.cs#Main"] },
        interfaceMemberWithoutCallers: { count: 0, sampleIds: [] },
        implementationWithoutInbound: { count: 0, sampleIds: [] },
        unexplained: { count: 0, sampleIds: [] },
      },
    };
    const { cg, doc } = await built(stubExtractor([node("file:a.cs", "file")], [], extractorStats));

    expect(doc.stats).toEqual({ ...extractorStats, nodeCount: 1, edgeCount: 0 });
    const status = await cg.status();
    expect(status.nodeCount).toBe(1);
    expect(status.quality).toMatchObject({
      unresolvedBases: 2,
      unresolvedCalls: { untypedReceiver: 1, externalType: 3, noLocalCandidate: 0, discardedIncompatible: 4 },
      dispatchLinks: 5,
      methodsWithoutCalls: extractorStats.methodsWithoutCalls,
    });
  });

  it("derives the share of AMBIGUOUS calls from the edges, ignoring other relations", async () => {
    const call = (to: string, provenance: GraphEdge["provenance"]): GraphEdge =>
      ({ from: "method:a.cs#Run", to, kind: "calls", provenance });
    const edges: GraphEdge[] = [
      call("method:a.cs#A", "EXTRACTED"),
      call("method:a.cs#B", "AMBIGUOUS"),
      call("method:a.cs#C", "INFERRED"),
      { from: "method:a.cs#Run", to: "method:a.cs#D", kind: "dispatches", provenance: "AMBIGUOUS" },
    ];
    const { cg } = await built(stubExtractor([], edges, { nodeCount: 0, edgeCount: 0 }));

    expect((await cg.status()).quality).toMatchObject({ callEdges: 3, ambiguousCalls: 1, ambiguousCallPercent: 33.3 });
  });

  it("reports 0% ambiguity when the graph has no calls", async () => {
    const { cg } = await built(stubExtractor([], [], undefined));
    expect((await cg.status()).quality).toMatchObject({ callEdges: 0, ambiguousCalls: 0, ambiguousCallPercent: 0 });
  });

  it("counts interface methods without outgoing dispatches, recognising interfaces by implements/inherits edges", async () => {
    const rel = (from: string, to: string, kind: GraphEdge["kind"]): GraphEdge => ({ from, to, kind, provenance: "EXTRACTED" });
    const edges: GraphEdge[] = [
      rel("class:Sql.cs#Sql", "class:IRepo.cs#IRepo", "implements"),
      rel("class:IAudit.cs#IAudit", "class:IRepo.cs#IRepo", "inherits"),
      rel("class:Sql.cs#Sql", "class:Base.cs#Base", "inherits"),
      rel("class:IRepo.cs#IRepo", "method:IRepo.cs#Salvar", "method"),
      rel("class:IRepo.cs#IRepo", "method:IRepo.cs#Remover", "method"),
      rel("class:IAudit.cs#IAudit", "method:IAudit.cs#Auditar", "method"),
      rel("class:Sql.cs#Sql", "method:Sql.cs#Salvar", "method"),
      rel("class:Base.cs#Base", "method:Base.cs#Log", "method"),
      { from: "method:IRepo.cs#Salvar", to: "method:Sql.cs#Salvar", kind: "dispatches", provenance: "INFERRED" },
    ];
    const { cg } = await built(stubExtractor([], edges, undefined));

    // Remover (IRepo) and Auditar (IAudit, an interface extending IRepo); class methods never count.
    expect((await cg.status()).quality?.interfaceMethodsWithoutImplementation)
      .toEqual({ count: 2, sampleIds: ["method:IAudit.cs#Auditar", "method:IRepo.cs#Remover"] });
  });

  it("omits quality when no graph has been built", async () => {
    const cg = new CodeGraph({ extractor: stubExtractor([], [], undefined), store: new MemoryGraphStore() });
    const status = await cg.status();
    expect(status.exists).toBe(false);
    expect(status.quality).toBeUndefined();
  });
});
