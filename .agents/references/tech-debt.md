# Tech debt

Gaps vs guideline mcp (`$nero` → `references/guidelines/mcp-guidelines.md`) e checkout atual:

| Débito | Nota |
| --- | --- |
| PHP / .NET extractors são MVP regex | Cobertura limitada vs AST real; Roslyn / parser PHP formalmente fica para depois |
| QueryEnvelope sem `extractorId`/`extractorVersion` | Generate/status já expõem; query envelope opcional |
| Viewer do grafo | Issue `#10` |
| Composição multi-extractor no mesmo GraphDocument | Repos mistos escolhem primário por sinais; composição fica aberta |
| Validação da spec 002 em checkouts reais | Entregue em `dotnet-ast` 0.3.0 (hierarquia, `dispatches`, interpoladas, filtro de aplicabilidade, bloco de qualidade). Falta o rebuild antes/depois no GrupoSonda.Cupom e no Worker.ConsumerLegado; os critérios dos motivos de `unresolvedCalls` e `methodsWithoutCalls` são hipóteses até essa medição — spec `docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md` |
| Validação da spec 003 no GrupoSonda.Cupom | Entregue em `dotnet-ast` 0.4.0 (imports por uso, atributos, código de teste, `productionMethodsWithoutTestPath`). Falta o rebuild antes/depois (contagem, média e máximo de `imports` por arquivo, tempo de rebuild) e as perguntas de resultado conhecido; os contadores de `unresolvedTypeUses` e o padrão `testPathMaxDepth` = 10 são hipóteses até essa medição. `entrypointAttributes` e `testPathMaxDepth` não estão expostos no host — spec `docs/specs/003.dotnet-atributos-e-imports-por-uso.md` |
| Validação da spec 004 no GrupoSonda.Cupom e no ConsumerLegado | Entregue em `dotnet-ast` 0.5.0 / `schemaVersion` 2 (nós `property`/`table`/`column`, `reads`/`writes`/`maps_to`, `unresolvedPropertyAccesses`, `unparsedSql`, `cg_shortest_path` com `direction: "both"`). Falta o rebuild do Cupom (`feature/casadinha-bin-sis`, `29651cb`+) e do ConsumerLegado (`c255405`+) com contagens antes/depois, tempo de rebuild e as quatro perguntas de resultado conhecido; o crescimento de arestas (hipótese de custo) e os critérios dos motivos são hipóteses até essa medição. A política de consumidor v1 (ignorar tipos desconhecidos) segue a confirmar no nero-core. `dapperCommandMethods` não está exposto no host — spec `docs/specs/004.dotnet-dados-propriedades-e-persistencia.md` |
| Duplicações relatadas nos testes do GrupoSonda.Legado | Consulta multiplicada e aresta idêntica repetida descartadas por teste; hipótese restante é uma aresta por ponto de chamada (esperado). Falta confirmar no Legado — `docs/backlog/03-legado-arestas-repetidas.md` |
| Extrator .NET num arquivo só | `src/extractors/dotnet-ast-extractor.ts` passa de 1300 linhas. `maskLiterals` já saiu para `src/extractors/dotnet/mask-literals.ts`; o próximo candidato é `classifyMethodsWithoutCalls` (só depende do índice da hierarquia, do `methodId` e das arestas), seguido do índice de request handlers e da hierarquia. Dividir sem mudar comportamento, com a suíte `tests/codegraph/dotnet-*` como rede |
| Custo de rebuild do checker TypeScript | Sem benchmark num repositório de produção |
| Paridade TypeScript ↔ .NET | Hoje o TS não gera calls na própria classe, por barrel ou alias, nem para interfaces e funções. Sobrecarga como nó único entregue na 0.2.0; o TS também não preenche os campos do bloco de qualidade que vêm do extrator. Spec pendente: `docs/specs/006.typescript-paridade-dotnet.md` |
