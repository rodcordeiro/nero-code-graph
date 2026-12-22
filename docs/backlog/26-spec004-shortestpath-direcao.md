# 26: spec 004 — shortestPath nos dois sentidos para a linhagem

**What to build:** `CodeGraph.shortestPath` e `cg_shortest_path` ganham a opção `direction: "outgoing" | "both"` (padrão `outgoing`, comportamento atual). Com `both`, a busca atravessa cada aresta nos dois sentidos e cada hop devolvido mantém `from`/`to`/`kind`/`provenance` da aresta original. Respeita `relationFilter` se o `shortestPath` já aceitar; senão, aceitar `relationFilter` opcional (para pedir só `reads`/`writes`/`maps_to`). Motivo: `reads`/`writes` saem do método para a propriedade, então nenhuma aresta sai de um nó `property` e a história 28 ("`shortestPath` de uma coluna de origem até uma coluna de destino passando por propriedades e métodos") não tem caminho dirigido (achado do ticket 24). Alternativa descartada: arestas inversas no documento (dobram o artefato).

**Blocked by:** 24.

**Status:** ready-for-agent

- [ ] O teste de linhagem do ticket 24 (`tests/codegraph/dotnet-dapper-sql.test.ts`) passa a verificar um caminho único da coluna da view até a coluna de destino com `direction: "both"`, em vez de segmentos.
- [ ] Sem `direction`, o resultado é o atual (testes existentes passam sem mudança).
- [ ] Host: schema aceita `direction` e repassa (estender o teste existente do host).
- [ ] Documentar em `.agents/references/contracts.md` e `.agents/skills/nero-code-graph/tools.md`; registrar a decisão como desvio na spec 004 (história 28).
- [ ] `npm test` e typecheck verdes.
