import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-messaging");
const graphWithWrapper = useDotnetGraph("dotnet-messaging-wrapper", {
  messagingMethods: [{ name: "Enfileirar", relation: "publishes", nameArgument: 0 }],
});

const fixture = {
  "Shared/CupomIntegracaoFilaConstants.cs": `namespace App.Shared;
public static class CupomIntegracaoFilaConstants {
  public const string QueueLegado = "cupom_legado_in";
  public const string VHost = "/Intranet";
}`,
  "Api/Produtor.cs": `namespace App.Api;
public class Produtor {
  private const string FilaLocal = "Pedidos.Criados";
  private readonly IMessagePublisher _publisher;
  private readonly IConfiguration _configuration;
  private readonly IModel _channel;
  public async Task Literal() {
    await _publisher.PublishAsync("notas.autorizar", body);
  }
  public async Task ConstanteLocal() {
    await _publisher.PublishAsync(FilaLocal, body);
  }
  public async Task OutraClasse() {
    var destino = RabbitMqTarget.ForVHost(CupomIntegracaoFilaConstants.VHost);
    await _publisher.PublishBatchAsync(CupomIntegracaoFilaConstants.QueueLegado, mensagens, destino);
  }
  public async Task Configuracao() {
    await _publisher.PublishAsync(_configuration["Filas:Saida"], body);
  }
  public async Task Parametro(string fila) {
    await _publisher.PublishAsync(fila, body);
  }
  public async Task Expressao(Pedido pedido) {
    await _publisher.PublishAsync(pedido.Prefixo + "_saida", body);
  }
  public void Rabbit() {
    _channel.BasicPublish("", "rabbit.direto", null, body);
  }
  public void ForaDaLista() {
    _publisher.Send("nao.e.fila");
  }
}`,
  "Worker/Consumidor.cs": `namespace App.Worker;
public class Consumidor {
  private readonly IMessageConsumer _consumer;
  public async Task Iniciar(CancellationToken ct) {
    await _consumer.ConsumeAsync(CupomIntegracaoFilaConstants.QueueLegado, ProcessarAsync,
      new MessageConsumerOptions { Target = RabbitMqTarget.ForVHost("intranet") }, ct);
  }
  private Task ProcessarAsync(ReceivedMessage m, CancellationToken ct) => Task.CompletedTask;
}`,
};

/** Outgoing messaging hops of a method as `kind provenance target line`, sorted. */
async function messaging(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const res = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: ["publishes", "consumes"] });
  if (!("hops" in res.payload)) throw new Error(JSON.stringify(res.payload));
  return res.payload.hops.map(hop => `${hop.kind} ${hop.provenance} ${hop.to} ${hop.evidence?.line}`).sort();
}

describe("dotnet-ast mensageria (spec 005, fatia 2)", () => {
  it("publicação com literal, constante local e constante de outra classe gera channel com boundaryName", async () => {
    const cg = await graph(fixture);

    expect(await messaging(cg, "method:Api/Produtor.cs#Literal")).toEqual(["publishes INFERRED channel:notas.autorizar 8"]);
    expect(await messaging(cg, "method:Api/Produtor.cs#ConstanteLocal")).toEqual(["publishes INFERRED channel:pedidos.criados 11"]);
    expect(await messaging(cg, "method:Api/Produtor.cs#OutraClasse")).toEqual(["publishes INFERRED channel:intranet/cupom_legado_in 15"]);
    const res = await cg.getNode("channel:intranet/cupom_legado_in");
    if (!("node" in res.payload)) throw new Error(JSON.stringify(res.payload));
    expect(res.payload.node).toMatchObject({ kind: "channel", boundaryName: "intranet/cupom_legado_in" });
  });

  it("consumo com destino na fábrica casa o mesmo channel do produtor e o method group liga ao callback", async () => {
    const cg = await graph(fixture);

    expect(await messaging(cg, "method:Worker/Consumidor.cs#Iniciar")).toEqual(["consumes INFERRED channel:intranet/cupom_legado_in 5"]);
    const res = await cg.getNeighbors({ nodeId: "method:Worker/Consumidor.cs#Iniciar", direction: "outgoing", relationFilter: ["dispatches"] });
    if (!("hops" in res.payload)) throw new Error(JSON.stringify(res.payload));
    expect(res.payload.hops.map(hop => hop.to)).toEqual(["method:Worker/Consumidor.cs#ProcessarAsync"]);
  });

  it("BasicPublish do RabbitMQ lê a routing key; método fora da lista não gera aresta", async () => {
    const cg = await graph(fixture);

    expect(await messaging(cg, "method:Api/Produtor.cs#Rabbit")).toEqual(["publishes INFERRED channel:rabbit.direto 27"]);
    expect(await messaging(cg, "method:Api/Produtor.cs#ForaDaLista")).toEqual([]);
  });

  it("nome de configuração, parâmetro ou expressão não gera nó e conta em unresolvedChannels", async () => {
    const cg = await graph(fixture);

    for (const method of ["Configuracao", "Parametro", "Expressao"]) {
      expect(await messaging(cg, `method:Api/Produtor.cs#${method}`)).toEqual([]);
    }
    expect((await cg.status()).quality?.unresolvedChannels).toEqual({
      configuration: { count: 1, sampleIds: ["method:Api/Produtor.cs#Configuracao"] },
      parameter: { count: 1, sampleIds: ["method:Api/Produtor.cs#Parametro"] },
      expression: { count: 1, sampleIds: ["method:Api/Produtor.cs#Expressao"] },
    });
  });

  it("constante qualificada pelo namespace resolve como a qualificada só pela classe", async () => {
    const cg = await graph({
      "Shared/Filas.cs": `namespace App.Shared;
public static class Filas {
  public const string Q2 = "q_ns";
}`,
      "Api/P.cs": `namespace App.Api;
public class P {
  private readonly IMessagePublisher _p;
  public async Task Ns() {
    await _p.PublishAsync(App.Shared.Filas.Q2, body);
  }
}`,
    });

    expect(await messaging(cg, "method:Api/P.cs#Ns")).toEqual(["publishes INFERRED channel:q_ns 5"]);
    expect((await cg.status()).quality?.unresolvedChannels?.expression.count).toBe(0);
  });

  it("motivo de unresolvedChannels vem do tipo/atribuição do campo: IOptions<T>.Value → configuration, parâmetro do construtor → parameter", async () => {
    const cg = await graph({
      "Api/P.cs": `namespace App.Api;
public class P {
  private readonly IMessagePublisher _p;
  private readonly string _fila;
  private readonly MyOptions _opts;
  private readonly Pedido _optionsPedido;
  public P(string fila, IOptions<MyOptions> o, Pedido pedido) {
    _fila = fila;
    _opts = o.Value;
    _optionsPedido = pedido;
  }
  public async Task CtorParam() {
    await _p.PublishAsync(_fila, body);
  }
  public async Task Opt() {
    await _p.PublishAsync(_opts.Fila, body);
  }
  public async Task NomeEnganoso() {
    await _p.PublishAsync(_optionsPedido.Fila, body);
  }
}`,
    });

    expect((await cg.status()).quality?.unresolvedChannels).toEqual({
      configuration: { count: 1, sampleIds: ["method:Api/P.cs#Opt"] },
      parameter: { count: 1, sampleIds: ["method:Api/P.cs#CtorParam"] },
      expression: { count: 1, sampleIds: ["method:Api/P.cs#NomeEnganoso"] },
    });
  });

  it("método configurado na opção do extrator também publica", async () => {
    const cg = await graphWithWrapper({
      "Fila.cs": `namespace App;
public class Fila {
  public void Enviar(IFilaInterna fila) {
    fila.Enfileirar("interna.pedidos", 1);
  }
}`,
    });

    expect(await messaging(cg, "method:Fila.cs#Enviar")).toEqual(["publishes INFERRED channel:interna.pedidos 4"]);
  });
});
