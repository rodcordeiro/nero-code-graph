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
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-method-group-"));
  roots.push(root);
  for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
  const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store: new MemoryGraphStore() });
  await cg.rebuild({ repoKey: "dotnet-method-group", rootLabel: "fixture" });
  return cg;
}

async function dispatches(cg: CodeGraph, nodeId: string): Promise<QueryHop[]> {
  const result = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: ["dispatches"] });
  if (!("hops" in result.payload)) throw new Error(JSON.stringify(result.payload));
  return result.payload.hops;
}

const fixture = {
  "Consumidor.cs": `namespace Demo.Worker;
public class Consumidor {
  private readonly IConsumer _consumer;
  private readonly Notificador _notificador;
  private int Contador;
  public string Rotulo { get; set; }
  public event EventHandler Alterado;
  public void Iniciar(string fila) {
    _consumer.ConsumeAsync(fila,
      ProcessarMensagemAsync, CancellationToken.None);
  }
  public void Registrar() {
    Agendar(this.Tratar);
    Agendar(_notificador.Avisar);
    Agendar(Utilitarios.Limpar);
    Alterado += AoAlterar;
  }
  public void Homonimos(int Processo) {
    var Calcular = 1;
    Agendar(Calcular);
    Agendar(Processo);
    Agendar(Contador);
    Agendar(Rotulo);
    Agendar(Inexistente);
    Agendar(nameof(Tratar));
    Agendar(_desconhecido.Avisar);
  }
  public void ComLambda() {
    Agendar(() => Tratar());
  }
  public void Sobrecarregado() {
    Agendar(Formatar);
  }
  private Task ProcessarMensagemAsync(Mensagem m, CancellationToken ct) => Task.CompletedTask;
  private void Tratar() {}
  private void AoAlterar(object s, EventArgs e) {}
  private void Agendar(Action a) {}
  private void Calcular() {}
  private void Processo() {}
  private void Contador() {}
  private void Rotulo() {}
  private string Formatar(int x) => "";
  private string Formatar(string x) => x;
}`,
  "Notificador.cs": "namespace Demo.Worker; public class Notificador { public void Avisar() {} }",
  "Utilitarios.cs": "namespace Demo.Worker; public static class Utilitarios { public static void Limpar() {} }",
};

describe("C# method group as callback via CodeGraph", () => {
  it("links the method passing a method group to an external API to the referenced method", async () => {
    const cg = await graph(fixture);
    expect(await dispatches(cg, "method:Consumidor.cs#Iniciar")).toEqual([expect.objectContaining({
      to: "method:Consumidor.cs#ProcessarMensagemAsync", kind: "dispatches", provenance: "INFERRED",
      evidence: { file: "Consumidor.cs", line: 10 } })]);
  });

  it("links this.M, a typed obj.M, a static Type.M and an event subscription on the expression line", async () => {
    const cg = await graph(fixture);
    const hops = await dispatches(cg, "method:Consumidor.cs#Registrar");
    expect(hops.map(h => [h.to, h.provenance, h.evidence.line]).sort()).toEqual([
      ["method:Consumidor.cs#AoAlterar", "INFERRED", 16],
      ["method:Consumidor.cs#Tratar", "INFERRED", 13],
      ["method:Notificador.cs#Avisar", "INFERRED", 14],
      ["method:Utilitarios.cs#Limpar", "INFERRED", 15],
    ]);
  });

  it("ignores homonymous locals, parameters, fields and properties, unresolved names, nameof and untyped receivers", async () => {
    const cg = await graph(fixture);
    expect(await dispatches(cg, "method:Consumidor.cs#Homonimos")).toEqual([]);
  });

  it("keeps lambda calls on the containing method without an extra link", async () => {
    const cg = await graph(fixture);
    expect(await dispatches(cg, "method:Consumidor.cs#ComLambda")).toEqual([]);
    const result = await cg.getNeighbors({ nodeId: "method:Consumidor.cs#ComLambda", direction: "outgoing", relationFilter: ["calls"] });
    expect("hops" in result.payload && result.payload.hops.map(h => h.to).sort())
      .toEqual(["method:Consumidor.cs#Agendar", "method:Consumidor.cs#Tratar"]);
  });

  it("marks a method group over an overload (collapsed id) AMBIGUOUS, never EXTRACTED", async () => {
    const cg = await graph(fixture);
    expect(await dispatches(cg, "method:Consumidor.cs#Sobrecarregado")).toEqual([expect.objectContaining({
      to: "method:Consumidor.cs#Formatar", provenance: "AMBIGUOUS", evidence: { file: "Consumidor.cs", line: 32 } })]);
    const extracted = await cg.getNeighbors({ nodeId: "method:Consumidor.cs#Iniciar", direction: "outgoing", provenanceFilter: ["EXTRACTED"] });
    expect(extracted.payload).toEqual({ hops: [] });
  });

  it("lets shortestPath go from the registering method to the callback through an INFERRED dispatches", async () => {
    const cg = await graph(fixture);
    expect((await cg.shortestPath("method:Consumidor.cs#Iniciar", "method:Consumidor.cs#ProcessarMensagemAsync")).payload).toEqual({ hops: [
      expect.objectContaining({ to: "method:Consumidor.cs#ProcessarMensagemAsync", kind: "dispatches", provenance: "INFERRED" }),
    ] });
  });

  it("counts interface -> implementation, request -> handler and method group links in quality.dispatchLinks", async () => {
    const cg = await graph({
      ...fixture,
      "IPorta.cs": "namespace Demo.Worker; public interface IPorta { void Abrir(); }",
      "Porta.cs": "namespace Demo.Worker; public class Porta : IPorta { public void Abrir() {} }",
      "Pedido.cs": "namespace Demo.Worker; public class Pedido : IRequest { }",
      "PedidoHandler.cs": "namespace Demo.Worker; public class PedidoHandler : IRequestHandler<Pedido> { public Task Handle(Pedido p, CancellationToken ct) => Task.CompletedTask; }",
      "Envio.cs": "namespace Demo.Worker; public class Envio { public void Enviar() { Send(new Pedido()); } }",
    });
    // 1 interface -> implementation + 1 request -> handler + 6 method groups (Iniciar 1, Registrar 4, Sobrecarregado 1).
    expect((await cg.status()).quality?.dispatchLinks).toBe(8);
  });
});
