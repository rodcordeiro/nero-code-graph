import { describe, expect, it } from "vitest";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-without-calls");
const graphWithCustomEntrypoints = useDotnetGraph("dotnet-without-calls-custom", {
  entrypointAttributes: ["Empresa.Jobs.AgendadoAttribute"],
});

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

  it("counts a local port with no implementation nor relation among interface methods without implementation", async () => {
    const q = await quality(fixture);

    // IGateway has no implements/inherits edge: only the extractor knows it is an interface.
    expect(q.interfaceMethodsWithoutImplementation).toEqual({ count: 1, sampleIds: ["method:IGateway.cs#Publicar"] });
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

  it("treats HTTP actions and tasks as entry points by default (spec 003, story 17)", async () => {
    const without = (await quality({
      "PedidosController.cs": `namespace App;
using Microsoft.AspNetCore.Mvc;
public class PedidosController {
  [HttpGet("{id}")]
  public string Obter(int id) => "";
  [Route("x"), HttpPost]
  public void Criar() {}
  [Microsoft.AspNetCore.Mvc.HttpDeleteAttribute]
  public void Remover() {}
  [Task("Sincronizar")]
  public void Sincronizar() {}
  [Agendado]
  public void Agendada() {}
}`,
    })).methodsWithoutCalls;

    expect(ids(without?.entrypoint)).toEqual([
      "method:PedidosController.cs#Criar",
      "method:PedidosController.cs#Obter",
      "method:PedidosController.cs#Remover",
      "method:PedidosController.cs#Sincronizar",
    ]);
    expect(ids(without?.unexplained)).toEqual(["method:PedidosController.cs#Agendada"]);
  });

  it("extends the default entry-point attributes with the extractor option", async () => {
    const files = {
      "Jobs.cs": `namespace App;
public class Jobs {
  [Agendado("0 * * * *")]
  public void Rodar() {}
  [HttpGet]
  public void Listar() {}
}`,
    };
    const without = (await (await graphWithCustomEntrypoints(files)).status()).quality?.methodsWithoutCalls;

    expect(ids(without?.entrypoint)).toEqual(["method:Jobs.cs#Listar", "method:Jobs.cs#Rodar"]);
    expect(without?.unexplained.count).toBe(0);
  });
});
