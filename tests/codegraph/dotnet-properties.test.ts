import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-properties");

const ENTITIES = `namespace Demo;
public class Address { public string City { get; set; } }
public class Customer {
  private string _nome;
  public int Id { get; set; }
  public string Nome { get { return _nome; } set { _nome = value; } }
  public string Codigo { get; init; }
  public Address Endereco { get; set; }
  public void Renomear(string nome) { Nome = nome; }
  public int Ler() { return this.Id; }
}
public class Vip : Customer {
  public int Bonus() { return Id + 1; }
}
public class Order { public Customer Cliente { get; set; } }
public class Medida { public int Length { get; set; } public string Nome { get; set; } }
`;

const SERVICE = `namespace Demo;
using System.Text;
public class Service {
  public void Processar(Customer customer, dynamic qualquer, StringBuilder sb) {
    customer.Nome = "x";
    var id = customer.Id;
    var city = new Order().Cliente.Endereco.City;
    var codigo = qualquer.Codigo;
    var len = sb.Length;
    var nada = customer.Inexistente;
    Order pedido = new Order();
    var rua = pedido.Cliente.Endereco.City;
    var dup = qualquer.Nome;
  }
}
`;

/** Outgoing `reads`/`writes` of a method as `kind to provenance line` strings, sorted. */
async function accesses(cg: CodeGraph, method: string): Promise<string[]> {
  const result = await cg.getNeighbors({ nodeId: method, direction: "outgoing", relationFilter: ["reads", "writes"] });
  if (!("hops" in result.payload)) throw new Error("missing hops");
  return result.payload.hops.map(hop => `${hop.kind} ${hop.to} ${hop.provenance} ${hop.evidence?.line}`).sort();
}

describe("C# property nodes and reads/writes via CodeGraph", () => {
  it("publishes auto, bodied and init properties as nodes contained by their class, with declaredType; fields stay out", async () => {
    const cg = await graph({ "Entities.cs": ENTITIES });
    for (const [name, type, line] of [["Id", "int", 5], ["Nome", "string", 6], ["Codigo", "string", 7], ["Endereco", "Address", 8]] as const) {
      const id = `property:Entities.cs#Customer.${name}`;
      const node = await cg.getNode(id);
      expect(node.payload).toEqual({ node: expect.objectContaining({
        kind: "property", name, declaredType: type, location: { file: "Entities.cs", line } }) });
      const parent = await cg.getNeighbors({ nodeId: id, direction: "incoming", relationFilter: ["contains"] });
      expect(parent.payload).toEqual({ hops: [expect.objectContaining({ from: "class:Entities.cs#Customer", provenance: "EXTRACTED" })] });
    }
    expect((await cg.getNode("property:Entities.cs#Customer._nome")).payload).toEqual({ error: "node_not_found" });
  });

  it("resolves this, implicit and inherited accesses to the declaring local property", async () => {
    const cg = await graph({ "Entities.cs": ENTITIES });
    expect(await accesses(cg, "method:Entities.cs#Renomear")).toEqual([
      "writes property:Entities.cs#Customer.Nome EXTRACTED 9"]);
    expect(await accesses(cg, "method:Entities.cs#Ler")).toEqual([
      "reads property:Entities.cs#Customer.Id EXTRACTED 10"]);
    expect(await accesses(cg, "method:Entities.cs#Bonus")).toEqual([
      "reads property:Entities.cs#Customer.Id EXTRACTED 13"]);
  });

  it("resolves typed receivers, creations and local chains; untyped is AMBIGUOUS; external types emit nothing and are counted", async () => {
    const cg = await graph({ "Entities.cs": ENTITIES, "Service.cs": SERVICE });
    expect(await accesses(cg, "method:Service.cs#Processar")).toEqual([
      "reads property:Entities.cs#Address.City EXTRACTED 12",
      "reads property:Entities.cs#Address.City EXTRACTED 7",
      "reads property:Entities.cs#Customer.Codigo AMBIGUOUS 8",
      "reads property:Entities.cs#Customer.Endereco EXTRACTED 12",
      "reads property:Entities.cs#Customer.Endereco EXTRACTED 7",
      "reads property:Entities.cs#Customer.Id EXTRACTED 6",
      "reads property:Entities.cs#Order.Cliente EXTRACTED 12",
      "reads property:Entities.cs#Order.Cliente EXTRACTED 7",
      "writes property:Entities.cs#Customer.Nome EXTRACTED 5",
    ]);
    expect((await cg.status()).quality?.unresolvedPropertyAccesses).toEqual({
      untypedReceiver: { count: 1, sampleIds: ["method:Service.cs#Processar"] },
      externalType: { count: 1, sampleIds: ["method:Service.cs#Processar"] },
      noLocalCandidate: { count: 1, sampleIds: ["method:Service.cs#Processar"] },
    });
  });
});

const SLICE3 = `namespace Demo;
public class Pagamento { public string Bin { get; set; } public int Total { get; set; } public string Obs { get; set; } }
public class Fluxo {
  public void Rodar(List<Pagamento> xs, dynamic ys, EntityTypeBuilder<Pagamento> builder) {
    var p = new Pagamento { Bin = "1", Total = 2 };
    p.Total += 3;
    p.Obs ??= "n";
    var bins = xs.Select(x => x.Bin);
    var outros = ys.Select(y => y.Obs);
    builder.Property(e => e.Total);
  }
}
`;

describe("C# initializers, compound assignment and lambdas via CodeGraph", () => {
  it("initializer members write, compound assignment reads and writes, lambdas inherit the element type of a typed local collection", async () => {
    const cg = await graph({ "Fluxo.cs": SLICE3 });
    expect(await accesses(cg, "method:Fluxo.cs#Rodar")).toEqual([
      "reads property:Fluxo.cs#Pagamento.Bin EXTRACTED 8",
      "reads property:Fluxo.cs#Pagamento.Obs AMBIGUOUS 9",
      "reads property:Fluxo.cs#Pagamento.Obs EXTRACTED 7",
      "reads property:Fluxo.cs#Pagamento.Total EXTRACTED 10",
      "reads property:Fluxo.cs#Pagamento.Total EXTRACTED 6",
      "writes property:Fluxo.cs#Pagamento.Bin EXTRACTED 5",
      "writes property:Fluxo.cs#Pagamento.Obs EXTRACTED 7",
      "writes property:Fluxo.cs#Pagamento.Total EXTRACTED 5",
      "writes property:Fluxo.cs#Pagamento.Total EXTRACTED 6",
    ]);
  });
});

const CASTS = `namespace Demo;
using External.Lib;
public enum Status { Aberto }
public class Pedido { public string Obs { get; set; } public int Total { get; set; } }
public class Outro { public string Obs { get; set; } }
public class Leitor {
  public Status Status { get; set; }
  public void Ler(object o, int codigo) {
    var a = ((Pedido)o).Obs;
    var b = (o as Pedido).Total;
    var y = (Pedido)o;
    var c = y.Obs;
    var d = ((ExtDto)o).Obs;
    var e = (o as ExtDto).Obs;
    var s = (Status)codigo;
  }
}
`;

describe("C# cast receivers via CodeGraph", () => {
  it("((T)x).P, (x as T).P and var y = (T)x take the cast type; external casts count externalType; (T)x is not a read of a homonym property", async () => {
    const cg = await graph({ "Casts.cs": CASTS });
    expect(await accesses(cg, "method:Casts.cs#Ler")).toEqual([
      "reads property:Casts.cs#Pedido.Obs EXTRACTED 12",
      "reads property:Casts.cs#Pedido.Obs EXTRACTED 9",
      "reads property:Casts.cs#Pedido.Total EXTRACTED 10",
    ]);
    expect((await cg.status()).quality?.unresolvedPropertyAccesses).toEqual({
      untypedReceiver: { count: 0, sampleIds: [] },
      externalType: { count: 2, sampleIds: ["method:Casts.cs#Ler"] },
      noLocalCandidate: { count: 0, sampleIds: [] },
    });
  });
});
