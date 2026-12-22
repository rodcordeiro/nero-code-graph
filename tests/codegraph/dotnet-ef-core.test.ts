import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-ef-core");

const entities: Record<string, string> = {
  "Domain/Pedido.cs": `namespace App.Domain;
public class Pedido {
  public int Id { get; set; }
  public string Status { get; set; }
  public decimal Total { get; set; }
}`,
  "Domain/Cliente.cs": `namespace App.Domain;
public class Cliente {
  public int Id { get; set; }
  public string Nome { get; set; }
}`,
};

/** Node by id, or undefined when absent. */
async function node(cg: CodeGraph, id: string) {
  const res = await cg.getNode(id);
  return "node" in res.payload ? res.payload.node : undefined;
}

/** Outgoing `maps_to` hops of a node as `provenance target`, sorted. */
async function mapsTo(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const res = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: ["maps_to"] });
  if (!("hops" in res.payload)) throw new Error("missing hops");
  return res.payload.hops.map(hop => `${hop.provenance} ${hop.to}`).sort();
}

describe("dotnet-ast EF Core maps_to (spec 004, fatia 4)", () => {
  it("ToTable com owner em IEntityTypeConfiguration<T> mapeia a entidade para a tabela", async () => {
    const cg = await graph({ ...entities, "Data/PedidoMap.cs": `namespace App.Data;
using App.Domain;
using Microsoft.EntityFrameworkCore;
public class PedidoMap : IEntityTypeConfiguration<Pedido> {
  public void Configure(EntityTypeBuilder<Pedido> builder) {
    builder.ToTable("PEDIDO", "CASADINHA");
  }
}` });

    expect(await mapsTo(cg, "class:Domain/Pedido.cs#Pedido")).toEqual(["EXTRACTED table:PEDIDO"]);
    expect(await node(cg, "table:PEDIDO")).toMatchObject({ kind: "table", name: "PEDIDO", owner: "CASADINHA", boundaryName: "PEDIDO" });
  });

  it("HasColumnName literal e por constante mapeia propriedade → coluna; sem HasColumnName não inventa coluna", async () => {
    const cg = await graph({ ...entities, "Data/PedidoMap.cs": `namespace App.Data;
using App.Domain;
using Microsoft.EntityFrameworkCore;
public class PedidoMap : IEntityTypeConfiguration<Pedido> {
  private const string ColunaStatus = "STATUS_PEDIDO";
  public void Configure(EntityTypeBuilder<Pedido> builder) {
    builder.ToTable("PEDIDO");
    builder.Property(p => p.Id).HasColumnName("ID_PEDIDO").HasColumnType("NUMBER(10)").IsRequired();
    builder.Property(p => p.Status)
      .HasColumnName(ColunaStatus);
    builder.Property(p => p.Total).IsRequired();
  }
}` });

    expect(await mapsTo(cg, "property:Domain/Pedido.cs#Pedido.Id")).toEqual(["EXTRACTED column:PEDIDO.ID_PEDIDO"]);
    expect(await mapsTo(cg, "property:Domain/Pedido.cs#Pedido.Status")).toEqual(["EXTRACTED column:PEDIDO.STATUS_PEDIDO"]);
    expect(await mapsTo(cg, "property:Domain/Pedido.cs#Pedido.Total")).toEqual([]);
    expect(await node(cg, "column:PEDIDO.ID_PEDIDO")).toMatchObject({ kind: "column", name: "ID_PEDIDO", columnType: "NUMBER(10)" });
    expect(await node(cg, "column:PEDIDO.STATUS_PEDIDO")).not.toHaveProperty("columnType");
    expect(await node(cg, "column:PEDIDO.TOTAL")).toBeUndefined();
    expect(await node(cg, "table:PEDIDO")).not.toHaveProperty("owner");
    expect(await node(cg, "table:PEDIDO")).toMatchObject({ boundaryName: "PEDIDO" });
    const contains = await cg.getNeighbors({ nodeId: "table:PEDIDO", direction: "outgoing", relationFilter: ["contains"] });
    if (!("hops" in contains.payload)) throw new Error("missing hops");
    expect(contains.payload.hops.map(hop => `${hop.provenance} ${hop.to}`).sort())
      .toEqual(["EXTRACTED column:PEDIDO.ID_PEDIDO", "EXTRACTED column:PEDIDO.STATUS_PEDIDO"]);
  });

  it("base local que encapsula IEntityTypeConfiguration<T> resolve a entidade pelo argumento genérico", async () => {
    const cg = await graph({ ...entities, "Data/BaseMap.cs": `namespace App.Data;
using Microsoft.EntityFrameworkCore;
public abstract class BaseMap<TEntity> : IEntityTypeConfiguration<TEntity> where TEntity : class {
  public void Configure(EntityTypeBuilder<TEntity> builder) { Map(builder); }
  protected abstract void Map(EntityTypeBuilder<TEntity> builder);
}`, "Data/ClienteMap.cs": `namespace App.Data;
using App.Domain;
public class ClienteMap : BaseMap<Cliente> {
  protected override void Map(EntityTypeBuilder<Cliente> builder) {
    builder.ToTable(schema: "CASADINHA", name: "CLIENTE");
    builder.Property(c => c.Nome).HasColumnName("NM_CLIENTE");
  }
}` });

    expect(await mapsTo(cg, "class:Domain/Cliente.cs#Cliente")).toEqual(["EXTRACTED table:CLIENTE"]);
    expect(await mapsTo(cg, "property:Domain/Cliente.cs#Cliente.Nome")).toEqual(["EXTRACTED column:CLIENTE.NM_CLIENTE"]);
    expect(await node(cg, "table:CLIENTE")).toMatchObject({ owner: "CASADINHA" });
    expect(await mapsTo(cg, "class:Data/BaseMap.cs#BaseMap")).toEqual([]);
  });
  it("Dapper e EF na mesma tabela/coluna: um único contains tabela → coluna, EXTRACTED (o declarado substitui o inferido)", async () => {
    const cg = await graph({ ...entities, "Data/PedidoMap.cs": `namespace App.Data;
using App.Domain;
using Microsoft.EntityFrameworkCore;
public class PedidoMap : IEntityTypeConfiguration<Pedido> {
  public void Configure(EntityTypeBuilder<Pedido> b) {
    b.ToTable("PEDIDO");
    b.Property(p => p.Status).HasColumnName("STATUS");
  }
}`, "Data/PedidoRepo.cs": `namespace App.Data;
using Dapper;
public class PedidoRepo {
  private readonly IDbConnection _db;
  public void Listar() { _db.Query("SELECT p.STATUS FROM DONO.PEDIDO p"); }
}` });

    const contains = await cg.getNeighbors({ nodeId: "table:PEDIDO", direction: "outgoing", relationFilter: ["contains"] });
    if (!("hops" in contains.payload)) throw new Error("missing hops");
    expect(contains.payload.hops.map(hop => `${hop.provenance} ${hop.to}`)).toEqual(["EXTRACTED column:PEDIDO.STATUS"]);
    expect(await node(cg, "table:PEDIDO")).toMatchObject({ owner: "DONO", boundaryName: "PEDIDO" });
  });
});
