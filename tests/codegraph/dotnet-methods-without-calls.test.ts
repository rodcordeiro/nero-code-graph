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
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-without-calls-"));
  roots.push(root);
  for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
  const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store: new MemoryGraphStore() });
  await cg.rebuild({ repoKey: "dotnet-without-calls", rootLabel: "fixture" });
  return cg;
}

async function quality(files: Record<string, string>) {
  const q = (await (await graph(files)).status()).quality;
  if (!q) throw new Error("status without quality");
  return q;
}

const ids = (bucket: { sampleIds: string[] } | undefined) => [...(bucket?.sampleIds ?? [])].sort();

const fixture = {
  "Program.cs": `namespace App;
public static class Program {
  public static void Main(string[] args) { new Servico().Executar(); }
}`,
  "Servico.cs": `namespace App;
public class Servico {
  public void Executar() {}
  public void NaoUsado() {}
}`,
  "ServicoTests.cs": `namespace App.Tests;
using App;
using Xunit;
public class ServicoTests {
  [Fact]
  public void Executa() { new Servico().Executar(); }
}`,
  "Worker.cs": `namespace App;
using Microsoft.Extensions.Hosting;
public class Worker : BackgroundService {
  protected override Task ExecuteAsync(CancellationToken ct) => Task.CompletedTask;
}`,
  "IPorta.cs": "namespace App; public interface IPorta { void Enviar(); }",
  "Adaptador.cs": "namespace App; public class Adaptador : IPorta { public void Enviar() {} }",
  "IGateway.cs": "namespace App; public interface IGateway { void Publicar(); }",
  "Recurso.cs": `namespace App;
using System;
public class Recurso : IDisposable {
  public void Dispose() {}
}`,
};

describe("dotnet-ast methods without incoming calls/dispatches (spec 002, slice 9)", () => {
  it("classifies each uncalled method by reason, leaving only the really unused one unexplained", async () => {
    const q = await quality(fixture);
    const without = q.methodsWithoutCalls;

    expect(ids(without?.entrypoint)).toEqual([
      "method:Program.cs#Main",
      "method:ServicoTests.cs#Executa",
      "method:Worker.cs#ExecuteAsync",
    ]);
    expect(ids(without?.interfaceMemberWithoutCallers)).toEqual(["method:IGateway.cs#Publicar", "method:IPorta.cs#Enviar"]);
    expect(ids(without?.implementationWithoutInbound)).toEqual(["method:Recurso.cs#Dispose"]);
    expect(without?.unexplained).toEqual({ count: 1, sampleIds: ["method:Servico.cs#NaoUsado"] });
    expect(without?.entrypoint.count).toBe(3);
    expect(without?.interfaceMemberWithoutCallers.count).toBe(2);
    expect(without?.implementationWithoutInbound.count).toBe(1);
  });

  it("counts a local port with no implementation nor relation among interface methods without dispatches", async () => {
    const q = await quality(fixture);

    // IGateway has no implements/inherits edge: only the extractor knows it is an interface.
    expect(q.interfaceMethodsWithoutImplementation).toEqual({ count: 1, sampleIds: ["method:IGateway.cs#Publicar"] });
    expect(q.interfaceMethodsWithoutDispatches).toBe(1);
  });

  it("recognises test attribute variants and tells a local override from an external one", async () => {
    const without = (await quality({
      "Testes.cs": `namespace App.Tests;
public class Testes {
  [Theory]
  [InlineData(1)]
  public void ComDados(int x) {}
  [NUnit.Framework.TestCase(1), Category("x")]
  public void Caso(int x) {}
  [TestMethodAttribute]
  public void Metodo() {}
  [Obsolete]
  public void Antigo() {}
}`,
      "Base.cs": "namespace App; public abstract class Base { public abstract void Rodar(); }",
      "Derivada.cs": `namespace App;
public class Derivada : Base { public override void Rodar() {} public override string ToString() => ""; }`,
    })).methodsWithoutCalls;

    expect(ids(without?.entrypoint)).toEqual([
      "method:Derivada.cs#ToString",
      "method:Testes.cs#Caso",
      "method:Testes.cs#ComDados",
      "method:Testes.cs#Metodo",
    ]);
    expect(ids(without?.implementationWithoutInbound)).toEqual(["method:Derivada.cs#Rodar"]);
    // An abstract member nobody calls is not an interface member: it stays a dead-code candidate.
    expect(ids(without?.unexplained)).toEqual(["method:Base.cs#Rodar", "method:Testes.cs#Antigo"]);
  });
});
