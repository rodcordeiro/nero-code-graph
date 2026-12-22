import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CodeGraph,
  FixtureExtractor,
  MemoryGraphStore,
} from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { z } from "zod";
import { CodeGraphMcpHost, neighborsSchema, pathSchema, querySchema } from "../../src/mcp/host.js";
import { openGraphSet } from "../../src/mcp/graph-set.js";
import { PathSecurityError } from "../../src/store/project-artifact-store.js";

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

/**
 * C# checkout whose `Run` optionally consumes `consume`, publishes `publish` and runs `sql` via Dapper;
 * `vhost` sets the destination (`RabbitMqTarget.ForVHost`) of the publish/consume.
 */
function flowCheckout(step: { consume?: string; publish?: string; sql?: string; vhost?: string }): Record<string, string> {
  const target = step.vhost ? `RabbitMqTarget.ForVHost("${step.vhost}")` : "";
  const consumeArgs = target ? `, new MessageConsumerOptions { Target = ${target} }` : "";
  const publishArgs = target ? `, ${target}` : "";
  return {
    "App.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>",
    "Flow.cs": `namespace App;
using Dapper;
public class Flow {
  private readonly IDbConnection _db;
  private readonly IMessagePublisher _publisher;
  private readonly IMessageConsumer _consumer;
  public async Task Run() {
${step.consume ? `    await _consumer.ConsumeAsync("${step.consume}", Handle${consumeArgs}, ct);\n` : ""}${step.publish ? `    await _publisher.PublishAsync("${step.publish}", body${publishArgs});\n` : ""}${step.sql ? `    _db.Execute("${step.sql}");\n` : ""}  }
  private Task Handle(ReceivedMessage m, CancellationToken ct) => Task.CompletedTask;
}`,
  };
}

/** Path hops as `from kind to [provenance boundaryName]` for crossings, `from kind to` otherwise. */
function pathLines(body: { payload: { hops: { from: string; to: string; kind: string; provenance: string; boundaryName?: string }[] } }): string[] {
  return body.payload.hops.map((hop) => hop.kind === "crosses_boundary"
    ? `${hop.from} ${hop.kind} ${hop.to} ${hop.provenance} ${hop.boundaryName}`
    : `${hop.from} ${hop.kind} ${hop.to}`);
}

/** C# checkout with one Dapper repository method (`sql` runs through `_db.Execute`). */
function dapperCheckout(sql: string): Record<string, string> {
  return {
    "App.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>",
    "Repo.cs": `namespace App;
using Dapper;
public class Repo {
  private readonly IDbConnection _db;
  public void Run() { _db.Execute("${sql}"); }
}`,
  };
}

/** Rewrites a source with a later mtime: the dotnet fingerprint is path + mtime, so a same-tick write would go unseen. */
function rewrite(path: string, source: string): void {
  writeFileSync(path, source);
  const later = new Date(Date.now() + 60_000);
  utimesSync(path, later, later);
}

describe("MCP host graph set (spec 005, ADR-0007)", () => {
  const parents: string[] = [];
  afterEach(() => {
    for (const dir of parents.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** Writes each checkout under one temporary parent (the allowlist) and builds its artifact. */
  async function graphSetHost(checkouts: Record<string, Record<string, string>>, options: { strictFreshness?: boolean; unbuilt?: string[] } = {}) {
    const parent = mkdtempSync(join(tmpdir(), "ncg-set-"));
    parents.push(parent);
    const entries = Object.entries(checkouts).map(([repoKey, files]) => {
      const root = join(parent, repoKey);
      for (const [name, source] of Object.entries(files)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), source);
      }
      return { repoKey, root };
    });
    const graphSet = openGraphSet(entries, { allowedRoots: [parent], strictFreshness: options.strictFreshness, env: {} });
    for (const member of graphSet.members) {
      if (!options.unbuilt?.includes(member.repoKey)) await member.codeGraph.rebuild({ repoKey: member.repoKey, rootLabel: "." });
    }
    const cg = new CodeGraph({ extractor: new FixtureExtractor(goldenPath), store: new MemoryGraphStore() });
    return { parent, h: new CodeGraphMcpHost({ codeGraph: cg, graphSet }) };
  }

  it("lists every graph of the set with repoKey, freshness, fingerprint and extractor version, without absolute paths", async () => {
    const { parent, h } = await graphSetHost({
      vendas: dapperCheckout("INSERT INTO VENDAS.PEDIDO (ID) VALUES (:id)"),
      faturamento: dapperCheckout("SELECT ID FROM PEDIDO"),
    });
    expect(h.listToolNames()).toEqual(expect.arrayContaining(["cg_list_graph_set", "cg_query_boundary"]));

    const res = await h.cg_list_graph_set();
    const text = res.content[0].text;
    expect(text).not.toContain(parent);
    expect(text).not.toContain(parent.replace(/\\/g, "/"));
    const version = new DotnetAstExtractor({ boundRoot: parent }).version;
    expect(JSON.parse(text).graphs).toEqual([
      { repoKey: "vendas", exists: true, stale: false, sourceFingerprint: expect.any(String), extractorId: "dotnet-ast", extractorVersion: version, schemaVersion: 2 },
      { repoKey: "faturamento", exists: true, stale: false, sourceFingerprint: expect.any(String), extractorId: "dotnet-ast", extractorVersion: version, schemaVersion: 2 },
    ]);
  });

  it("listing reports queues published without consumer, consumed without publisher and tables written without reader", async () => {
    const { h } = await graphSetHost({
      a: { ...flowCheckout({ publish: "x_in", sql: "INSERT INTO LOG (ID) VALUES (:id)" }), "Orfa.cs": flowCheckout({ publish: "orfa" })["Flow.cs"].replace("class Flow", "class Orfa") },
      b: flowCheckout({ consume: "x_in", sql: "INSERT INTO PEDIDO (ID) VALUES (:id)" }),
      c: { ...flowCheckout({ consume: "sem_produtor", sql: "SELECT ID FROM PEDIDO" }), "Local.cs": flowCheckout({ sql: "SELECT ID FROM LOG" })["Flow.cs"].replace("class Flow", "class Local") },
      d: flowCheckout({ sql: "INSERT INTO AUDITORIA (ID) VALUES (:id)" }),
    });

    const { indicators } = JSON.parse((await h.cg_list_graph_set()).content[0].text);
    expect(indicators).toEqual({
      publishedWithoutConsumer: [{ id: "a::channel:orfa", boundaryName: "orfa" }],
      consumedWithoutPublisher: [{ id: "c::channel:sem_produtor", boundaryName: "sem_produtor" }],
      writtenWithoutReader: [{ id: "d::table:AUDITORIA", boundaryName: "AUDITORIA" }],
    });
  });

  it("queries a boundary point in every graph: qualified ids, data hops per graph and one envelope per graph", async () => {
    const { parent, h } = await graphSetHost({
      vendas: dapperCheckout("INSERT INTO VENDAS.PEDIDO (ID) VALUES (:id)"),
      faturamento: dapperCheckout("SELECT ID FROM PEDIDO"),
      cadastro: dapperCheckout("SELECT ID FROM CLIENTE"),
    });

    const res = await h.cg_query_boundary({ boundaryName: "pedido" });
    const text = res.content[0].text;
    expect(text).not.toContain(parent);
    expect(text).not.toContain(parent.replace(/\\/g, "/"));
    const body = JSON.parse(text);
    expect(body.envelopes.map((e: { repoKey: string; stale: boolean }) => `${e.repoKey} ${e.stale}`))
      .toEqual(["vendas false", "faturamento false", "cadastro false"]);
    expect(body.payload.points).toEqual([
      { id: "vendas::table:PEDIDO", kind: "table", boundaryName: "PEDIDO", owner: "VENDAS", provenance: "AMBIGUOUS" },
      { id: "faturamento::table:PEDIDO", kind: "table", boundaryName: "PEDIDO", provenance: "AMBIGUOUS" },
    ]);
    expect(body.payload.hops.map((hop: { from: string; to: string; kind: string; evidence: { file: string } }) =>
      `${hop.from} ${hop.kind} ${hop.to} ${hop.evidence.file}`)).toEqual([
      "vendas::method:Repo.cs#Run writes vendas::table:PEDIDO Repo.cs",
      "faturamento::method:Repo.cs#Run reads faturamento::table:PEDIDO Repo.cs",
    ]);
  });

  it("boundary query uses the path's match: owner on one side only is AMBIGUOUS, same owner on both sides INFERRED", async () => {
    const { h } = await graphSetHost({
      vendas: dapperCheckout("INSERT INTO VENDAS.PEDIDO (ID) VALUES (:id)"),
      faturamento: dapperCheckout("SELECT ID FROM VENDAS.PEDIDO"),
      relatorio: dapperCheckout("SELECT ID FROM PEDIDO"),
      cadastro: dapperCheckout("SELECT ID FROM VENDAS.CLIENTE"),
      auditoria: dapperCheckout("SELECT ID FROM VENDAS.CLIENTE"),
    });
    const points = async (boundaryName: string) => JSON.parse((await h.cg_query_boundary({ boundaryName })).content[0].text)
      .payload.points.map((p: { id: string; provenance: string }) => `${p.id} ${p.provenance}`);

    expect(await points("PEDIDO")).toEqual([
      "vendas::table:PEDIDO AMBIGUOUS",
      "faturamento::table:PEDIDO AMBIGUOUS",
      "relatorio::table:PEDIDO AMBIGUOUS",
    ]);
    expect(await points("CLIENTE")).toEqual(["cadastro::table:CLIENTE INFERRED", "auditoria::table:CLIENTE INFERRED"]);
  });

  it("shortest path across the set: publisher in A to reader in C through a queue and a table, two crosses_boundary hops", async () => {
    const { parent, h } = await graphSetHost({
      a: flowCheckout({ publish: "x_in" }),
      b: flowCheckout({ consume: "x_in", sql: "INSERT INTO PEDIDO (ID) VALUES (:id)" }),
      c: flowCheckout({ sql: "SELECT ID FROM PEDIDO" }),
    });
    expect(z.object(pathSchema).safeParse({ sourceId: "a", targetId: "b", acrossGraphSet: true }).success).toBe(true);

    const res = await h.cg_shortest_path({ sourceId: "a::method:Flow.cs#Run", targetId: "c::method:Flow.cs#Run", acrossGraphSet: true });
    const text = res.content[0].text;
    expect(text).not.toContain(parent);
    expect(text).not.toContain(parent.replace(/\\/g, "/"));
    const body = JSON.parse(text);
    expect(body.envelopes.map((e: { repoKey: string; stale: boolean }) => `${e.repoKey} ${e.stale}`))
      .toEqual(["a false", "b false", "c false"]);
    expect(pathLines(body)).toEqual([
      "a::method:Flow.cs#Run publishes a::channel:x_in",
      "a::channel:x_in crosses_boundary b::channel:x_in INFERRED x_in",
      "b::method:Flow.cs#Run consumes b::channel:x_in",
      "b::method:Flow.cs#Run writes b::table:PEDIDO",
      "b::table:PEDIDO crosses_boundary c::table:PEDIDO INFERRED PEDIDO",
      "c::method:Flow.cs#Run reads c::table:PEDIDO",
    ]);
  });

  it("table crossing is AMBIGUOUS with an owner on one side only, never matches different owners, and honors strict freshness", async () => {
    const { parent, h } = await graphSetHost({
      vendas: flowCheckout({ sql: "INSERT INTO VENDAS.PEDIDO (ID) VALUES (:id)" }),
      faturamento: flowCheckout({ sql: "SELECT ID FROM PEDIDO" }),
      estoque: flowCheckout({ sql: "SELECT ID FROM ESTOQUE.PEDIDO" }),
    }, { strictFreshness: true });
    const path = async (targetId: string, allowStale?: boolean) => JSON.parse((await h.cg_shortest_path({
      sourceId: "vendas::method:Flow.cs#Run", targetId, acrossGraphSet: true, allowStale,
    })).content[0].text);

    expect(pathLines(await path("faturamento::method:Flow.cs#Run"))).toEqual([
      "vendas::method:Flow.cs#Run writes vendas::table:PEDIDO",
      "vendas::table:PEDIDO crosses_boundary faturamento::table:PEDIDO AMBIGUOUS PEDIDO",
      "faturamento::method:Flow.cs#Run reads faturamento::table:PEDIDO",
    ]);
    // VENDAS.PEDIDO and ESTOQUE.PEDIDO never meet, not even through faturamento's owner-less PEDIDO:
    // after a crossing the next hop must be local (no two consecutive crosses_boundary).
    expect((await path("estoque::method:Flow.cs#Run")).payload).toEqual({ error: "path_not_found" });

    rewrite(join(parent, "estoque", "Flow.cs"), flowCheckout({ sql: "SELECT ID, QTD FROM ESTOQUE.PEDIDO" })["Flow.cs"]);
    expect((await path("faturamento::method:Flow.cs#Run")).payload).toEqual({ error: "graph_stale", staleRepoKeys: ["estoque"] });
    expect(pathLines(await path("faturamento::method:Flow.cs#Run", true))).toHaveLength(3);
  });

  it("queues with different destinations never connect through a third graph without destination, consistent with the indicators", async () => {
    const { h } = await graphSetHost({
      a: flowCheckout({ publish: "x_in", vhost: "intranet" }),
      b: flowCheckout({ consume: "x_in", vhost: "partners" }),
      c: flowCheckout({ publish: "x_in" }),
    });
    const path = async (sourceId: string, targetId: string) => JSON.parse((await h.cg_shortest_path({
      sourceId, targetId, acrossGraphSet: true,
    })).content[0].text);

    expect((await path("a::method:Flow.cs#Run", "b::method:Flow.cs#Run")).payload).toEqual({ error: "path_not_found" });
    expect(pathLines(await path("c::method:Flow.cs#Run", "b::method:Flow.cs#Run"))).toEqual([
      "c::method:Flow.cs#Run publishes c::channel:x_in",
      "c::channel:x_in crosses_boundary b::channel:partners/x_in AMBIGUOUS x_in",
      "b::method:Flow.cs#Run consumes b::channel:partners/x_in",
    ]);
    const { indicators } = JSON.parse((await h.cg_list_graph_set()).content[0].text);
    expect(indicators.publishedWithoutConsumer).toEqual([{ id: "a::channel:intranet/x_in", boundaryName: "intranet/x_in" }]);
  });

  it("shortest path across the set returns node_not_found when source or target does not exist, even when equal", async () => {
    const { h } = await graphSetHost({ a: flowCheckout({ publish: "x_in" }), b: flowCheckout({ consume: "x_in" }) });
    const path = async (sourceId: string, targetId: string) => JSON.parse((await h.cg_shortest_path({
      sourceId, targetId, acrossGraphSet: true,
    })).content[0].text).payload;

    expect(await path("a::method:Flow.cs#Nada", "a::method:Flow.cs#Nada")).toEqual({ error: "node_not_found" });
    expect(await path("a::method:Flow.cs#Run", "b::method:Flow.cs#Nada")).toEqual({ error: "node_not_found" });
    expect(await path("a::method:Flow.cs#Run", "a::method:Flow.cs#Run")).toEqual({ hops: [] });
  });

  it("with strict freshness a member without artifact is graph_missing (not stale); allowStale skips it with exists false", async () => {
    const { h } = await graphSetHost({
      vendas: dapperCheckout("INSERT INTO VENDAS.PEDIDO (ID) VALUES (:id)"),
      faturamento: dapperCheckout("SELECT ID FROM PEDIDO"),
    }, { strictFreshness: true, unbuilt: ["faturamento"] });

    const refused = JSON.parse((await h.cg_query_boundary({ boundaryName: "PEDIDO" })).content[0].text);
    expect(refused.payload).toEqual({ error: "graph_missing", missingRepoKeys: ["faturamento"] });
    const path = JSON.parse((await h.cg_shortest_path({
      sourceId: "vendas::method:Repo.cs#Run", targetId: "vendas::table:PEDIDO", acrossGraphSet: true,
    })).content[0].text);
    expect(path.payload).toEqual({ error: "graph_missing", missingRepoKeys: ["faturamento"] });

    const allowed = JSON.parse((await h.cg_query_boundary({ boundaryName: "PEDIDO", allowStale: true })).content[0].text);
    expect(allowed.payload.points.map((p: { id: string }) => p.id)).toEqual(["vendas::table:PEDIDO"]);
    expect(allowed.envelopes.map((e: { repoKey: string; exists: boolean }) => `${e.repoKey} ${e.exists}`))
      .toEqual(["vendas true", "faturamento false"]);
  });

  it("refuses a checkout outside the allowlist, naming its repoKey without the path", () => {
    const allowed = mkdtempSync(join(tmpdir(), "ncg-set-allowed-"));
    const outside = mkdtempSync(join(tmpdir(), "ncg-set-outside-"));
    parents.push(allowed, outside);
    let refused: unknown;
    try {
      openGraphSet([{ repoKey: "fora", root: outside }], { allowedRoots: [allowed], env: {} });
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(PathSecurityError);
    expect((refused as Error).message).toBe("graph set checkout 'fora' refused: bound root not in allowlist");
    expect((refused as Error).cause).toBeInstanceOf(PathSecurityError);
  });

  it("with strict freshness refuses the set when any graph is stale, unless allowStale", async () => {
    const { parent, h } = await graphSetHost({
      vendas: dapperCheckout("INSERT INTO VENDAS.PEDIDO (ID) VALUES (:id)"),
      faturamento: dapperCheckout("SELECT ID FROM PEDIDO"),
    }, { strictFreshness: true });
    rewrite(join(parent, "faturamento", "Repo.cs"), dapperCheckout("SELECT ID, STATUS FROM PEDIDO")["Repo.cs"]);

    const refused = JSON.parse((await h.cg_query_boundary({ boundaryName: "PEDIDO" })).content[0].text);
    expect(refused.payload).toEqual({ error: "graph_stale", staleRepoKeys: ["faturamento"] });
    expect(refused.envelopes.map((e: { repoKey: string; stale: boolean }) => `${e.repoKey} ${e.stale}`))
      .toEqual(["vendas false", "faturamento true"]);

    const allowed = JSON.parse((await h.cg_query_boundary({ boundaryName: "PEDIDO", allowStale: true })).content[0].text);
    expect(allowed.payload.points.map((p: { id: string }) => p.id)).toEqual(["vendas::table:PEDIDO", "faturamento::table:PEDIDO"]);
    const listed = JSON.parse((await h.cg_list_graph_set()).content[0].text).graphs;
    expect(listed.map((g: { repoKey: string; stale: boolean }) => `${g.repoKey} ${g.stale}`)).toEqual(["vendas false", "faturamento true"]);
  });
});
