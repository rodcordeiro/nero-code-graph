import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-dapper-sql");
const graphWithWrapper = useDotnetGraph("dotnet-dapper-sql-wrapper", { dapperCommandMethods: ["Consultar"] });

/** Wrap repository members in a class with an `IDbConnection` field (members start at line 6). */
function repository(members: string): Record<string, string> {
  return {
    "PedidoRepository.cs": `namespace App.Data;
using Dapper;
using System.Text;
public class PedidoRepository {
  private readonly IDbConnection _db;
${members}
}`,
  };
}

/** Node by id, or undefined when absent. */
async function node(cg: CodeGraph, id: string) {
  const res = await cg.getNode(id);
  return "node" in res.payload ? res.payload.node : undefined;
}

const constants = repository(`  private const string SqlInserirItem = @"
    INSERT INTO CASADINHA.ITEM_PEDIDO (ID_PEDIDO, COD_PRODUTO, QTD)
    VALUES (:idPedido, :codProduto, :qtd)";
  private static readonly string SqlAtualizar = """
    UPDATE ITEM_PEDIDO SET QTD = :qtd, DT_ALTERACAO = SYSDATE
    WHERE ID_PEDIDO = :id -- FROM TABELA_COMENTADA
    """;
  public void Inserir() { _db.Execute(SqlInserirItem, new { idPedido = 1 }); }
  public void Atualizar() { _db.ExecuteAsync(sql: SqlAtualizar, param: null); }
  public void Bins() { _db.QueryAsync<BinDto>(new CommandDefinition("select v.CASADINHA_BIN CasadinhaBin from VW_CASADINHA_BIN v /* JOIN OUTRA_COMENTADA */")); }
  public void Mesclar() { _db.Execute("MERGE INTO ESTOQUE e USING ITEM_PEDIDO i ON (e.COD_PRODUTO = i.COD_PRODUTO) WHEN MATCHED THEN UPDATE SET e.QTD = e.QTD - i.QTD"); }
  public void Concatenado(string filtro) { _db.Query("SELECT * FROM PEDIDO WHERE " + filtro); }
  public void Interpolado(int id) { _db.Query($"SELECT * FROM PEDIDO WHERE ID = {id}"); }
  public void Builder() { var sb = new StringBuilder(); sb.Append("SELECT * FROM PEDIDO"); _db.Query(sb.ToString()); }
  public void Procedure() { _db.Execute("PKG_PEDIDO.PRC_FECHAR", commandType: CommandType.StoredProcedure); }
  public void Quebrado() { _db.Query("SELECT * FROM"); }
  public void Worker(CancellationToken token) { ExecuteAsync(token); }`);

/** Outgoing data hops of a method as `kind provenance target`, sorted. */
async function dataFlow(cg: CodeGraph, method: string): Promise<string[]> {
  const res = await cg.getNeighbors({ nodeId: `method:PedidoRepository.cs#${method}`, direction: "outgoing", relationFilter: ["reads", "writes"] });
  if (!("hops" in res.payload)) throw new Error("missing hops");
  return [...new Set(res.payload.hops.map(hop => `${hop.kind} ${hop.provenance} ${hop.to}`))].sort();
}

describe("dotnet-ast SQL do Dapper (spec 004, fatia 5)", () => {
  it("SELECT com JOIN lê tabelas e colunas qualificadas por alias; texto entre aspas não vira tabela", async () => {
    const cg = await graph(repository(`  public void Listar() {
    _db.Query<PedidoDto>("SELECT p.ID_PEDIDO, i.QTD Quantidade FROM PEDIDO p INNER JOIN ITEM_PEDIDO i ON i.ID_PEDIDO = p.ID_PEDIDO WHERE p.STATUS = 'FROM NAO_E_TABELA'");
  }`));

    expect(await dataFlow(cg, "Listar")).toEqual([
      "reads INFERRED column:ITEM_PEDIDO.ID_PEDIDO",
      "reads INFERRED column:ITEM_PEDIDO.QTD",
      "reads INFERRED column:PEDIDO.ID_PEDIDO",
      "reads INFERRED column:PEDIDO.STATUS",
      "reads INFERRED table:ITEM_PEDIDO",
      "reads INFERRED table:PEDIDO",
    ]);
  });

  it("constante INSERT escreve tabela e colunas da lista; owner presente e ausente casam o mesmo nó", async () => {
    const cg = await graph(constants);

    expect(await dataFlow(cg, "Inserir")).toEqual([
      "writes INFERRED column:ITEM_PEDIDO.COD_PRODUTO",
      "writes INFERRED column:ITEM_PEDIDO.ID_PEDIDO",
      "writes INFERRED column:ITEM_PEDIDO.QTD",
      "writes INFERRED table:ITEM_PEDIDO",
    ]);
    expect(await node(cg, "table:ITEM_PEDIDO")).toMatchObject({ kind: "table", name: "ITEM_PEDIDO", owner: "CASADINHA",
      boundaryName: "ITEM_PEDIDO" });
    expect(await node(cg, "table:ITEM_PEDIDO")).not.toHaveProperty("objectType");
  });

  it("UPDATE com SET e WHERE em campo static readonly raw: SET escreve, WHERE lê, comentário ignorado", async () => {
    const cg = await graph(constants);

    expect(await dataFlow(cg, "Atualizar")).toEqual([
      "reads INFERRED column:ITEM_PEDIDO.ID_PEDIDO",
      "writes INFERRED column:ITEM_PEDIDO.DT_ALTERACAO",
      "writes INFERRED column:ITEM_PEDIDO.QTD",
      "writes INFERRED table:ITEM_PEDIDO",
    ]);
    expect(await node(cg, "table:TABELA_COMENTADA")).toBeUndefined();
  });

  it("view VW_* via CommandDefinition vira tabela marcada como view; alias de coluna não vira coluna", async () => {
    const cg = await graph(constants);

    expect(await dataFlow(cg, "Bins")).toEqual([
      "reads INFERRED column:VW_CASADINHA_BIN.CASADINHA_BIN",
      "reads INFERRED table:VW_CASADINHA_BIN",
    ]);
    expect(await node(cg, "table:VW_CASADINHA_BIN")).toMatchObject({ objectType: "view" });
    expect(await node(cg, "table:OUTRA_COMENTADA")).toBeUndefined();
  });

  it("MERGE escreve o alvo e lê a origem", async () => {
    const cg = await graph(constants);

    expect(await dataFlow(cg, "Mesclar")).toEqual([
      "reads INFERRED column:ESTOQUE.COD_PRODUTO",
      "reads INFERRED column:ESTOQUE.QTD",
      "reads INFERRED column:ITEM_PEDIDO.COD_PRODUTO",
      "reads INFERRED column:ITEM_PEDIDO.QTD",
      "reads INFERRED table:ITEM_PEDIDO",
      "writes INFERRED column:ESTOQUE.QTD",
      "writes INFERRED table:ESTOQUE",
    ]);
  });

  it("SQL dinâmico, procedure e SQL quebrado não geram aresta e contam em unparsedSql", async () => {
    const cg = await graph(constants);

    for (const method of ["Concatenado", "Interpolado", "Builder", "Procedure", "Quebrado", "Worker"]) {
      expect(await dataFlow(cg, method)).toEqual([]);
    }
    expect((await cg.status()).quality?.unparsedSql).toEqual({
      dynamic: { count: 3, sampleIds: ["method:PedidoRepository.cs#Builder", "method:PedidoRepository.cs#Concatenado", "method:PedidoRepository.cs#Interpolado"] },
      unsupportedStatement: { count: 1, sampleIds: ["method:PedidoRepository.cs#Procedure"] },
      parseError: { count: 1, sampleIds: ["method:PedidoRepository.cs#Quebrado"] },
    });
  });

  it("filtrar EXTRACTED não devolve aresta de SQL", async () => {
    const cg = await graph(constants);

    for (const nodeId of ["table:ITEM_PEDIDO", "column:ITEM_PEDIDO.QTD", "method:PedidoRepository.cs#Inserir"]) {
      const res = await cg.getNeighbors({ nodeId, provenanceFilter: ["EXTRACTED"] });
      if (!("hops" in res.payload)) throw new Error("missing hops");
      expect(res.payload.hops.filter(hop => hop.kind !== "method")).toEqual([]);
    }
  });

  it("wrapper local configurado conta como comando Dapper", async () => {
    const files = {
      ...repository(`  private readonly Banco _banco;
  public void Clientes() { _banco.Consultar<ClienteDto>("SELECT NOME FROM CLIENTE WHERE ATIVO = 1"); }`),
      "Banco.cs": `namespace App.Data;
public class Banco {
  public IEnumerable<T> Consultar<T>(string sql) => null;
}`,
    };

    expect(await dataFlow(await graph(files), "Clientes")).toEqual([]);
    expect(await dataFlow(await graphWithWrapper(files), "Clientes")).toEqual([
      "reads INFERRED column:CLIENTE.ATIVO",
      "reads INFERRED column:CLIENTE.NOME",
      "reads INFERRED table:CLIENTE",
    ]);
  });
});

/** `maps_to` hops leaving a column as `provenance target line`, sorted. */
async function mapsTo(cg: CodeGraph, column: string): Promise<string[]> {
  const res = await cg.getNeighbors({ nodeId: column, direction: "outgoing", relationFilter: ["maps_to"] });
  if (!("hops" in res.payload)) throw new Error("missing hops");
  return res.payload.hops.map(hop => `${hop.provenance} ${hop.to} ${hop.evidence?.line}`).sort();
}

const projecao = {
  ...repository(`  public void Bins() {
    _db.QueryAsync<BinDto>("SELECT v.CASADINHA_BIN CasadinhaBin, v.COD_LOJA AS codloja, v.DESCRICAO Sobra FROM VW_CASADINHA_BIN v");
  }
  public void Externo() { _db.Query<ExternoDto>("SELECT x.NOME Nome FROM CLIENTE x"); }
  public void Definicao() { _db.QueryFirstOrDefault<BinDto>(new CommandDefinition("SELECT b.BIN_CARTAO CasadinhaBin FROM BIN b")); }`),
  "BinDto.cs": `namespace App.Data;
public class BinDto {
  public string CasadinhaBin { get; set; }
  public int CodLoja { get; init; }
}`,
};

describe("dotnet-ast alias de coluna do SQL para propriedade (spec 004, fatia 6)", () => {
  it("alias projetado num DTO local gera maps_to INFERRED coluna → propriedade, sem diferenciar maiúsculas", async () => {
    const cg = await graph(projecao);

    expect(await mapsTo(cg, "column:VW_CASADINHA_BIN.CASADINHA_BIN")).toEqual(["INFERRED property:BinDto.cs#BinDto.CasadinhaBin 7"]);
    expect(await mapsTo(cg, "column:VW_CASADINHA_BIN.COD_LOJA")).toEqual(["INFERRED property:BinDto.cs#BinDto.CodLoja 7"]);
    expect(await mapsTo(cg, "column:BIN.BIN_CARTAO")).toEqual(["INFERRED property:BinDto.cs#BinDto.CasadinhaBin 10"]);
  });

  it("alias sem propriedade homônima ou tipo externo não gera aresta", async () => {
    const cg = await graph(projecao);

    expect(await mapsTo(cg, "column:VW_CASADINHA_BIN.DESCRICAO")).toEqual([]);
    expect(await mapsTo(cg, "column:CLIENTE.NOME")).toEqual([]);
  });

  it("linhagem: caminho único coluna da view → DTO → método que copia → entidade → coluna mapeada por EF (direction both)", async () => {
    const cg = await graph({
      ...projecao,
      "CupomItem.cs": `namespace App.Data;
public class CupomItem { public string CodCasadinhaBin { get; set; } }`,
      "CupomItemMap.cs": `namespace App.Data;
using Microsoft.EntityFrameworkCore;
public class CupomItemMap : IEntityTypeConfiguration<CupomItem> {
  public void Configure(EntityTypeBuilder<CupomItem> builder) {
    builder.ToTable("CUPOM_ITEM");
    builder.Property(p => p.CodCasadinhaBin).HasColumnName("COD_CASADINHA_BIN");
  }
}`,
      "CupomService.cs": `namespace App.Data;
public class CupomService {
  public CupomItem Copiar(BinDto dto) {
    var item = new CupomItem();
    item.CodCasadinhaBin = dto.CasadinhaBin;
    return item;
  }
}`,
    });
    const res = (await cg.shortestPath("column:VW_CASADINHA_BIN.CASADINHA_BIN", "column:CUPOM_ITEM.COD_CASADINHA_BIN", {
      direction: "both",
      relationFilter: ["maps_to", "reads", "writes"],
    })).payload;
    if (!("hops" in res)) throw new Error(res.error);

    // Each hop keeps the original edge's direction: reads/writes still go method → property.
    expect(res.hops.map(hop => `${hop.from} -${hop.kind} ${hop.provenance}-> ${hop.to}`)).toEqual([
      "column:VW_CASADINHA_BIN.CASADINHA_BIN -maps_to INFERRED-> property:BinDto.cs#BinDto.CasadinhaBin",
      "method:CupomService.cs#Copiar -reads EXTRACTED-> property:BinDto.cs#BinDto.CasadinhaBin",
      "method:CupomService.cs#Copiar -writes EXTRACTED-> property:CupomItem.cs#CupomItem.CodCasadinhaBin",
      "property:CupomItem.cs#CupomItem.CodCasadinhaBin -maps_to EXTRACTED-> column:CUPOM_ITEM.COD_CASADINHA_BIN",
    ]);
    // Without direction the search stays directed: `reads` points into the DTO property, so the walk stops there.
    expect((await cg.shortestPath("column:VW_CASADINHA_BIN.CASADINHA_BIN", "column:CUPOM_ITEM.COD_CASADINHA_BIN")).payload)
      .toEqual({ error: "path_not_found" });
  });
});
