import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  GRAPH_SCHEMA_VERSION,
  makeNodeId,
  type GraphDocument,
} from "../../src/contracts/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const goldenPath = join(root, "fixtures/minimal/graph.golden.json");

describe("GraphDocument golden (schemaVersion 1)", () => {
  const doc = JSON.parse(readFileSync(goldenPath, "utf8")) as GraphDocument;

  it("is a valid v1 document: schema, target identity, ids from makeNodeId, provenance on every edge", () => {
    expect(doc.schemaVersion).toBe(GRAPH_SCHEMA_VERSION);
    expect(doc.sourceFingerprint).toBeTruthy();
    expect(doc.target.repoKey).toBe("fixture.minimal");
    for (const node of doc.nodes) {
      expect(node.id).toBe(makeNodeId({ kind: node.kind, relativePath: node.location.file, symbol: node.name }));
    }
    for (const edge of doc.edges) {
      expect(["EXTRACTED", "INFERRED", "AMBIGUOUS"]).toContain(edge.provenance);
    }
  });
});
