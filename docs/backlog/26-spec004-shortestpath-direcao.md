# 26: spec 004 — shortestPath nos dois sentidos para a linhagem

**What to build:** `CodeGraph.shortestPath` e `cg_shortest_path` ganham a opção `direction: "outgoing" | "both"` (padrão `outgoing`, comportamento atual). Com `both`, a busca atravessa cada aresta nos dois sentidos e cada hop devolvido mantém `from`/`to`/`kind`/`provenance` da aresta original. Respeita `relationFilter` se o `shortestPath` já aceitar; senão, aceitar `relationFilter` opcional (para pedir só `reads`/`writes`/`maps_to`). Motivo: `reads`/`writes` saem do método para a propriedade, então nenhuma aresta sai de um nó `property` e a história 28 ("`shortestPath` de uma coluna de origem até uma coluna de destino passando por propriedades e métodos") não tem caminho dirigido (achado do ticket 24). Alternativa descartada: arestas inversas no documento (dobram o artefato).

**Blocked by:** 24.

**Status:** done

- [x] O teste de linhagem do ticket 24 (`tests/codegraph/dotnet-dapper-sql.test.ts`) passa a verificar um caminho único da coluna da view até a coluna de destino com `direction: "both"`, em vez de segmentos.
- [x] Sem `direction`, o resultado é o atual (testes existentes passam sem mudança).
- [x] Host: schema aceita `direction` e repassa (estender o teste existente do host).
- [x] Documentar em `.agents/references/contracts.md` e `.agents/skills/nero-code-graph/tools.md`; registrar a decisão como desvio na spec 004 (história 28).
- [x] `npm test` e typecheck verdes.

## Notas de implementação

- `CodeGraph.shortestPath(source, target, { direction, relationFilter, allowStale })` (`ShortestPathOptions` em `src/codegraph/code-graph.ts`): com `both`, a adjacência ganha a entrada inversa de cada aresta; o BFS é o mesmo. `relationFilter` não existia no `shortestPath` e foi adicionado. Host: `pathSchema` aceita `direction` (`outgoing`/`both`, `incoming` rejeitado) e `relationFilter` (schema compartilhado com `neighborsSchema`), e o host repassa. Descrição da tool atualizada em `src/mcp/server.ts`.
- Teste de linhagem (`tests/codegraph/dotnet-dapper-sql.test.ts`): caminho único `column:VW_CASADINHA_BIN.CASADINHA_BIN` → `BinDto.CasadinhaBin` (`maps_to` Dapper) ← `Copiar` (`reads`) → `CupomItem.CodCasadinhaBin` (`writes`) → `column:CUPOM_ITEM.COD_CASADINHA_BIN` (`maps_to` EF, ticket 22), com `relationFilter: ["maps_to", "reads", "writes"]`; sem `direction`, `path_not_found`. Teste novo no host (`tests/mcp/host.test.ts`): schema + repasse na fixture mínima.
- **Desvio:** o cenário trocou o `INSERT` Dapper pelo mapeamento EF do ticket 22 (já em `feat/spec-004-dados`) — com os dois, havia dois caminhos de 4 saltos e o empate dependeria da ordem das arestas.
- **Hipótese:** `both` sem `relationFilter` atravessa também `contains`/`method`/`imports`, o que pode gerar atalhos estruturais (via classe ou arquivo); para linhagem, recomendar o filtro de dados nas docs.
- Versão não alterada.
