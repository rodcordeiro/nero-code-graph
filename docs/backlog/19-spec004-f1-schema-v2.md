# 19: spec 004 fatia 1 — ADR do schemaVersion 2, leitura v1/v2 e golden v2

**What to build:** escrever o ADR 0006 (`schemaVersion` 2 com nós de dados) com as decisões abaixo; subir `GRAPH_SCHEMA_VERSION` para 2 nos três extratores; o contrato ganha os tipos de nó `property`, `table`, `column` e as relações `reads`, `writes`, `maps_to` (com `contains` classe→propriedade e tabela→coluna); `makeNodeId`/parse aceitam os ids novos; o `CodeGraph` lê documentos v1 e v2 e um v1 sai `stale` quando o extrator ativo produz v2; `relationFilter` e filtros de tipo de nó (host MCP inclusive) aceitam os valores novos; golden v2 mínimo com um nó de cada tipo novo, e o golden v1 continua lido pelo status. `dotnet-ast` sobe para 0.5.0 (TS e PHP sobem a versão de patch/menor só se o mecanismo de freshness exigir; registrar). Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 31–33, decisões "Contrato (schemaVersion 2)" e "CodeGraph e host MCP".

**Decisões fechadas para o ADR (Tech Lead, 2026-12-22):**
- `property`: `property:caminho#Classe.Propriedade`, estável; assimetria com `method:caminho#Nome` aceita para não quebrar ids de método (Q10).
- `table`: `table:NOME`; `column`: `column:TABELA.COLUNA`; nomes normalizados em maiúsculas, sem owner; `owner` e `objectType` (`table`|`view`) como atributos opcionais; `location` na primeira evidência. Hipótese: owners diferentes com o mesmo nome de tabela colapsam.
- v2 para os três extratores (TS e PHP sem nós de dados); o `CodeGraph` aceita v1 e v2 na leitura.
- Hipótese a confirmar no nero-core: consumidores atuais leem só `file`, `class` e `method`; política v1: ignorar tipos desconhecidos ou reconstruir.

**Blocked by:** —

**Status:** done

- [x] ADR 0006 no formato dos existentes, com as decisões e hipóteses acima.
- [x] Um documento v1 gravado aparece stale com o extrator v2 e deixa de estar após o rebuild (estender o teste de freshness existente, sem teste duplicado).
- [x] Golden v2 válido pelo mesmo teste de contrato do golden v1; ids novos passam por `makeNodeId`.
- [x] Host aceita `reads`/`writes`/`maps_to` no `relationFilter`.
- [x] `npm test` e typecheck verdes.

**Notas da entrega:**
- ADR: [0006](../ADRs/0006-schema-v2-nos-de-dados.md). Golden v2: `fixtures/minimal/graph.golden.v2.json`.
- Stale por schema: o `CodeGraph` marca stale todo documento com `schemaVersion` diferente de `GRAPH_SCHEMA_VERSION`. Por isso TS (0.2.0) e PHP (0.1.1) **não** mudaram de versão; só `dotnet-ast` subiu para 0.5.0.
- `QueryEnvelope.schemaVersion` passou a refletir o documento lido (antes era a constante).
- `FixtureExtractor` carimba o `schemaVersion` atual, como já fazia com id/versão; o teste de freshness grava o golden v1 cru no store para simular o artefato antigo (substituiu o caso 0.3.0 → 0.4.0 da spec 003).
- `GraphNode` ganhou `owner`/`objectType` opcionais. `declaredType` da propriedade fica para a fatia de propriedades (ticket 20).
- Desvio: o host não tem filtro por tipo de nó hoje; nada a estender. Fica registrado no ADR.
- Manifest do Knowledge Repo continua `schemaVersion` 1 (não carrega nós).
