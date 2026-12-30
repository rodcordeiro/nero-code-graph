import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { useDotnetGraph } from "../codegraph/helpers/dotnet-graph.js";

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

describe("C# region directives (spec 007)", () => {
  const graph = useDotnetGraph("dotnet-regions");
  const TYPES = {
    "IRepo.cs": "namespace Example;\npublic interface IRepo { void Open(); void Add(int a); void Add(int a, string b, object c, int d, int e); }",
    "Repo.cs": "namespace Example;\npublic sealed class Repo : IRepo { public void Open() {} public void Add(int a) {} public void Add(int a, string b, object c, int d, int e) {} }",
  };

  /** Outgoing edges of `method` in `C.cs` as `kind to provenance line`, sorted. */
  async function edges(sources: Record<string, string>, method: string, kinds: EdgeKind[] = ["calls"]) {
    const cg = await graph({ ...TYPES, ...sources });
    const { payload } = await cg.getNeighbors({ nodeId: `method:C.cs#${method}`, direction: "outgoing", relationFilter: kinds });
    if (!("hops" in payload)) throw new Error(`no hops: ${JSON.stringify(payload)}`);
    return payload.hops.map((hop) => `${hop.kind} ${hop.to} ${hop.provenance} ${hop.evidence?.line}`).sort();
  }

  const caller = (directives: string[], eol = "\n") => [
    "namespace Example;", "public class Caller {", " private IRepo repo = new Repo();", " public void Run(){",
    "try { repo.Open();", 'repo.Add(1,"b",null,2,3); } catch { return; }',
    ...directives, "repo = new Repo();", "repo.Open();", ...directives.map(() => "#endregion"), "} }",
  ].join(eol);

  it.each([
    ["no directive", [""]],
    ["title ending in an unknown identifier", ["#region Caixa da Tabela Carga_ADP"]],
    ["title ending in a local class", ["#region Troca do Repo"]],
    ["title ending in punctuation", ["#region Caixa da Tabela Carga_ADP!"]],
    ["no title", ["  #region"]],
    ["nested regions, with a space after the hash", ["#region Fora Repo", "\t# region Dentro Repo"]],
    ["end of a region right before the assignment", ["#region Vazia", "#endregion Repo"]],
    ["title with quotes and comment openers", ['#region """ d\'agua /* Repo']],
  ])("does not change the resolved calls: %s", async (_, directives) => {
    const lastOpenLine = 8 + directives.length;
    const expected = [
      "calls method:IRepo.cs#Add AMBIGUOUS 6",
      `calls method:IRepo.cs#Open EXTRACTED ${lastOpenLine}`,
      "calls method:IRepo.cs#Open EXTRACTED 5",
    ].sort();
    for (const eol of ["\n", "\r\n"]) expect(await edges({ "C.cs": caller(directives, eol) }, "Run")).toEqual(expected);
  });

  it("keeps real declarations and scopes around a region", async () => {
    const source = `namespace Example;
public class Caller {
 #region Campos Repo
 private IRepo first;
 private IRepo second;
 #endregion
 public void Local() {
  #region Troca IRepo
  Repo
   repo = new Repo();
  repo.Open();
  #endregion
 }
 public void Parameter(Repo first) {
  #region Troca IRepo
  first = null;
  first.Open();
  this.first.Open();
  second.Open();
  #endregion
 }
 public void Inferred(dynamic other) {
  var repo = new Repo();
  repo.Open();
  #region Troca Repo
  repo = other;
  repo.Open();
  #endregion
 }
}`;
    expect(await edges({ "C.cs": source }, "Local")).toEqual(["calls method:Repo.cs#Open EXTRACTED 11"]);
    expect(await edges({ "C.cs": source }, "Parameter")).toEqual([
      "calls method:IRepo.cs#Open EXTRACTED 18", "calls method:IRepo.cs#Open EXTRACTED 19", "calls method:Repo.cs#Open EXTRACTED 17",
    ]);
    expect(await edges({ "C.cs": source }, "Inferred")).toEqual([
      "calls method:IRepo.cs#Open AMBIGUOUS 27", "calls method:Repo.cs#Open AMBIGUOUS 27", "calls method:Repo.cs#Open EXTRACTED 24",
    ]);
  });

  it("does not read a title as a type declaration, keeping interface to implementation links", async () => {
    const cg = await graph({
      "IRepo.cs": TYPES["IRepo.cs"],
      "Repo.cs": "namespace Example;\n#region interface IRepo { void Open(); }\npublic class Repo : IRepo { public void Open() {} }\n#endregion",
    });
    const { payload } = await cg.getNeighbors({ nodeId: "method:IRepo.cs#Open", direction: "outgoing", relationFilter: ["dispatches"] });
    expect(payload).toEqual({ hops: [{
      from: "method:IRepo.cs#Open", to: "method:Repo.cs#Open", kind: "dispatches", provenance: "INFERRED",
      evidence: { file: "Repo.cs", line: 3 },
    }] });
    expect((await cg.getNode("class:Repo.cs#IRepo")).payload).toEqual({ error: "node_not_found" });
  });

  it("does not read a directive inside strings and comments", async () => {
    const source = `namespace Example;
public class Caller {
 public void Run(IRepo repo) {
  var text = @"
#region Repo"; repo.Open();
  /*
#region Repo */ repo.Open();
 }
}`;
    expect(await edges({ "C.cs": source }, "Run")).toEqual([
      "calls method:IRepo.cs#Open EXTRACTED 5", "calls method:IRepo.cs#Open EXTRACTED 7",
    ]);
  });

  it("keeps the declared type of a property receiver", async () => {
    const source = `namespace Example;
public class A { public string Name { get; set; } }
public class B { public string Name { get; set; } }
public class Caller {
 public void Run(A item, A other) {
  #region Troca B
  item = other;
  var name = item.Name;
  #endregion
 }
}`;
    expect(await edges({ "C.cs": source }, "Run", ["reads", "writes"])).toEqual(["reads property:C.cs#A.Name EXTRACTED 8"]);
  });
});
