import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import type { QueryHop } from "../../src/contracts/types.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Exercise the real extractor through the public CodeGraph seam. */
async function graph(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-abstractions-"));
  roots.push(root);
  for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
  const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store: new MemoryGraphStore() });
  await cg.rebuild({ repoKey: "dotnet-abstractions", rootLabel: "fixture" });
  return cg;
}

async function hops(cg: CodeGraph, query: Parameters<CodeGraph["getNeighbors"]>[0]): Promise<QueryHop[]> {
  const result = await cg.getNeighbors(query);
  if (!("hops" in result.payload)) throw new Error(JSON.stringify(result.payload));
  return result.payload.hops;
}

const fixture = {
  "IRepository.cs": "namespace Demo.Ports; public interface IRepository { void Salvar(int x); void Remover(); }",
  "IReadRepository.cs": "namespace Demo.Ports; public interface IReadRepository<T> { T Obter(int id); }",
  "IAuditRepository.cs": "namespace Demo.Ports; public interface IAuditRepository : IRepository { }",
  "RepositoryBase.cs": `namespace Demo.Data;
public abstract class RepositoryBase<T> where T : class {
  public void Remover() {}
}`,
  "SqlRepository.cs": `namespace Demo.Data;
using Demo.Ports;
public class SqlRepository : RepositoryBase<Pedido>, IRepository, IReadRepository<Pedido> {
  public void Salvar(int x) {}
  public void Salvar(int x, int y) {}
  public Pedido Obter(int id) => null;
}`,
  "AuditRepository.cs": `namespace Demo.Data;
using Demo.Ports;
public sealed class AuditRepository(string conn) : IAuditRepository {
  void IRepository.Salvar(int x) {}
  public void Remover() {}
}`,
  "Pedido.cs": "namespace Demo.Data; public record Pedido(int Id) : Entity { }",
  "Entity.cs": "namespace Demo.Data; public abstract record Entity { }",
  "Unrelated.cs": "namespace Demo.Data; public class Unrelated : External.Base { public void Salvar(int x) {} }",
  "Handler.cs": `namespace Demo.App;
using Demo.Ports;
public class Handler {
  private readonly IRepository _repository;
  public void Handle() {
    _repository.Salvar(1);
  }
}`,
};

describe("C# type hierarchy and interface dispatch via CodeGraph", () => {
  it("publishes inherits/implements for every resolvable base, generics and primary constructors included", async () => {
    const cg = await graph(fixture);
    const sql = await hops(cg, { nodeId: "class:SqlRepository.cs#SqlRepository", direction: "outgoing" });
    expect(sql.filter(h => h.kind !== "method")).toEqual(expect.arrayContaining([
      expect.objectContaining({ to: "class:RepositoryBase.cs#RepositoryBase", kind: "inherits", provenance: "EXTRACTED", evidence: { file: "SqlRepository.cs", line: 3 } }),
      expect.objectContaining({ to: "class:IRepository.cs#IRepository", kind: "implements", provenance: "EXTRACTED" }),
      expect.objectContaining({ to: "class:IReadRepository.cs#IReadRepository", kind: "implements", provenance: "EXTRACTED" }),
    ]));
    expect(await hops(cg, { nodeId: "class:AuditRepository.cs#AuditRepository", direction: "outgoing", relationFilter: ["implements"] }))
      .toEqual([expect.objectContaining({ to: "class:IAuditRepository.cs#IAuditRepository", provenance: "EXTRACTED" })]);
    expect(await hops(cg, { nodeId: "class:IAuditRepository.cs#IAuditRepository", direction: "outgoing", relationFilter: ["inherits"] }))
      .toEqual([expect.objectContaining({ to: "class:IRepository.cs#IRepository", provenance: "EXTRACTED" })]);
    expect(await hops(cg, { nodeId: "class:Pedido.cs#Pedido", direction: "outgoing", relationFilter: ["inherits"] }))
      .toEqual([expect.objectContaining({ to: "class:Entity.cs#Entity" })]);
    // External base: no relation, no local homonym.
    expect(await hops(cg, { nodeId: "class:Unrelated.cs#Unrelated", direction: "outgoing", relationFilter: ["inherits", "implements"] })).toEqual([]);
  });

  it("links each interface method to its local implementations as INFERRED dispatches", async () => {
    const cg = await graph(fixture);
    const salvar = await hops(cg, { nodeId: "method:IRepository.cs#Salvar", direction: "outgoing", relationFilter: ["dispatches"] });
    expect(salvar.map(h => [h.to, h.provenance]).sort()).toEqual([
      ["method:AuditRepository.cs#Salvar", "INFERRED"],
      ["method:SqlRepository.cs#Salvar", "INFERRED"],
    ]);
    const remover = await hops(cg, { nodeId: "method:IRepository.cs#Remover", direction: "outgoing", relationFilter: ["dispatches"] });
    expect(remover.map(h => h.to).sort()).toEqual(["method:AuditRepository.cs#Remover", "method:RepositoryBase.cs#Remover"]);
    expect(await hops(cg, { nodeId: "method:IReadRepository.cs#Obter", direction: "outgoing", relationFilter: ["dispatches"] }))
      .toEqual([expect.objectContaining({ to: "method:SqlRepository.cs#Obter" })]);
    // A homonym of a class that does not implement the interface gets nothing.
    expect(await hops(cg, { nodeId: "method:Unrelated.cs#Salvar", direction: "incoming", relationFilter: ["dispatches"] })).toEqual([]);
    // EXTRACTED-only consumers never see candidate links.
    expect(await hops(cg, { nodeId: "method:IRepository.cs#Salvar", direction: "outgoing", provenanceFilter: ["EXTRACTED"] })).toEqual([]);
  });

  it("lets shortestPath go from the port caller to the concrete adapter through dispatches", async () => {
    const cg = await graph(fixture);
    const path = await cg.shortestPath("method:Handler.cs#Handle", "method:SqlRepository.cs#Salvar");
    expect(path.payload).toEqual({ hops: [
      expect.objectContaining({ to: "method:IRepository.cs#Salvar", kind: "calls", provenance: "EXTRACTED" }),
      expect.objectContaining({ to: "method:SqlRepository.cs#Salvar", kind: "dispatches", provenance: "INFERRED" }),
    ] });
  });
  it("counts base references that do not resolve to a local type in unresolvedBases, visible in status", async () => {
    const cg = await graph({
      "IPort.cs": "namespace Demo; public interface IPort { void Run(); }",
      "Local.cs": "namespace Demo; public class Local { }",
      "Adapter.cs": `namespace Demo;
using System;
public class Adapter : Local, IPort, IDisposable, External.Base<int> where T : IComparable {
  public void Run() {}
}`,
    });
    // IDisposable and External.Base<int> are outside the checkout; the where clause is not a base.
    expect((await cg.status()).quality?.unresolvedBases).toBe(2);
  });

  it("reports zero unresolvedBases when every base resolves locally", async () => {
    const cg = await graph({
      "IPort.cs": "namespace Demo; public interface IPort { void Run(); }",
      "Adapter.cs": "namespace Demo; public class Adapter : IPort { public void Run() {} }",
    });
    expect((await cg.status()).quality?.unresolvedBases).toBe(0);
  });
});
