# 27: spec 005 fatia 1 — ADR de fronteira e contrato

**What to build:** ADR 0007 (ponto de fronteira e conjunto de grafos) com as decisões abaixo; contrato: tipo de nó `channel`, relações `publishes`/`consumes` (método → `channel`), atributo `boundaryName` em `channel` e `table`, kind de hop de resposta `crosses_boundary` (só em `QueryHop`, nunca em `GraphEdge` persistido), helper público de id qualificado `repoKey::nodeId` (formatar e separar). `makeNodeId`/parse aceitam `channel`. `relationFilter` do host aceita `publishes`/`consumes`. `dotnet-ast` sobe para 0.6.0. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), decisões "Contrato" e Further Notes (fatia 1).

**Decisões fechadas para o ADR (Tech Lead, 2026-12-22):**
- `channel` entra no `schemaVersion` 2 como tipo aditivo, sem v3: o v2 saiu hoje sem consumidor externo conhecido e a troca de versão do extrator já deixa os artefatos stale. Registrar como exceção explícita à regra de conjunto fechado do ADR-0006, com a hipótese de consumidores do nero-core.
- id e nome de fronteira de fila: `channel:destino/nome` (ou `channel:nome` sem destino), minúsculas; `boundaryName` = id sem o prefixo `channel:`.
- nome de fronteira de tabela: `NOME` em maiúsculas (igual ao id sem prefixo), owner como atributo à parte.
- casamento entre grafos: `INFERRED` com nome completo igual dos dois lados (inclusive owner/destino quando os dois têm); `AMBIGUOUS` quando falta owner ou destino num dos lados. Calculado na consulta, nunca persistido nem levado a `links:` (Q13).
- conjunto de grafos: env `NCG_GRAPH_SET` = caminho de um JSON `[{ "repoKey": "...", "root": "..." }]`; cada `root` passa pela allowlist (`NCG_ALLOWED_ROOTS`) e pela resolução de caminho existentes; cada checkout mantém artefato, freshness e bound root próprios.
- ids na resposta do conjunto: `repoKey::nodeId`.
- Hipóteses: o nero-core guarda identidade/dono das integrações e o code-graph só expõe nomes; consultar vários checkouts não amplia o acesso.

**Blocked by:** —

**Status:** ready-for-agent

- [ ] ADR 0007 no formato dos existentes.
- [ ] Golden v2 ganha um nó `channel` com `boundaryName` e uma aresta `publishes` (mesmo teste de contrato).
- [ ] Testes de id cobrem `channel` e o id qualificado.
- [ ] `npm test` e typecheck verdes.
