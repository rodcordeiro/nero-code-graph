import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CodeGraph,
  FixtureExtractor,
  MemoryGraphStore,
} from "../../src/codegraph/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const goldenPath = join(root, "fixtures/minimal/graph.golden.json");

function createGraph(gitCommit?: string) {
  return new CodeGraph({
    extractor: new FixtureExtractor(goldenPath),
    store: new MemoryGraphStore(),
    currentGitCommit: gitCommit,
  });
}

describe("CodeGraph seam", () => {
  it("rebuild → status → getNeighbors who-calls PlaceOrder with EXTRACTED file:line", async () => {
    const cg = createGraph("0000000000000000000000000000000000000000");
    await cg.rebuild({
      repoKey: "fixture.minimal",
      rootLabel: "fixtures/minimal",
    });
    const status = await cg.status();
    expect(status.exists).toBe(true);
    expect(status.nodeCount).toBe(8);

    const placeOrder = "method:src/orders/OrderService.ts#PlaceOrder";
    const neighbors = await cg.getNeighbors({
      nodeId: placeOrder,
      direction: "incoming",
      relationFilter: ["calls"],
    });
    expect(neighbors.envelope).toMatchObject({ stale: false, backend: "project_artifact" });
    const call = {
      from: "method:src/api/OrdersController.ts#create", to: placeOrder, kind: "calls", provenance: "EXTRACTED",
      evidence: { file: "src/api/OrdersController.ts", line: 10 },
    };
    expect(neighbors.payload).toEqual({ hops: [call] });

    // query_graph matches by name and must surface the incoming call too.
    const query = await cg.queryGraph("who calls PlaceOrder");
    if (!("hops" in query.payload)) throw new Error("expected hops");
    expect(query.payload.matchedNodeIds).toContain(placeOrder);
    expect(query.payload.hops).toContainEqual(call);
  });

  it("get_node round-trips a known class", async () => {
    const cg = createGraph();
    await cg.rebuild({
      repoKey: "fixture.minimal",
      rootLabel: "fixtures/minimal",
    });
    const id = "class:src/orders/OrderService.ts#OrderService";
    const res = await cg.getNode(id);
    expect(res.payload).toEqual({ node: expect.objectContaining({
      id, kind: "class", name: "OrderService", location: { file: "src/orders/OrderService.ts", line: 5 },
    }) });
  });
});
