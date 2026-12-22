# 32: spec 005 fatia 6 — indicadores do conjunto, Manifest e documentação

**What to build:** no conjunto (resposta da listagem ou tool dedicada, registrar): filas com publicação sem consumo e com consumo sem publicação, e tabelas gravadas sem leitura no conjunto, como informação. Manifest do Knowledge Repo ganha a lista opcional de nomes de fronteira do grafo, sem nodes/edges/`links:` (Q13). Docs: garantias (`.agents/references/contracts.md`, skill `nero-code-graph`), roteamento Nero vs code-graph (`.agents/references/routing.md`), glossário (`CONTEXT.md`: **Boundary point**, **Boundary name**, **Channel**, **publishes**, **consumes**, **Graph set**, **crosses_boundary**), notas da versão (README, `dotnet-ast` 0.6.0), spec 005 implementada (validação no trio Cupom/ConsumerLegado/Legado pendente, em `tech-debt.md`), `docs/specs/README.md` (próxima: 006; ADR de fronteira resolvido). Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 23, 24, 26, 27 e "Documentação".

**Blocked by:** 31.

**Status:** done

- [x] Fila só com produtor aparece no indicador (estender teste do conjunto).
- [x] Manifest com nomes de fronteira e sem arestas (estender o teste do knowledge mirror).
- [x] Docs atualizadas. `npm test` e typecheck verdes.

## Notas de entrega

- **Indicadores:** `GraphSet.indicators()` (`src/mcp/graph-set.ts`), na resposta de `cg_list_graph_set` como `indicators: { publishedWithoutConsumer, consumedWithoutPublisher, writtenWithoutReader }`, cada item `{ id: repoKey::nodeId, boundaryName }`. Sem tool nova. Um ponto conta como consumido/publicado/lido quando ele ou um ponto casado de outro grafo (`matchBoundaryNodes`, `INFERRED` ou `AMBIGUOUS`) tem a relação. Usa todo grafo com artefato, stale ou não; não recusa por freshness.
- **Manifest:** `CodeGraphManifest.boundaryNames?: { channels, tables }` via `manifestBoundaryNames(doc)` (exportada em `src/store`), só nomes ordenados e sem repetição; ausente sem ponto de fronteira. `schemaVersion` do Manifest continua 1.
- **Correção (inconsistência entre 30 e 31):** `cg_query_boundary` passa a usar o mesmo casamento do caminho (`matchBoundaryNodes`, uma implementação): um ponto é `AMBIGUOUS` se o nome só casa sem destino ou se casa `AMBIGUOUS` com o ponto de outro grafo (owner ou destino só de um lado). O teste do ticket 30 que esperava `INFERRED` para `VENDAS.PEDIDO` × `PEDIDO` foi ajustado para `AMBIGUOUS`.
- **Desvios / hipóteses:**
  - pontos com owners explícitos diferentes continuam listados pela consulta de ponto (mesmo nome pedido); só não casam entre si nem os tornam `AMBIGUOUS`;
  - _hipótese:_ a listagem carrega cada documento duas vezes (`list` e `indicators`); aceitável no tamanho esperado dos conjuntos.
- Docs: `contracts.md` (Manifest, `unresolvedChannels`, seção "Mensageria e fronteira", tools e conjunto), `routing.md`, skill (`SKILL.md`, `tools.md`), `CONTEXT.md`, README (0.6.0), spec 005 implementada, `docs/specs/README.md`, `tech-debt.md`. Sem bump de versão.
