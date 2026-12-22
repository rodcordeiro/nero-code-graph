import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-attributes");

const fixture = {
  "PedidosController.cs": `namespace App.Api;
using Microsoft.AspNetCore.Mvc;
[Route("api/[controller]")]
[GrupoSondaAuthorize]
public sealed class PedidosController : BaseController {
  [HttpGet("{id}")]
  [SwaggerOperation(Summary = "Busca o pedido", Description = "Pedido por id")]
  public IActionResult Obter(int id) => Ok();

  [HttpPost, ProducesResponseType(typeof(Pedido), 201)]
  public IActionResult Criar([FromBody] Pedido pedido) => Ok();
}`,
  "Agendador.cs": `namespace App.Tasks;
public class Agendador {
  [Task("carga-cupom", Intervalo = 60, Ativo = true)]
  public void Carregar() {}

  [AuditadoAttribute(typeof(Agendador), nameof(Carregar), Origem = Config.Origem)]
  public void Auxiliar() {}
}`,
  "AuditadoAttribute.cs": `namespace App.Tasks;
using System;
public class AuditadoAttribute : Attribute {
  public AuditadoAttribute(Type tipo, string metodo) {}
  public string Origem { get; set; }
}`,
};

async function node(cg: CodeGraph, id: string) {
  const res = await cg.getNode(id);
  if (!("node" in res.payload)) throw new Error(`missing ${id}`);
  return res.payload.node;
}

describe("dotnet-ast attributes on class and method nodes (spec 003, slice 2)", () => {
  it("keeps class and method attributes apart, with normalized names and literal arguments", async () => {
    const cg = await graph(fixture);

    expect((await node(cg, "class:PedidosController.cs#PedidosController")).attributes).toEqual([
      { name: "Route", originalName: "Route", arguments: [{ kind: "string", value: "api/[controller]" }] },
      { name: "GrupoSondaAuthorize", originalName: "GrupoSondaAuthorize", arguments: [] },
    ]);
    expect((await node(cg, "method:PedidosController.cs#Obter")).attributes).toEqual([
      { name: "HttpGet", originalName: "HttpGet", arguments: [{ kind: "string", value: "{id}" }] },
      { name: "SwaggerOperation", originalName: "SwaggerOperation", arguments: [
        { name: "Summary", kind: "string", value: "Busca o pedido" },
        { name: "Description", kind: "string", value: "Pedido por id" },
      ] },
    ]);
    expect((await node(cg, "method:PedidosController.cs#Criar")).attributes).toEqual([
      { name: "HttpPost", originalName: "HttpPost", arguments: [] },
      { name: "ProducesResponseType", originalName: "ProducesResponseType", arguments: [
        { kind: "typeof", value: "Pedido" },
        { kind: "number", value: 201 },
      ] },
    ]);
    expect((await node(cg, "method:Agendador.cs#Carregar")).attributes).toEqual([
      { name: "Task", originalName: "Task", arguments: [
        { kind: "string", value: "carga-cupom" },
        { name: "Intervalo", kind: "number", value: 60 },
        { name: "Ativo", kind: "boolean", value: true },
      ] },
    ]);
    expect((await node(cg, "method:Agendador.cs#Auxiliar")).attributes).toEqual([
      { name: "Auditado", originalName: "AuditadoAttribute", arguments: [
        { kind: "typeof", value: "Agendador" },
        { kind: "nameof", value: "Carregar" },
        { name: "Origem", kind: "expression" },
      ] },
    ]);
    expect((await node(cg, "class:Agendador.cs#Agendador")).attributes).toBeUndefined();
  });

  it("filters neighbors by attribute absence and by named argument, on the neighbor node", async () => {
    const cg = await graph(fixture);
    const methodsOf = async (attributeFilter: Parameters<CodeGraph["getNeighbors"]>[0]["attributeFilter"]) => {
      const res = await cg.getNeighbors({ nodeId: "class:PedidosController.cs#PedidosController",
        direction: "outgoing", relationFilter: ["method"], attributeFilter });
      if (!("hops" in res.payload)) throw new Error("no hops");
      return res.payload.hops.map(h => h.to).sort();
    };

    expect(await methodsOf(undefined)).toEqual(["method:PedidosController.cs#Criar", "method:PedidosController.cs#Obter"]);
    expect(await methodsOf([{ name: "SwaggerOperation", present: false }])).toEqual(["method:PedidosController.cs#Criar"]);
    expect(await methodsOf([{ name: "SwaggerOperationAttribute", argument: "Description" }]))
      .toEqual(["method:PedidosController.cs#Obter"]);
    // Class attributes do not leak into the actions.
    expect(await methodsOf([{ name: "GrupoSondaAuthorize" }])).toEqual([]);
  });

  it("filters keyword query matches by attribute presence", async () => {
    const cg = await graph(fixture);
    const res = await cg.queryGraph("Agendador.cs", { attributeFilter: [{ name: "Task" }] });
    if (!("matchedNodeIds" in res.payload)) throw new Error("no matches");
    expect(res.payload.matchedNodeIds).toEqual(["method:Agendador.cs#Carregar"]);
    expect(res.payload.hops.every(h => h.from === "method:Agendador.cs#Carregar" || h.to === "method:Agendador.cs#Carregar"))
      .toBe(true);
  });
});
