import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  GRAPH_SCHEMA_VERSION,
  makeNodeId,
  parseNodeId,
  type GraphDocument,
} from "../../src/contracts/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("GraphDocument golden", () => {
  it.each([
    { file: "graph.golden.json", schemaVersion: 1 },
    // Spec 004 / ADR-0006: one node of each data kind and each new relation.
    // Spec 005 / ADR-0007: a `channel` with `boundaryName` and a `publishes` edge (additive in v2).
    { file: "graph.golden.v2.json", schemaVersion: GRAPH_SCHEMA_VERSION },
  ])("$file is a valid v$schemaVersion document: target identity, ids from makeNodeId, provenance on every edge", ({ file, schemaVersion }) => {
    const doc = JSON.parse(readFileSync(join(root, "fixtures/minimal", file), "utf8")) as GraphDocument;
    expect(doc.schemaVersion).toBe(schemaVersion);
    expect(doc.sourceFingerprint).toBeTruthy();
    expect(doc.target.repoKey).toBe("fixture.minimal");
    const ids = new Set(doc.nodes.map((node) => node.id));
    for (const node of doc.nodes) {
      const parts = parseNodeId(node.id);
      expect(parts.kind).toBe(node.kind);
      expect(makeNodeId(parts)).toBe(node.id);
      if (parts.relativePath !== undefined) expect(parts.relativePath).toBe(node.location.file);
      // `Classe.Propriedade` / `TABELA.COLUNA`: the node name is the last segment.
      expect([node.name, `.${node.name}`].some((tail) => parts.symbol.endsWith(tail))).toBe(true);
      // ADR-0007: the boundary name is the id without the `kind:` prefix.
      if (node.boundaryName !== undefined) expect(`${node.kind}:${node.boundaryName}`).toBe(node.id);
    }
    for (const edge of doc.edges) {
      expect(ids.has(edge.from) && ids.has(edge.to)).toBe(true);
      expect(["EXTRACTED", "INFERRED", "AMBIGUOUS"]).toContain(edge.provenance);
      // `crosses_boundary` is a response hop only, never a persisted edge (ADR-0007).
      expect(edge.kind).not.toBe("crosses_boundary");
    }
  });
});
