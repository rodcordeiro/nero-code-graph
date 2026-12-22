# Tech debt

Gaps vs guideline mcp (`$nero` → `references/guidelines/mcp-guidelines.md`) e checkout atual:

| Débito | Nota |
| --- | --- |
| PHP / .NET extractors são MVP regex | Cobertura limitada vs AST real; Roslyn / parser PHP formalmente fica para depois |
| QueryEnvelope sem `extractorId`/`extractorVersion` | Generate/status já expõem; query envelope opcional |
| Viewer do grafo | Issue `#10` |
| Composição multi-extractor no mesmo GraphDocument | Repos mistos escolhem primário por sinais; composição fica aberta |
| Cobertura .NET de abstrações e chamadas indiretas | Entregues (0.2.0): hierarquia `inherits`/`implements`, `new T().M()` e `dispatches` interface → implementação. Pendentes: `stats` preservado + bloco de qualidade, interpoladas, filtro de aplicabilidade, request → handler, method group, métodos sem chamada — spec `docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md` |
| Duplicações relatadas nos testes do GrupoSonda.Legado | Consulta multiplicada e aresta idêntica repetida descartadas por teste; hipótese restante é uma aresta por ponto de chamada (esperado). Falta confirmar no Legado — `docs/backlog/03-legado-arestas-repetidas.md` |
| Custo de rebuild do checker TypeScript | Sem benchmark num repositório de produção |
| Paridade TypeScript ↔ .NET | Hoje o TS não gera calls na própria classe, por barrel ou alias, nem para interfaces e funções. Sobrecarga como nó único entregue na 0.2.0. Spec pendente: `docs/specs/006.typescript-paridade-dotnet.md` |
