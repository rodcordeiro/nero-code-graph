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
import { CodeGraphMcpHost, neighborsSchema, querySchema } from "../../src/mcp/host.js";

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

  it("accepts hierarchy and dispatch relations in relationFilter", () => {
    const schema = z.object(neighborsSchema);
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["inherits", "implements", "dispatches"] }).success).toBe(true);
    expect(schema.safeParse({ nodeId: "x", relationFilter: ["overrides"] }).success).toBe(false);
  });

  it("accepts the test-code filter on query and neighbors and forwards it to CodeGraph", async () => {
    for (const schema of [z.object(neighborsSchema), z.object(querySchema)]) {
      const base = { nodeId: "x", question: "x" };
      for (const testCodeFilter of ["production", "test", "both"]) {
        expect(schema.safeParse({ ...base, testCodeFilter }).success).toBe(true);
      }
      expect(schema.safeParse({ ...base, testCodeFilter: "tests" }).success).toBe(false);
    }
    // The golden fixture has no test-code marks: only-test empties the result.
    const h = host();
    await h.cg_generate_graph({});
    const matched = async (testCodeFilter?: "production" | "test") =>
      JSON.parse((await h.cg_query_graph({ question: "PlaceOrder", testCodeFilter })).content[0].text).payload.matchedNodeIds;
    expect((await matched("production")).length).toBeGreaterThan(0);
    expect(await matched("test")).toEqual([]);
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
