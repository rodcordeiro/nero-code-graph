import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CodeGraph,
  FixtureExtractor,
  MemoryGraphStore,
} from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { z } from "zod";
import { CodeGraphMcpHost, neighborsSchema, pathSchema, querySchema } from "../../src/mcp/host.js";

const goldenPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/minimal/graph.golden.json",
);
const dotnetPilotRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/dotnet-pilot",
);

function host(mutations = true) {
  const cg = new CodeGraph({
    extractor: new FixtureExtractor(goldenPath),
    store: new MemoryGraphStore(),
  });
  return new CodeGraphMcpHost({
    codeGraph: cg,
    enableMutations: mutations,
    defaultRepoKey: "fixture.minimal",
    defaultRootLabel: "fixtures/minimal",
  });
}

describe("MCP host cg_* tools", () => {
  it("lists stable cg_* tool names", () => {
    expect(host().listToolNames()).toEqual([
      "cg_generate_graph",
      "cg_graph_status",
      "cg_list_graphs",
      "cg_query_graph",
      "cg_get_node",
      "cg_get_neighbors",
      "cg_shortest_path",
    ]);
  });

  it("accepts hierarchy, dispatch, data and messaging relations in relationFilter", () => {
    const schema = z.object(neighborsSchema);
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["inherits", "implements", "dispatches"] }).success).toBe(true);
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["reads", "writes", "maps_to"] }).success).toBe(true);
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["publishes", "consumes"] }).success).toBe(true);
    // Response-only hop kind (ADR-0007): never a stored edge, so never a filter value.
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["crosses_boundary"] }).success).toBe(false);
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["overrides"] }).success).toBe(false);
  });

  it("accepts a valid test-code filter on query and neighbors, rejects an invalid one, and forwards it", async () => {
    for (const schema of [z.object(neighborsSchema), z.object(querySchema)]) {
      const base = { nodeId: "x", question: "x" };
      expect(schema.safeParse({ ...base, testCodeFilter: "production" }).success).toBe(true);
      expect(schema.safeParse({ ...base, testCodeFilter: "tests" }).success).toBe(false);
    }
    // The golden fixture has no test-code marks: only-test empties the result.
    const h = host();
    await h.cg_generate_graph({});
    const query = await h.cg_query_graph({ question: "PlaceOrder", testCodeFilter: "test" });
    expect(JSON.parse(query.content[0].text).payload.matchedNodeIds).toEqual([]);
  });

  it("accepts attribute filters on query and neighbors, and forwards them", async () => {
    for (const schema of [z.object(neighborsSchema), z.object(querySchema)]) {
      const base = { nodeId: "x", question: "x" };
      expect(schema.safeParse({ ...base, attributeFilter: [{ name: "SwaggerOperation", present: false, argument: "Summary" }] }).success).toBe(true);
      expect(schema.safeParse({ ...base, attributeFilter: [{ present: false }] }).success).toBe(false);
    }
    const h = host(true);
    await h.cg_generate_graph({});
    const neighbors = await h.cg_get_neighbors({
      nodeId: "method:src/orders/OrderService.ts#PlaceOrder", direction: "incoming", relationFilter: ["calls"],
      attributeFilter: [{ name: "HttpGet" }],
    });
    expect(JSON.parse(neighbors.content[0].text).payload.hops).toEqual([]);
    const query = await h.cg_query_graph({ question: "PlaceOrder", attributeFilter: [{ name: "HttpGet" }] });
    expect(JSON.parse(query.content[0].text).payload.matchedNodeIds).toEqual([]);
  });

  it("accepts relationFilter on query, restricts the returned hops to those kinds, and keeps every hop without it", async () => {
    const schema = z.object(querySchema);
    expect(schema.safeParse({ question: "x", relationFilter: ["calls", "maps_to"] }).success).toBe(true);
    expect(schema.safeParse({ question: "x", relationFilter: ["overrides"] }).success).toBe(false);
    const h = host(true);
    await h.cg_generate_graph({});
    const kinds = async (relationFilter?: ("calls" | "method")[]) =>
      [...new Set(JSON.parse((await h.cg_query_graph({ question: "PlaceOrder", relationFilter })).content[0].text)
        .payload.hops.map((hop: { kind: string }) => hop.kind))].sort();
    expect(await kinds()).toEqual(["calls", "method"]);
    expect(await kinds(["calls"])).toEqual(["calls"]);
    const filtered = JSON.parse((await h.cg_query_graph({ question: "PlaceOrder", relationFilter: ["calls"] })).content[0].text).payload;
    expect(filtered.matchedNodeIds).toEqual(["method:src/orders/OrderService.ts#PlaceOrder"]);
    expect(filtered.page.totalHops).toBe(filtered.hops.length);
  });

  it("accepts direction and relationFilter on shortest path, and forwards them", async () => {
    const schema = z.object(pathSchema);
    expect(schema.safeParse({ sourceId: "a", targetId: "b", direction: "both", relationFilter: ["reads"] }).success).toBe(true);
    expect(schema.safeParse({ sourceId: "a", targetId: "b", direction: "incoming" }).success).toBe(false);
    const h = host(true);
    await h.cg_generate_graph({});
    const callee = "method:src/orders/OrderService.ts#PlaceOrder";
    const caller = "method:src/api/OrdersController.ts#create";
    const directed = await h.cg_shortest_path({ sourceId: callee, targetId: caller });
    expect(JSON.parse(directed.content[0].text).payload).toEqual({ error: "path_not_found" });
    const both = await h.cg_shortest_path({ sourceId: callee, targetId: caller, direction: "both", relationFilter: ["calls"] });
    expect(JSON.parse(both.content[0].text).payload.hops.map((hop: { from: string; to: string }) => `${hop.from} -> ${hop.to}`))
      .toEqual([`${caller} -> ${callee}`]);
  });

  it("refuses generate when mutations disabled", async () => {
    const h = host(false);
    const res = await h.cg_generate_graph({});
    expect(res.isError).toBe(true);
  });

  it("generate → status → neighbors who-calls PlaceOrder", async () => {
    const h = host(true);
    const gen = await h.cg_generate_graph({});
    expect(gen.isError).toBeUndefined();
    const genBody = JSON.parse(gen.content[0].text);
    expect(genBody.extractorId).toBe("fake");
    expect(genBody.extractorVersion).toBe("0.0.0");

    const status = await h.cg_graph_status();
    const statusBody = JSON.parse(status.content[0].text);
    expect(statusBody.exists).toBe(true);
    expect(statusBody.extractorId).toBe("fake");
    expect(statusBody.extractorVersion).toBe("0.0.0");

    const neighbors = await h.cg_get_neighbors({
      nodeId: "method:src/orders/OrderService.ts#PlaceOrder",
      direction: "incoming",
      relationFilter: ["calls"],
    });
    const body = JSON.parse(neighbors.content[0].text);
    expect(body.envelope.backend).toBe("project_artifact");
    expect(body.payload.hops[0].provenance).toBe("EXTRACTED");
    expect(body.payload.hops[0].evidence.line).toBe(10);
  });

  it(".NET path: generate/status expose dotnet-ast extractorId/version", async () => {
    const cg = new CodeGraph({
      extractor: new DotnetAstExtractor({ boundRoot: dotnetPilotRoot }),
      store: new MemoryGraphStore(),
    });
    const h = new CodeGraphMcpHost({
      codeGraph: cg,
      enableMutations: true,
      defaultRepoKey: "dotnet-pilot",
      defaultRootLabel: "fixtures/dotnet-pilot",
    });
    const gen = await h.cg_generate_graph({});
    expect(gen.isError).toBeUndefined();
    const genBody = JSON.parse(gen.content[0].text);
    expect(genBody.extractorId).toBe("dotnet-ast");
    expect(genBody.extractorVersion).toBe(new DotnetAstExtractor({ boundRoot: dotnetPilotRoot }).version);
    expect(genBody.nodeCount).toBeGreaterThan(0);

    const status = await h.cg_graph_status();
    const statusBody = JSON.parse(status.content[0].text);
    expect(statusBody.extractorId).toBe("dotnet-ast");
    expect(statusBody.extractorVersion).toBe(new DotnetAstExtractor({ boundRoot: dotnetPilotRoot }).version);
    expect(statusBody.quality).toMatchObject({
      unresolvedBases: expect.any(Number),
      callEdges: expect.any(Number),
      ambiguousCalls: expect.any(Number),
      ambiguousCallPercent: expect.any(Number),
      interfaceMethodsWithoutImplementation: { count: expect.any(Number), sampleIds: expect.any(Array) },
    });
  });
});
