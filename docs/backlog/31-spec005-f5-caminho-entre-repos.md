# 31: spec 005 fatia 5 — shortestPath no conjunto com crosses_boundary

**What to build:** `cg_shortest_path` ganha parâmetro opcional para atravessar o conjunto (sem ele, igual a hoje). BFS sobre a união lógica dos grafos: nós de fronteira (`channel`, `table`) com o mesmo `boundaryName` viram ponto de passagem, emitido como hop `crosses_boundary` com o nome de fronteira, os dois `repoKey` e a proveniência do casamento (ADR 0007). Ids qualificados, envelope por grafo, strict freshness como no 30. Respeita `direction`/`relationFilter` do ticket 26 da 004. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 15–17 e decisão "Algoritmo".

**Blocked by:** 28, 29, 30.

**Status:** done

- [x] Fixture de conjunto: repo A publica em `x_in`; repo B consome `x_in` e grava `T`; repo C lê `T`; caminho do publicador em A até o leitor em C com dois hops `crosses_boundary`.
- [x] Tabela com owner num lado e sem no outro → hop `AMBIGUOUS`.
- [x] Sem o parâmetro de conjunto, resultado igual ao atual. Nenhuma resposta com caminho absoluto.
- [x] `npm test` e typecheck verdes.

## Notas de entrega

- `GraphSet.shortestPath` (`src/mcp/graph-set.ts`) sobre `members` + `CodeGraph.openForQuery`; a abertura dos grafos (envelopes, stale, documentos) virou `openAll`, compartilhada com `queryBoundary`.
- **Parâmetro:** `cg_shortest_path { acrossGraphSet: true }`. Ids de origem/destino qualificados `repoKey::nodeId`; id sem qualificação ou repoKey fora do conjunto → erro. Sem `NCG_GRAPH_SET` → `graph_set_not_configured`. Sem o parâmetro, o caminho do checkout único não muda (testes existentes intactos).
- **Regra de travessia:** `publishes`/`writes` apontam para o ponto e `consumes`/`reads` também, então o BFS dirigido não sairia da fila/tabela para o consumidor/leitor. Com `direction: "outgoing"` (padrão), no conjunto, `consumes`/`reads` são percorridas **só** do ponto para o método (fluxo de dados); demais arestas no sentido gravado. Assim dois leitores da mesma tabela não se ligam por ela. `direction: "both"` percorre tudo nos dois sentidos. O hop local mantém `from`/`to` gravados.
- **Hop `crosses_boundary`:** `from`/`to` no sentido percorrido, `boundaryName` do ponto de onde sai, proveniência pelo casamento do ADR-0007: nome via `matchBoundaryName` (destino de fila só de um lado → `AMBIGUOUS`); tabela com owners explícitos diferentes não casa, owner só de um lado → `AMBIGUOUS`. Casamento só entre grafos diferentes; calculado na consulta, nada persistido. `relationFilter` vale só para arestas locais (a passagem não é `EdgeKind`).
- Resposta: `{ envelopes, payload: { hops } | { error: "path_not_found" } | { error: "graph_stale", staleRepoKeys } }`; strict freshness igual ao `cg_query_boundary`. Nenhum `root` na resposta.
- **Desvios / limites:**
  - `cg_query_boundary` continua sem considerar o owner na proveniência (comportamento do 30); só o caminho aplica a regra de owner.
  - Passagens são indexadas pelo último segmento do nome (sem destino), em minúsculas; grupos grandes de homônimos custam O(n²) por grupo (_hipótese_: aceitável no tamanho dos conjuntos esperados).
  - Sem limite de profundidade além do BFS completo, como no caminho de checkout único.
