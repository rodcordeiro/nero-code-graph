import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Exercise the real extractor through the public CodeGraph seam. */
async function graph(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-resolution-"));
  roots.push(root);
  for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
  const cg = new CodeGraph({
    extractor: new DotnetAstExtractor({ boundRoot: root }),
    store: new MemoryGraphStore(),
  });
  await cg.rebuild({ repoKey: "dotnet-resolution", rootLabel: "fixture" });
  return cg;
}

describe("C# call resolution via CodeGraph", () => {
  it("emits one calls edge per call site, never repeats one, and queries return exactly the artifact edges", async () => {
    const store = new MemoryGraphStore();
    const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-resolution-"));
    roots.push(root);
    writeFileSync(join(root, "Service.cs"), "namespace Demo; public class Service { public void Enviar() {} }");
    writeFileSync(join(root, "ServiceTests.cs"), `namespace Demo;
public class ServiceTests {
  public void Deve_Enviar(Service service) {
    service.Enviar();
    service.Enviar(); service.Enviar();
    service.Enviar();
  }
}`);
    const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store });
    await cg.rebuild({ repoKey: "dotnet-resolution", rootLabel: "fixture" });
    const doc = (await store.read())!;
    const keys = doc.edges.map(edge => JSON.stringify(edge));
    expect(new Set(keys).size).toBe(keys.length);
    const artifact = doc.edges.filter(edge => edge.kind === "calls" && edge.to === "method:Service.cs#Enviar");
    // Two calls on line 5 share from/to/evidence: one edge. Distinct lines: distinct edges.
    expect(artifact.map(edge => edge.evidence?.line)).toEqual([4, 5, 6]);
    const neighbors = await cg.getNeighbors({ nodeId: "method:Service.cs#Enviar", direction: "both", relationFilter: ["calls"] });
    expect("hops" in neighbors.payload && neighbors.payload.hops.length).toBe(3);
    const query = await cg.queryGraph("Enviar", { limit: 100 });
    if (!("hops" in query.payload)) throw new Error("missing hops");
    expect(query.payload.hops.filter(hop => hop.kind === "calls")).toHaveLength(3);
  });

  it("resolves explicit base calls only within the verified class hierarchy", async () => {
    const cg = await graph({
      "Ancestor.cs": "namespace Library; public class Ancestor { protected virtual void Run(int x) {} private void Hidden() {} }",
      "Parent.cs": "namespace Library; public class Parent : Ancestor { protected void Run() {} }",
      "Other.cs": "namespace Demo; public class Other { public void Run(int x) {} }",
      "Child.cs": `namespace Demo;
using Library;
public class Child : Parent {
  protected override void Run(int x) {
    base.Run(x);
    base.Hidden();
  }
  public void Start() { base.Run(); }
}`,
    });
    for (const [caller, target, line] of [["Run", "Ancestor", 5], ["Start", "Parent", 8]] as const) {
      const result = await cg.getNeighbors({ nodeId: `method:Child.cs#${caller}`, direction: "outgoing", relationFilter: ["calls"] });
      expect(result.payload).toEqual({ hops: [expect.objectContaining({
        to: `method:${target}.cs#Run`, provenance: "EXTRACTED", evidence: { file: "Child.cs", line },
      })] });
    }
  });

  it("keeps uncertain overload returns from confirming a receiver", async () => {
    const cg = await graph({
      "Service.cs": "namespace Demo; class Service { public void Send() {} }",
      "Parent.cs": `namespace Demo;
class Parent {
  protected Service Build(int x) => null;
  protected Service Build(string x) => null;
  protected Service Make() => null;
}`,
      "Child.cs": `namespace Demo;
class Child : global::Demo.Parent {
  public void Start() {
    var ambiguous = base.Build(1);
    ambiguous.Send();
    var resolved = base.Make();
    resolved.Send();
  }
}`,
    });
    const result = await cg.getNeighbors({ nodeId: "method:Child.cs#Start", direction: "outgoing", relationFilter: ["calls"] });
    expect(result.payload).toEqual({ hops: expect.arrayContaining([
      expect.objectContaining({ to: "method:Parent.cs#Build", provenance: "AMBIGUOUS", evidence: { file: "Child.cs", line: 4 } }),
      expect.objectContaining({ to: "method:Service.cs#Send", provenance: "AMBIGUOUS", evidence: { file: "Child.cs", line: 5 } }),
      expect.objectContaining({ to: "method:Parent.cs#Make", provenance: "EXTRACTED", evidence: { file: "Child.cs", line: 6 } }),
      expect.objectContaining({ to: "method:Service.cs#Send", provenance: "EXTRACTED", evidence: { file: "Child.cs", line: 7 } }),
    ]) });
  });

  it("stops at interfaces, unresolved bases and cycles", async () => {
    const cg = await graph({
      "Contract.cs": "namespace Demo; interface Contract { void Run(); }",
      "InterfaceChild.cs": "namespace Demo; class InterfaceChild : Contract { public void Start() { base.Run(); } }",
      "ExternalChild.cs": "namespace Demo; class ExternalChild : External { public void Start() { base.Run(); } }",
      "Parent.cs": "namespace Demo; class Parent : CycleChild { public void Run() {} }",
      "CycleChild.cs": "namespace Demo; class CycleChild : Parent { public void Start() { base.Run(); } }",
      "Bridge.cs": "namespace Demo; class Bridge : External { public void Run() {} }",
      "LocalChild.cs": "namespace Demo; class LocalChild : Bridge { public void Start() { base.Run(); } }",
    });
    for (const [caller, target] of [
      ["InterfaceChild", null], ["ExternalChild", null], ["CycleChild", "Parent"], ["LocalChild", "Bridge"],
    ] as const) {
      const result = await cg.getNeighbors({ nodeId: `method:${caller}.cs#Start`, direction: "outgoing", relationFilter: ["calls"] });
      expect(result.payload).toEqual({ hops: target ? [
        expect.objectContaining({ to: `method:${target}.cs#Run`, provenance: "AMBIGUOUS" }),
      ] : [] });
    }
  });

  it("does not confirm a hidden method or resolve a return type in the caller's namespace", async () => {
    const cg = await graph({
      "Ancestor.cs": "namespace Library; class Ancestor { protected void Run() {} protected void Build(int x) {} }",
      "Parent.cs": `namespace Library;
class Parent : Ancestor {
  protected new System.Action Run = null;
  protected void Build<T>(T value) where T : struct {}
  protected Service Make() => null;
}`,
      "LibraryService.cs": "namespace Library; class Service { public void Send() {} }",
      "DemoService.cs": "namespace Demo; class Service { public void Send() {} }",
      "Child.cs": `namespace Demo;
class Child : global::Library.Parent {
  public void Start() {
    base.Run();
    base.Build(1);
    var result = base.Make();
    result.Send();
  }
}`,
    });
    const result = await cg.getNeighbors({ nodeId: "method:Child.cs#Start", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in result.payload)) throw new Error("missing hops");
    expect(result.payload.hops.filter(hop => hop.provenance === "EXTRACTED")).toEqual([
      expect.objectContaining({ to: "method:Parent.cs#Make" }),
      expect.objectContaining({ to: "method:LibraryService.cs#Send" }),
    ]);
    expect(result.payload.hops.some(hop => hop.to === "method:Ancestor.cs#Run")).toBe(false);
  });
  it("does not confuse qualified property chains with static types and respects foreach/out binders", async () => {
    const cg = await graph({
      "Service.cs": "namespace Demo; public class Service { public void Send() {} }",
      "Other.cs": "namespace Demo; public class Other { public void Send() {} }",
      "Holder.cs": "namespace Demo; public class Holder { public Other Service; }",
      "Handler.cs": `namespace Demo;
public class Handler {
  private Service service;
  private Holder Demo;
  public void Run() {
    Demo.Service.Send();
    foreach (Other service in others) { service.Send(); }
    service.Send();
  }
  public void Out() { TryGet(out var service); service.Send(); }
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    const confirmed = calls.payload.hops.filter(h => h.provenance === "EXTRACTED");
    expect(confirmed).toEqual([
      expect.objectContaining({ to: "method:Other.cs#Send", evidence: { file: "Handler.cs", line: 7 } }),
      expect.objectContaining({ to: "method:Service.cs#Send", evidence: { file: "Handler.cs", line: 8 } }),
    ]);
    const out = await cg.getNeighbors({ nodeId: "method:Handler.cs#Out", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in out.payload)) throw new Error("missing hops");
    expect(out.payload.hops.every(h => h.provenance === "AMBIGUOUS")).toBe(true);
  });
  it("does not assign a following class body to a bodyless positional record", async () => {
    const cg = await graph({
      "Types.cs": "namespace Demo; public record Order(int Id); public class Service { public override string ToString() { return null; } }",
      "Handler.cs": "namespace Demo; public class Handler { public void Run(Service service, Order order) { service.ToString(); order.ToString(); } }",
    });
    const service = await cg.getNeighbors({ nodeId: "class:Types.cs#Service", direction: "outgoing", relationFilter: ["method"] });
    expect(service.payload).toEqual({ hops: [expect.objectContaining({ to: "method:Types.cs#ToString" })] });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    expect(calls.payload.hops.filter(h => h.provenance === "EXTRACTED")).toHaveLength(1);
  });

  it("does not confirm a collapsed caller ID or a local function shadowing a member", async () => {
    const cg = await graph({
      "Service.cs": "namespace Demo; public class Service { public void Send() {} }",
      "Callers.cs": "namespace Demo; public class A { public void Run(Service service) { service.Send(); } } public class B { public void Run(Service service) { service.Send(); } }",
      "Handler.cs": "namespace Demo; public class Handler { public void Run() { void M() {} M(); this.M(); } private void M() {} }",
    });
    const collision = await cg.getNeighbors({ nodeId: "method:Callers.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in collision.payload)) throw new Error("missing hops");
    expect(collision.payload.hops.length).toBeGreaterThan(0);
    expect(collision.payload.hops.every(h => h.provenance === "AMBIGUOUS")).toBe(true);
    const local = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in local.payload)) throw new Error("missing hops");
    expect(local.payload.hops.filter(h => h.to === "method:Handler.cs#M" && h.provenance === "EXTRACTED")).toHaveLength(1);
  });
  it("never reinterprets the end of an unsupported receiver chain as a local call", async () => {
    const cg = await graph({
      "Other.cs": "namespace Demo; public class Other { public void M() {} }",
      "Handler.cs": `namespace Demo;
public class Handler {
  public void Run(dynamic factory) {
    factory.Get().M();
    new Other().M();
    factory?.Get()?.M();
  }
  private void M() {}
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    expect(calls.payload.hops.some(h => h.to === "method:Handler.cs#M" && h.provenance === "EXTRACTED")).toBe(false);
    expect(calls.payload.hops).toContainEqual(expect.objectContaining({
      to: "method:Other.cs#M", provenance: "EXTRACTED", evidence: { file: "Handler.cs", line: 5 } }));
  });
  it("resolves calls made directly on an explicitly created object as a typed receiver", async () => {
    const cg = await graph({
      "Mapper.cs": "namespace Demo; public class Mapper { public int Mapear(int x) { return x; } public Info P { get; set; } }",
      "Info.cs": "namespace Demo; public class Info { public void M() {} }",
      "Box.cs": "namespace Demo; public class Box<T> { public void Open() {} }",
      "Lib.cs": "namespace Lib; public class Mapper { public int Mapear(int x) { return x; } }",
      "MapperTests.cs": `namespace Demo;
public class MapperTests {
  [Fact]
  public void DeveMapear() {
    new Mapper().Mapear(1);
    new Mapper { }.Mapear(2);
    (new Mapper()).Mapear(3);
    new Box<int>().Open();
    new Mapper(
    ).Mapear(4);
    Mapper implicitType = new();
    new Externo().Mapear(5);
    new Mapper().P.M();
    Wrap(new Mapper()).Mapear(6);
  }
  private void Mapear(int x) {}
  private Externo Wrap(Mapper m) => null;
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:MapperTests.cs#DeveMapear", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    expect(calls.payload.hops.filter(h => h.to === "method:Mapper.cs#Mapear")).toEqual([5, 6, 7, 10].map(line =>
      expect.objectContaining({ provenance: "EXTRACTED", evidence: { file: "MapperTests.cs", line } })));
    expect(calls.payload.hops).toContainEqual(expect.objectContaining({
      to: "method:Box.cs#Open", provenance: "EXTRACTED", evidence: { file: "MapperTests.cs", line: 8 } }));
    // Externo is not local: no edge to the local homonym; chains beyond the first member stay unsupported.
    expect(calls.payload.hops.some(h => h.to === "method:MapperTests.cs#Mapear")).toBe(false);
    expect(calls.payload.hops.some(h => h.to === "method:Lib.cs#Mapear")).toBe(false);
    expect(calls.payload.hops.some(h => h.to === "method:Info.cs#M")).toBe(false);
    expect(calls.payload.hops.filter(h => h.evidence?.line === 14).map(h => h.to)).toEqual(["method:MapperTests.cs#Wrap"]);
    const path = await cg.shortestPath("method:MapperTests.cs#DeveMapear", "method:Mapper.cs#Mapear");
    expect(path.payload).toEqual({ hops: [expect.objectContaining({ kind: "calls", provenance: "EXTRACTED" })] });
  });
  it("marks unresolved receivers and lossy overload IDs ambiguous and namespace imports inferred", async () => {
    const cg = await graph({
      "A.cs": "namespace Models; public class A { public void Send() {} }",
      "B.cs": "namespace Models; public class B { public void Send() {} }",
      "Overloads.cs": "namespace Demo; public class Overloads { public void M() {} public void M(int x) {} }",
      "Handler.cs": `namespace Demo;
using Models;
public class Handler {
  public void Run(dynamic unknown, Overloads overloads) {
    unknown.Send();
    overloads.M();
  }
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    expect(calls.payload.hops).toHaveLength(3);
    expect(calls.payload.hops).toEqual(expect.arrayContaining([
      expect.objectContaining({ to: "method:A.cs#Send", provenance: "AMBIGUOUS" }),
      expect.objectContaining({ to: "method:B.cs#Send", provenance: "AMBIGUOUS" }),
      expect.objectContaining({ to: "method:Overloads.cs#M", provenance: "AMBIGUOUS" }),
    ]));
    const imports = await cg.getNeighbors({ nodeId: "file:Handler.cs#Handler.cs", direction: "outgoing", relationFilter: ["imports"] });
    if (!("hops" in imports.payload)) throw new Error("missing hops");
    expect(imports.payload.hops).toHaveLength(3);
    expect(imports.payload.hops.every(h => h.provenance === "INFERRED")).toBe(true);
  });

  it("does not leak inner-block variables or lambda parameters into a different receiver type", async () => {
    const cg = await graph({
      "A.cs": "namespace Demo; public class A { public void Send() {} }",
      "B.cs": "namespace Demo; public class B { public void Send() {} }",
      "Handler.cs": `namespace Demo;
public class Handler {
  private A result;
  public void Run() {
    { var result = new B(); result.Send(); }
    result.Send();
    Action<B> send = (B result) => result.Send();
    result.Send();
  }
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    const confirmed = calls.payload.hops.filter(h => h.provenance === "EXTRACTED");
    expect(confirmed).toEqual([
      expect.objectContaining({ to: "method:B.cs#Send", evidence: { file: "Handler.cs", line: 5 } }),
      expect.objectContaining({ to: "method:A.cs#Send", evidence: { file: "Handler.cs", line: 6 } }),
      expect.objectContaining({ to: "method:B.cs#Send", evidence: { file: "Handler.cs", line: 7 } }),
      expect.objectContaining({ to: "method:A.cs#Send", evidence: { file: "Handler.cs", line: 8 } }),
    ]);
  });
  it("keeps bare/this calls local and attributes lambda, delegate and local-function bodies to their container", async () => {
    const cg = await graph({
      "Service.cs": "namespace Demo; public class Service { public void Send() {} }",
      "Other.cs": "namespace Demo; public class Other { public void M() {} }",
      "Handler.cs": `namespace Demo;
public class Handler {
  private readonly Service service;
  public async Task Run(Func<int, Task> enviarLoja) {
    M();
    this.M();
    await Parallel.ForEachAsync(items, async (item, ct) => {
      await enviarLoja(item);
      service.Send();
    });
    void Local() { service.Send(); }
    Local();
  }
  private void M() { service.Send(); }
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    expect(calls.payload.hops.filter(h => h.to === "method:Handler.cs#M")).toEqual([
      expect.objectContaining({ provenance: "EXTRACTED", evidence: { file: "Handler.cs", line: 5 } }),
      expect.objectContaining({ provenance: "EXTRACTED", evidence: { file: "Handler.cs", line: 6 } }),
    ]);
    expect(calls.payload.hops.filter(h => h.to === "method:Service.cs#Send").map(h => h.evidence?.line)).toEqual([9, 11]);
    expect(calls.payload.hops.some(h => h.to === "method:Other.cs#M")).toBe(false);
    for (const name of ["async", "enviarLoja", "Local"]) {
      expect((await cg.getNode(`method:Handler.cs#${name}`)).payload).toEqual({ error: "node_not_found" });
    }
    const path = await cg.shortestPath("method:Handler.cs#M", "method:Service.cs#Send");
    expect("hops" in path.payload && path.payload.hops.length).toBe(1);
  });
  it("resolves DI to its interface and awaited local return types without false callers", async () => {
    const cg = await graph({
      "IA.cs": "namespace Demo; public interface IA { Task<Result> ExecutarAsync(); }",
      "B.cs": "namespace Demo; public class B { public Task<Result> ExecutarAsync() { return null; } }",
      "Result.cs": "namespace Demo; public class Result { public string MensagemReporte() { return null; } }",
      "OtherResult.cs": "namespace Demo; public class OtherResult { public string MensagemReporte() { return null; } }",
      "Handler.cs": `namespace Demo;
public class Handler {
  public async Task Handle() {
    var service = provider.GetRequiredService<IA>();
    await service.ExecutarAsync();
    var resultado = await ExecutarAsync();
    resultado.MensagemReporte();
  }
  private Task<Result> ExecutarAsync() { return null; }
}`,
    });
    const calls = await cg.getNeighbors({ nodeId: "method:Handler.cs#Handle", direction: "outgoing", relationFilter: ["calls"] });
    expect(calls.payload).toEqual({ hops: expect.arrayContaining([
      expect.objectContaining({ to: "method:IA.cs#ExecutarAsync", provenance: "EXTRACTED", evidence: { file: "Handler.cs", line: 5 } }),
      expect.objectContaining({ to: "method:Handler.cs#ExecutarAsync", provenance: "EXTRACTED", evidence: { file: "Handler.cs", line: 6 } }),
      expect.objectContaining({ to: "method:Result.cs#MensagemReporte", provenance: "EXTRACTED", evidence: { file: "Handler.cs", line: 7 } }),
    ]) });
    if (!("hops" in calls.payload)) throw new Error("missing hops");
    expect(calls.payload.hops.some(h => h.to === "method:B.cs#ExecutarAsync")).toBe(false);
    expect(calls.payload.hops.some(h => h.to === "method:OtherResult.cs#MensagemReporte")).toBe(false);
    const path = await cg.shortestPath("method:Handler.cs#Handle", "method:Result.cs#MensagemReporte");
    expect("hops" in path.payload && path.payload.hops.length).toBe(1);
  });
});
