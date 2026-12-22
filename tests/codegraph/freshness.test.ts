import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CodeGraph,
  FixtureExtractor,
  MemoryGraphStore,
} from "../../src/codegraph/index.js";
import { GRAPH_SCHEMA_VERSION, type GraphDocument } from "../../src/contracts/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { TypescriptAstExtractor } from "../../src/extractors/typescript-ast-extractor.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const goldenPath = join(root, "fixtures/minimal/graph.golden.json");
const dotnetPilotRoot = join(root, "fixtures/dotnet-pilot");

describe("freshness (stale + strict + V5)", () => {
  it.each([
    { id: "replacement", version: "0.0.0" },
    { id: "fake", version: "0.0.1" },
    // Spec 004 / ADR-0006: the stored golden v1 (same extractor id and version) is read by the
    // status and is stale because the active extractor produces schemaVersion 2.
    { id: "dotnet-ast", version: "0.6.0", storedV1: true },
  ])("marks extractor changes stale and requires rebuild for $id@$version", async ({ id, version, storedV1 }) => {
    const store = new MemoryGraphStore();
    const indexed = await new CodeGraph({
      extractor: new FixtureExtractor(goldenPath), store,
    }).rebuild({ repoKey: "migration", rootLabel: "fixture" });
    expect(indexed.schemaVersion).toBe(GRAPH_SCHEMA_VERSION);
    if (storedV1) {
      const v1 = JSON.parse(readFileSync(goldenPath, "utf8")) as GraphDocument;
      expect(v1.schemaVersion).toBe(1);
      await store.write({ ...v1, sourceFingerprint: indexed.sourceFingerprint, extractorId: id, extractorVersion: version });
      expect((await new CodeGraph({ extractor: new FixtureExtractor(goldenPath), store }).status()).nodeCount).toBe(8);
    }
    const cg = new CodeGraph({
      store,
      strictFreshness: true,
      extractor: {
        id, version,
        fingerprint: async () => indexed.sourceFingerprint,
        extract: async (target) => ({
          ...indexed, target, builtAt: new Date().toISOString(),
          extractorId: id, extractorVersion: version,
        }),
      },
    });
    expect((await cg.status()).stale).toBe(true);
    expect((await cg.queryGraph("PlaceOrder")).payload).toEqual({ error: "graph_stale" });
    const allowed = await cg.queryGraph("PlaceOrder", { allowStale: true });
    expect(allowed.envelope.stale).toBe(true);
    expect("hops" in allowed.payload).toBe(true);
    await cg.rebuild({ repoKey: "migration", rootLabel: "fixture" });
    const status = await cg.status();
    expect(status.stale).toBe(false);
    expect(status.extractorId).toBe(id);
    expect(status.extractorVersion).toBe(version);
  });

  it("refuses a typescript-ast 0.2.0 document of unchanged sources until the 0.3.0 rebuild", async () => {
    const store = new MemoryGraphStore();
    const cg = new CodeGraph({
      extractor: new TypescriptAstExtractor({ boundRoot: join(root, "fixtures/ts-pilot") }), store, strictFreshness: true,
    });
    const target = { repoKey: "ts-upgrade", rootLabel: "fixture" };
    await store.write({ ...await cg.rebuild(target), extractorVersion: "0.2.0" });
    expect(await cg.status()).toMatchObject({ stale: true, extractorVersion: "0.2.0" });
    expect((await cg.queryGraph("PlaceOrder")).payload).toEqual({ error: "graph_stale" });
    await cg.rebuild(target);
    expect(await cg.status()).toMatchObject({ stale: false, extractorVersion: "0.3.0" });
  });

  it("marks stale when HEAD diverges from indexed gitCommit", async () => {
    const store = new MemoryGraphStore();
    const indexed = new CodeGraph({
      extractor: new FixtureExtractor(goldenPath),
      store,
      currentGitCommit: "aaa",
    });
    await indexed.rebuild({
      repoKey: "fixture.minimal",
      rootLabel: "fixtures/minimal",
    });
    const drifted = new CodeGraph({
      extractor: new FixtureExtractor(goldenPath),
      store,
      currentGitCommit: "bbb",
    });
    const status = await drifted.status();
    expect(status.stale).toBe(true);
    const neighbors = await drifted.getNeighbors({
      nodeId: "method:src/orders/OrderService.ts#PlaceOrder",
      direction: "incoming",
    });
    expect(neighbors.envelope.stale).toBe(true);
  });

  it("strictFreshness refuses every query unless allowStale", async () => {
    const store = new MemoryGraphStore();
    const target = { repoKey: "fixture.minimal", rootLabel: "fixtures/minimal" };
    await new CodeGraph({ extractor: new FixtureExtractor(goldenPath), store, currentGitCommit: "aaa" }).rebuild(target);
    const cg = new CodeGraph({
      extractor: new FixtureExtractor(goldenPath), store, currentGitCommit: "bbb", strictFreshness: true,
    });
    const classId = "class:src/orders/OrderService.ts#OrderService";
    const placeOrder = "method:src/orders/OrderService.ts#PlaceOrder";
    const create = "method:src/api/OrdersController.ts#create";
    const queries = {
      getNode: (allowStale?: boolean) => cg.getNode(classId, { allowStale }),
      getNeighbors: (allowStale?: boolean) => cg.getNeighbors({ nodeId: placeOrder, allowStale }),
      shortestPath: (allowStale?: boolean) => cg.shortestPath(create, placeOrder, { allowStale }),
      queryGraph: (allowStale?: boolean) => cg.queryGraph("PlaceOrder", { allowStale }),
    };
    for (const [name, query] of Object.entries(queries)) {
      expect((await query()).payload, name).toEqual({ error: "graph_stale" });
      const allowed = await query(true);
      expect(allowed.envelope.stale, name).toBe(true);
      expect(allowed.payload, name).not.toHaveProperty("error");
    }
  });

  it("V5: a new caller changes the fingerprint, marks the graph stale, and the rebuild picks it up", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "ncg-v5-"));
    for (const rel of ["src/Api/OrdersController.cs", "src/Orders/OrderService.cs"]) {
      const dest = join(tmp, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, readFileSync(join(dotnetPilotRoot, rel)));
    }
    const cg = new CodeGraph({
      extractor: new DotnetAstExtractor({ boundRoot: tmp }), store: new MemoryGraphStore(), currentGitCommit: "c0",
    });
    const placeOrder = "method:src/Orders/OrderService.cs#PlaceOrder";
    const callers = async () => {
      const result = await cg.getNeighbors({ nodeId: placeOrder, direction: "incoming", relationFilter: ["calls"], allowStale: true });
      if (!("hops" in result.payload)) throw new Error("missing hops");
      return result.payload.hops.map(hop => hop.from).sort();
    };
    await cg.rebuild({ repoKey: "v5", rootLabel: "v5" });
    const before = await cg.status();
    expect(before.stale).toBe(false);
    expect(await callers()).toEqual(["method:src/Api/OrdersController.cs#create"]);

    // Drift: add a second caller without rebuilding yet.
    writeFileSync(join(tmp, "src/Api/LegacyOrders.cs"), `namespace Pilot.Api;
using Pilot.Orders;
public class LegacyOrders {
  private readonly OrderService _orders;
  public void place(string id) { _orders.PlaceOrder(id); }
}
`);
    expect((await cg.status()).stale).toBe(true);
    expect(await callers()).toEqual(["method:src/Api/OrdersController.cs#create"]);

    await cg.rebuild({ repoKey: "v5", rootLabel: "v5" });
    const after = await cg.status();
    expect(after.stale).toBe(false);
    expect(after.sourceFingerprint).not.toBe(before.sourceFingerprint);
    expect(after.extractorVersion).toBe("0.6.0");
    expect(await callers()).toEqual(["method:src/Api/LegacyOrders.cs#place", "method:src/Api/OrdersController.cs#create"]);
  });
});
