# 03: investigar as arestas repetidas relatadas nos testes do GrupoSonda.Legado

**What to build:** uma explicação comprovada para as arestas repetidas relatadas em `EnvioJsonScanntechTests` (linhas 118, 121, 125 e 126 do relato), e a correção se for defeito. Desde a 0.1.1, o extrator C# elimina nós e arestas idênticos antes de publicar. Mas ninguém confirmou que era essa a causa: a repetição também pode ser uma aresta por ponto de chamada (comportamento esperado, com linhas distintas) ou multiplicação na consulta, e não no artefato.

Origem: item 1 da triagem de confiabilidade (2026-11-12), critério "investigar duplicação sem atribuir causa".

**Blocked by:** None (can start immediately). Exige acesso ao checkout do GrupoSonda.Legado.

**Status:** needs-info — falta o checkout do Legado ou uma reprodução mínima das linhas relatadas.

**Progresso (2026-12-22, sem o checkout):**

- (c) está descartada pelo código. `getNeighbors` e `queryGraph` percorrem `doc.edges` uma vez e publicam no máximo um hop por aresta; `queryGraph` deduplica nós por id. O teste "emits one calls edge per call site…" (`tests/codegraph/dotnet-resolution.test.ts`) prova que a consulta devolve exatamente as arestas do artefato.
- (b) está descartada para artefatos `dotnet-ast` ≥ 0.1.1: o mesmo teste verifica que nenhuma aresta se repete, e duas chamadas na mesma linha geram uma aresta só.
- (a) é a hipótese restante: as quatro linhas relatadas (118, 121, 125, 126) são distintas, e o pack publica uma aresta `calls` por ponto de chamada. Isso agora está documentado nas garantias de proveniência (`.agents/references/contracts.md`).
- Falta confirmar no Legado regenerado com `dotnet-ast` 0.2.0. Se o relato veio de um artefato 0.1.0, a causa pode ter sido (b), já corrigida.

- [ ] O grafo do Legado é regenerado com a versão atual de `dotnet-ast`. Para as linhas relatadas, nós e arestas do artefato são comparados com a resposta de `cg_get_neighbors` e `cg_query_graph`.
- [ ] A causa fica registrada como uma de três: (a) uma aresta por ponto de chamada, esperado; (b) duplicação no artefato; (c) multiplicação na consulta.
- [ ] Em (b) ou (c): fixture mínima que reproduz o caso no seam `CodeGraph`, correção e teste de regressão.
- [x] Em (a): o comportamento fica documentado nas garantias de proveniência. Falta tirar a pendência da dívida técnica depois da confirmação.
