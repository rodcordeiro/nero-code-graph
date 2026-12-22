# 14: spec 003 fatia 2 — atributos no nó e filtros por atributo

**What to build:** nós `class` e `method` .NET ganham o campo opcional `attributes: { name, originalName, arguments }[]` (nome sem namespace e sem sufixo `Attribute`; argumentos posicionais e nomeados com valor só quando literal — string, número, booleano, `nameof`, `typeof` — e marca de expressão quando não). Os atributos da classe ficam distinguíveis dos do método. Um atributo de tipo local gera a aresta de uso (se o 13 já estiver na base; senão registre no ticket). `cg_query_graph` e `cg_get_neighbors` ganham filtro por atributo com presença, ausência e argumento nomeado opcional; sem filtro, o comportamento é o atual. Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 9–16 e 23, decisões "Contrato" e "CodeGraph e host MCP".

**Blocked by:** —

**Status:** ready-for-agent

- [ ] Fixture: controller com `[Route]` e `[GrupoSondaAuthorize]`, action com `[HttpGet]` e `[SwaggerOperation(Summary = "...", Description = "...")]`, action sem `[SwaggerOperation]`, método com `[Task]`, atributo local com `typeof`/`nameof`, argumento não literal, várias listas de atributos.
- [ ] O filtro de ausência de `[SwaggerOperation]` devolve só a action sem ele; o filtro por `[Task]` devolve o método com task.
- [ ] Campos opcionais: o golden mínimo e o `schemaVersion` 1 continuam válidos. Os testes do host cobrem os filtros novos no schema das tools.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
