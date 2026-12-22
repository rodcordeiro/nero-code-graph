import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { GraphDocument } from "../../src/contracts/types.js";
import {
  TypescriptAstExtractor,
  fingerprintTsSources,
} from "../../src/extractors/typescript-ast-extractor.js";

const pilotRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/ts-pilot",
);

describe("TypescriptAstExtractor (code-only)", () => {
  // One extraction for the whole file: building the TypeScript program is the expensive part.
  let cg: CodeGraph;
  let doc: GraphDocument;
  beforeAll(async () => {
    const store = new MemoryGraphStore();
    cg = new CodeGraph({ extractor: new TypescriptAstExtractor({ boundRoot: pilotRoot }), store });
    await cg.rebuild({ repoKey: "ts-pilot", rootLabel: "fixtures/ts-pilot" });
    doc = (await store.read())!;
  });

  it("extracts import-scoped PlaceOrder callers with file:line", async () => {
    const res = await cg.getNeighbors({
      nodeId: "method:src/orders/OrderService.ts#PlaceOrder",
      direction: "incoming",
      relationFilter: ["calls"],
    });
    expect(res.payload).toEqual({ hops: [expect.objectContaining({
      from: "method:src/api/OrdersController.ts#create",
      kind: "calls",
      provenance: "EXTRACTED",
      evidence: { file: "src/api/OrdersController.ts", line: expect.any(Number) },
    })] });
  });

  it("does not persist string literal values as node fields", () => {
    expect(JSON.stringify(doc).includes("secret-should-not-appear")).toBe(false);
    for (const n of doc.nodes) {
      expect(Object.keys(n)).toEqual(expect.arrayContaining(["id", "kind", "name", "location"]));
      expect(n.language).toBe("typescript");
    }
  });

  it("changes the source fingerprint when a TypeScript file is edited or added", () => {
    const root = mkdtempSync(join(tmpdir(), "ncg-ts-fingerprint-"));
    try {
      writeFileSync(join(root, "a.ts"), "export const a = 1;\n");
      const before = fingerprintTsSources(root);
      expect(fingerprintTsSources(root)).toBe(before);
      utimesSync(join(root, "a.ts"), new Date(2000, 0, 1), new Date(2000, 0, 1));
      const edited = fingerprintTsSources(root);
      expect(edited).not.toBe(before);
      writeFileSync(join(root, "b.ts"), "export const b = 2;\n");
      expect(fingerprintTsSources(root)).not.toBe(edited);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
