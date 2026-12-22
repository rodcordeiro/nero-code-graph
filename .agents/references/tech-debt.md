# Tech debt

Gaps vs guideline mcp (`$nero` → `references/guidelines/mcp-guidelines.md`) e checkout atual:

| Débito | Nota |
| --- | --- |
| PHP / .NET extractors são MVP regex | Cobertura limitada vs AST real; Roslyn / parser PHP formalmente fica para depois |
| QueryEnvelope sem `extractorId`/`extractorVersion` | Generate/status já expõem; query envelope opcional |
| Viewer do grafo | Issue `#10` |
| Composição multi-extractor no mesmo GraphDocument | Repos mistos escolhem primário por sinais; composição fica aberta |
| Cobertura .NET de abstrações e chamadas indiretas | Spec pendente: `docs/specs/dotnet-abstracoes-e-chamadas-indiretas.md` |
| Duplicações relatadas nos testes do GrupoSonda.Legado | O C# deduplica nós/arestas idênticos, mas a causa original não foi revalidada — ticket `docs/backlog/03-legado-arestas-repetidas.md` |
| Custo de rebuild do checker TypeScript | Sem benchmark num repositório de produção |
| Paridade TypeScript ↔ .NET | Hoje o TS não gera calls na própria classe, por barrel ou alias, nem para interfaces e funções; sobrecarga duplica id. Spec pendente: `docs/specs/typescript-paridade-dotnet.md` |
