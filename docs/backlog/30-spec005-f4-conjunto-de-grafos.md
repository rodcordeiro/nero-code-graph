# 30: spec 005 fatia 4 — conjunto de grafos no host, listagem e consulta de ponto de fronteira

**What to build:** host MCP lê `NCG_GRAPH_SET` (ADR 0007); sem ela, nada muda. Cada checkout do conjunto passa pela allowlist e resolução de caminho existentes (fora → recusado com erro claro) e tem seu próprio `CodeGraph`/GraphStore/artefato. Tools novas (nomes a decidir no padrão `cg_*`, registrar): listar os grafos do conjunto (`repoKey`, existe, freshness/stale, fingerprint, versão do extrator) e consultar um ponto de fronteira por `boundaryName` em todos os grafos (hops `publishes`/`consumes`/`reads`/`writes` de cada grafo, ids qualificados `repoKey::nodeId`, envelope por grafo). Strict freshness: recusa se algum grafo envolvido estiver stale, salvo `allowStale`. Nenhuma resposta traz caminho absoluto. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 12–14, 16, 18–22, decisão "CodeGraph e host MCP".

**Blocked by:** 27.

**Status:** done

- [x] Seam: testes do host carregando 2–3 checkouts temporários com `repoKey` diferentes (fontes C# com tabelas via Dapper bastam; canais entram quando o 28 estiver na base).
- [x] Checkout fora da allowlist recusado; tools atuais sem conjunto iguais; nenhuma resposta com caminho absoluto; stale + strict recusa.
- [x] `npm test` e typecheck verdes.

## Notas de entrega

- Módulo `src/mcp/graph-set.ts`: `readGraphSetFile` (valida o JSON: não vazio, `repoKey` único e sem `::`), `openGraphSet` (cada `root` passa por `ProjectArtifactStore` → allowlist + realpath; extrator por `resolveExtractor` do próprio root) e `GraphSet` (`list`, `queryBoundary`). O ticket 31 monta o `shortestPath` entre grafos sobre `GraphSet.members` e `CodeGraph.openForQuery`.
- `CodeGraph.openForQuery(options)` (público, novo): documento + envelope, ou `graph_stale` sob strict freshness; `null` sem artefato.
- **Tools novas** (expostas só com `NCG_GRAPH_SET`; sem a env a lista e o comportamento das tools atuais não mudam):
  - `cg_list_graph_set` → `{ graphs: [{ repoKey, exists, stale, sourceFingerprint, extractorId, extractorVersion, schemaVersion }] }`;
  - `cg_query_boundary { boundaryName, allowStale? }` → `{ boundaryName, envelopes: [por grafo], payload: { points, hops } }`, ids `repoKey::nodeId`, hops `publishes`/`consumes`/`reads`/`writes` cujo destino é o ponto.
- Strict freshness: algum grafo stale (ou sem artefato) → `{ error: "graph_stale", staleRepoKeys }` com os envelopes; `allowStale` libera. Sem strict, grafo sem artefato aparece com `exists: false` e é pulado.
- Nenhuma resposta traz o `root`: só `repoKey` e caminhos relativos da evidência. O erro de allowlist sai na inicialização (stderr), nomeando o `repoKey`.
- **Desvios / limites:**
  - `boundaryName` ausente em `table` (artefatos anteriores ao ticket 29, já mesclado na base): cai no id sem o prefixo `table:` (mesmo valor pelo ADR-0007). Testes usam só tabelas Dapper; canais entram quando o 28 estiver na base.
  - Casamento por nome sem distinção de maiúsculas; `AMBIGUOUS` só quando um lado tem destino (`destino/nome`) e o outro não. Owner de tabela vem como campo do ponto, sem afetar a proveniência da consulta (o hop `crosses_boundary` com owner é do 31).
  - O envelope do conjunto usa o `repoKey` do conjunto (não o `target.repoKey` do artefato) e acrescenta `exists`, `extractorId`, `extractorVersion`.
  - Sem tool de rebuild por membro do conjunto: cada checkout gera o próprio artefato (sessão própria ou `cg_generate_graph`).
  - Doc mínima: `NCG_GRAPH_SET` em `runtime.md` e `tools.md` da skill.
