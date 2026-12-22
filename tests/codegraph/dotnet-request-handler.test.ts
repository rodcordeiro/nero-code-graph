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
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-request-handler-"));
  roots.push(root);
  for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
  const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store: new MemoryGraphStore() });
  await cg.rebuild({ repoKey: "dotnet-request-handler", rootLabel: "fixture" });
  return cg;
}

async function hops(cg: CodeGraph, query: Parameters<CodeGraph["getNeighbors"]>[0]): Promise<QueryHop[]> {
  const result = await cg.getNeighbors(query);
  if (!("hops" in result.payload)) throw new Error(JSON.stringify(result.payload));
  return result.payload.hops;
}

const fixture = {
  "CriarPedido.cs": "namespace Demo.App.Pedidos; public record CriarPedido(int Id) : IRequest<int> { }",
  "CancelarPedido.cs": "namespace Demo.App.Pedidos; public class CancelarPedido : IRequest { public int Id { get; set; } }",
  "AtualizarPedido.cs": "namespace Demo.App.Pedidos; public class AtualizarPedido : IRequest { }",
  "SemHandler.cs": "namespace Demo.App.Pedidos; public class SemHandler : IRequest { }",
  "CriarPedidoHandler.cs": `namespace Demo.App.Pedidos;
using MediatR;
public class CriarPedidoHandler : IRequestHandler<CriarPedido, int> {
  private readonly IPedidoRepository _repository;
  public async Task<int> Handle(CriarPedido request, CancellationToken ct) {
    _repository.Gravar(request.Id);
    Validar(request);
    return request.Id;
  }
}`,
  "CancelarPedidoHandler.cs": `namespace Demo.App.Pedidos;
public sealed class CancelarPedidoHandler(IPedidoRepository repository) : BaseHandler<CancelarPedido>, IDisposable {
  public Task Handle(CancelarPedido request, CancellationToken ct) => Task.CompletedTask;
  public void Dispose() {}
}`,
  "AtualizarPedidoHandler.cs": `namespace Demo.App.Pedidos;
public class AtualizarPedidoHandler : IRequestHandler<AtualizarPedido> {
  public Task Handle(AtualizarPedido request, CancellationToken ct) => Task.CompletedTask;
}`,
  "AtualizarPedidoAuditoria.cs": `namespace Demo.App.Pedidos;
public class AtualizarPedidoAuditoria : INotificationHandler<AtualizarPedido> {
  public Task Handle(AtualizarPedido request, CancellationToken ct) => Task.CompletedTask;
}`,
  "IPedidoRepository.cs": "namespace Demo.App.Pedidos; public interface IPedidoRepository { void Gravar(int id); }",
  "SqlPedidoRepository.cs": `namespace Demo.Data;
using Demo.App.Pedidos;
public class SqlPedidoRepository : IPedidoRepository {
  public void Gravar(int id) {}
}`,
  "PedidosController.cs": `namespace Demo.Api;
using Demo.App.Pedidos;
public class PedidosController : ApiControllerBase {
  [HttpPost]
  public async Task<IActionResult> Criar([FromBody] CriarPedido body) {
    return Ok(await SendAsync(body));
  }
  [HttpPut]
  public async Task<IActionResult> Atualizar() {
    return Ok(await SendAsync(new AtualizarPedido()));
  }
  [HttpGet]
  public async Task<IActionResult> Ignorado() {
    await SendAsync(new SemHandler());
    await SendAsync(new Externo.Comando());
    var desconhecido = Fabricar();
    return Ok(await SendAsync(desconhecido));
  }
}`,
  "ProcessarTask.cs": `namespace Demo.Worker;
using Demo.App.Pedidos;
public class ProcessarTask : BackgroundService {
  private readonly IServiceProvider _services;
  private readonly Registro _registro;
  protected override async Task ExecuteAsync(CancellationToken stoppingToken) {
    using var scope = _services.CreateScope();
    var mediator = scope.ServiceProvider.GetRequiredService<IMediator>();
    var comando = new CancelarPedido { Id = 1 };
    _registro.Anotar();
    await mediator.Send(comando, stoppingToken);
  }
}`,
  "Registro.cs": "namespace Demo.Worker; public class Registro { public void Anotar() {} }",
};

describe("C# request -> handler dispatch via CodeGraph", () => {
  it("links the controller method to the single local handler of the request it delivers", async () => {
    const cg = await graph(fixture);
    expect(await hops(cg, { nodeId: "method:PedidosController.cs#Criar", direction: "outgoing", relationFilter: ["dispatches"] }))
      .toEqual([expect.objectContaining({ to: "method:CriarPedidoHandler.cs#Handle", kind: "dispatches", provenance: "INFERRED",
        evidence: { file: "PedidosController.cs", line: 6 } })]);
  });

  it("links a background task delivering through a service-locator var to the handler under an external generic base", async () => {
    const cg = await graph(fixture);
    expect(await hops(cg, { nodeId: "method:ProcessarTask.cs#ExecuteAsync", direction: "outgoing", relationFilter: ["dispatches"] }))
      .toEqual([expect.objectContaining({ to: "method:CancelarPedidoHandler.cs#Handle", provenance: "INFERRED",
        evidence: { file: "ProcessarTask.cs", line: 11 } })]);
  });

  it("marks every handler AMBIGUOUS when two local handlers serve the same request", async () => {
    const cg = await graph(fixture);
    const atualizar = await hops(cg, { nodeId: "method:PedidosController.cs#Atualizar", direction: "outgoing", relationFilter: ["dispatches"] });
    expect(atualizar.map(h => [h.to, h.provenance, h.evidence.line]).sort()).toEqual([
      ["method:AtualizarPedidoAuditoria.cs#Handle", "AMBIGUOUS", 10],
      ["method:AtualizarPedidoHandler.cs#Handle", "AMBIGUOUS", 10],
    ]);
  });

  it("emits nothing for a request without local handler, an external request type or an unresolved argument", async () => {
    const cg = await graph(fixture);
    expect(await hops(cg, { nodeId: "method:PedidosController.cs#Ignorado", direction: "outgoing", relationFilter: ["dispatches"] })).toEqual([]);
    // A handler forwarding its own request does not dispatch to itself.
    expect(await hops(cg, { nodeId: "method:CriarPedidoHandler.cs#Handle", direction: "outgoing", relationFilter: ["dispatches"] })).toEqual([]);
  });

  it("lets shortestPath go from the controller and the task to the handler and on to the concrete repository", async () => {
    const cg = await graph(fixture);
    expect((await cg.shortestPath("method:PedidosController.cs#Criar", "method:SqlPedidoRepository.cs#Gravar")).payload).toEqual({ hops: [
      expect.objectContaining({ to: "method:CriarPedidoHandler.cs#Handle", kind: "dispatches", provenance: "INFERRED" }),
      expect.objectContaining({ to: "method:IPedidoRepository.cs#Gravar", kind: "calls", provenance: "EXTRACTED" }),
      expect.objectContaining({ to: "method:SqlPedidoRepository.cs#Gravar", kind: "dispatches", provenance: "INFERRED" }),
    ] });
    expect((await cg.shortestPath("method:ProcessarTask.cs#ExecuteAsync", "method:CancelarPedidoHandler.cs#Handle")).payload).toEqual({ hops: [
      expect.objectContaining({ to: "method:CancelarPedidoHandler.cs#Handle", kind: "dispatches", provenance: "INFERRED" }),
    ] });
  });

  it("keeps the delivery call itself under the current call rules", async () => {
    const cg = await graph(fixture);
    const calls = await hops(cg, { nodeId: "method:ProcessarTask.cs#ExecuteAsync", direction: "outgoing", relationFilter: ["calls"] });
    expect(calls).toEqual([expect.objectContaining({ to: "method:Registro.cs#Anotar", provenance: "EXTRACTED" })]);
    // EXTRACTED-only consumers never see the candidate link.
    expect(await hops(cg, { nodeId: "method:PedidosController.cs#Criar", direction: "outgoing", provenanceFilter: ["EXTRACTED"] })).toEqual([]);
  });
});

describe("C# request -> handler: one link per (caller, Handle) pair (ADR-0004)", () => {
  const requests = {
    "Criar.cs": "namespace Demo.App; public class Criar : IRequest { }",
    "CriarHandler.cs": `namespace Demo.App;
public class CriarHandler : IRequestHandler<Criar> {
  public Task Handle(Criar request, CancellationToken ct) => Task.CompletedTask;
}`,
  };

  it("emits a single dispatches with evidence on the call that takes the request first, not on the log", async () => {
    const cg = await graph({ ...requests,
      "CriarController.cs": `namespace Demo.App;
public class CriarController {
  private readonly ILogger _log;
  private readonly IMediator _m;
  public async Task Post(Criar cmd) {
    _log.LogInformation("recebido {Cmd}", cmd);
    await _m.SendAsync(cmd);
    await _m.SendAsync(cmd);
  }
}` });
    expect(await hops(cg, { nodeId: "method:CriarController.cs#Post", direction: "outgoing", relationFilter: ["dispatches"] }))
      .toEqual([expect.objectContaining({ to: "method:CriarHandler.cs#Handle", provenance: "INFERRED",
        evidence: { file: "CriarController.cs", line: 7 } })]);
    expect((await cg.status()).quality?.dispatchLinks).toBe(1);
  });

  it("falls back to the first occurrence when no call takes the request as its first argument", async () => {
    const cg = await graph({ ...requests,
      "CriarController.cs": `namespace Demo.App;
public class CriarController {
  private readonly ILogger _log;
  public void Post(Criar cmd) {
    _log.LogInformation("a {Cmd}", cmd);
    _log.LogWarning("b {Cmd}", cmd);
  }
}` });
    expect(await hops(cg, { nodeId: "method:CriarController.cs#Post", direction: "outgoing", relationFilter: ["dispatches"] }))
      .toEqual([expect.objectContaining({ to: "method:CriarHandler.cs#Handle", evidence: { file: "CriarController.cs", line: 5 } })]);
  });
});
