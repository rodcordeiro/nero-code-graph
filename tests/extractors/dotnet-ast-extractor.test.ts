import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";

const pilotRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/dotnet-pilot",
);

describe("DotnetAstExtractor (code-only)", () => {
  it("extracts using-scoped PlaceOrder callers with file:line", async () => {
    const cg = new CodeGraph({
      extractor: new DotnetAstExtractor({ boundRoot: pilotRoot }),
      store: new MemoryGraphStore(),
    });
    await cg.rebuild({
      repoKey: "dotnet-pilot",
      rootLabel: "fixtures/dotnet-pilot",
    });
    const placeOrder = "method:src/Orders/OrderService.cs#PlaceOrder";
    const res = await cg.getNeighbors({
      nodeId: placeOrder,
      direction: "incoming",
      relationFilter: ["calls"],
    });
    expect(res.payload).toEqual({ hops: [{
      from: "method:src/Api/OrdersController.cs#create", to: placeOrder, kind: "calls", provenance: "EXTRACTED",
      evidence: { file: "src/Api/OrdersController.cs", line: 16 },
    }] });
  });

  it("extracts methods without access modifiers (implicit private)", async () => {
    const extractor = new DotnetAstExtractor({ boundRoot: pilotRoot });
    const doc = await extractor.extract({
      repoKey: "dotnet-pilot",
      rootLabel: "fixtures/dotnet-pilot",
    });
    const helper = doc.nodes.find(
      (n) => n.id === "method:src/Orders/OrderService.cs#InternalHelper",
    );
    expect(helper).toMatchObject({
      kind: "method", name: "InternalHelper", location: { file: "src/Orders/OrderService.cs", line: 14 },
    });
  });

  it("does not persist string literal values as node fields", async () => {
    const extractor = new DotnetAstExtractor({ boundRoot: pilotRoot });
    const doc = await extractor.extract({
      repoKey: "dotnet-pilot",
      rootLabel: "fixtures/dotnet-pilot",
    });
    expect(doc.nodes.length).toBeGreaterThan(0);
    expect(doc.extractorId).toBe("dotnet-ast");
    expect(doc.extractorVersion).toBe(extractor.version);
    const blob = JSON.stringify(doc);
    expect(blob.includes("secret-should-not-appear")).toBe(false);
    for (const n of doc.nodes) {
      expect(Object.keys(n).sort()).toEqual(
        expect.arrayContaining(["id", "kind", "name", "location"]),
      );
      expect(n.language).toBe("csharp");
    }
  });
});
