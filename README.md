# nero-code-graph

Pack **nero-core** (domínio `mcp`): servidor MCP de **code-graph** que analisa um checkout e gera um grafo consultável para agentes — generate, manage e query.

Inspiração de produto: [Graphify](https://github.com/Graphify-Labs/graphify). Superfície e storage compatíveis com o ecossistema Nero (artefato no projeto e/ou mirror no Knowledge Repo), **sem** misturar arestas AST com o vocabulário operacional do knowledge.

## Status

MVP Iteration 1 entregue. Host resolve o `Extractor` por sinais do bound root + override env (`#16`). Adapters: `typescript-ast`, `php-ast`, `dotnet-ast` (MVP regex para PHP/.NET).

| | |
| --- | --- |
| **Entrypoint** | `npm run mcp` — ver [`.agents/references/runtime.md`](.agents/references/runtime.md) |
| **Stack** | TypeScript · MCP stdio · CodeGraph · extractors TS / PHP / .NET |
| **Validação** | `npm test` · `npm run typecheck` |

## Uso rápido

```bash
NCG_ENABLE_MUTATIONS=true NCG_BOUND_ROOT=<checkout> npm run mcp
```

Tools: `cg_generate_graph`, `cg_graph_status`, `cg_list_graphs`, `cg_query_graph`, `cg_get_node`, `cg_get_neighbors`, `cg_shortest_path`. Com `NCG_GRAPH_SET` (conjunto de grafos): `cg_list_graph_set`, `cg_query_boundary` e `cg_shortest_path` com `acrossGraphSet`.

Override de linguagem: `NCG_EXTRACTOR=fixture|typescript|php|dotnet`. Sem override, sinais do checkout (`package.json` / `tsconfig` / `.ts*`, `composer.json` / `.php`, `*.csproj` / `*.sln` / `.cs`).

## Escopo

- Nós: file / class / method; no .NET também `property`, `table` e `column` (`schemaVersion` 2, [ADR-0006](docs/ADRs/0006-schema-v2-nos-de-dados.md))  
- Arestas: imports e calls **import-reachable**; no .NET e no TypeScript também `inherits`, `implements` e `dispatches` (interface → implementação, request → handler e method group; nunca `EXTRACTED`, [ADR-0002](docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md))  
- `cg_graph_status` traz um bloco `quality` (completo no .NET, parcial no TypeScript): taxa de `AMBIGUOUS`, bases, chamadas e usos de tipo não resolvidos por motivo, portas sem implementação, métodos sem chamada por motivo e métodos de produção sem caminho de teste ([garantias](.agents/references/contracts.md))  
- No .NET, nós `class`/`method` trazem `attributes` e `testCode`; `cg_query_graph` e `cg_get_neighbors` filtram por atributo e por código de teste  
- No .NET, `reads`/`writes` (método → propriedade, tabela ou coluna) e `maps_to` (EF Core e alias de SQL) seguem um dado; `cg_shortest_path` com `direction: "both"` reconstrói a linhagem coluna → coluna. Arestas vindas de SQL são sempre `INFERRED`  
- No .NET, `publishes`/`consumes` (método → nó `channel`, sempre `INFERRED`); filas e tabelas são pontos de fronteira, casados por nome entre os checkouts de um conjunto de grafos ([ADR-0007](docs/ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md))  
- Proveniência: `EXTRACTED` / `INFERRED` / `AMBIGUOUS`
- Perguntas estruturais → `cg_*`; ops/decisões → Nero Knowledge (`nero_*`)

Extratores `0.1.1` corrigem a confirmação indevida de chamadas homônimas.
Regenere grafos `0.1.0`: a troca de extrator/versão passa a marcar o artefato
como stale. Candidatos `AMBIGUOUS` não são callers confirmados; imports C#
ligam só arquivos que usam um tipo local (desde a 0.4.0). Limites por linguagem e navegação
classe → método → chamadas estão em [tools.md](.agents/skills/nero-code-graph/tools.md).

`dotnet-ast` 0.2.0 e `typescript-ast` 0.2.0 mudam o documento (hierarquia C#,
`new T().M()`, sobrecarga TypeScript como nó único). `dotnet-ast` 0.3.0 acrescenta
request → handler, method group, chamadas em strings interpoladas, filtro de
candidatos incompatíveis e os indicadores de qualidade ([spec 002](docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md)).
`dotnet-ast` 0.4.0 traz uma **mudança de comportamento**: `imports` C# passa a ligar um
arquivo só aos arquivos que declaram os tipos locais que ele usa (`EXTRACTED` ou
`AMBIGUOUS`), e a expansão por namespace (`INFERRED`) deixa de existir
([ADR-0005](docs/ADRs/0005-imports-dotnet-por-uso-de-tipo.md)). Também acrescenta atributos
e marca de código de teste nos nós, os filtros `attributeFilter`/`testCodeFilter` e os
indicadores de imports e de métodos sem caminho de teste ([spec 003](docs/specs/003.dotnet-atributos-e-imports-por-uso.md)).
`dotnet-ast` 0.5.0 publica o **`schemaVersion` 2** ([ADR-0006](docs/ADRs/0006-schema-v2-nos-de-dados.md)):
nós `property`, `table` e `column`; `reads`/`writes` por acesso tipado a propriedade (`EXTRACTED`/`AMBIGUOUS`)
e pelo SQL do Dapper (`INFERRED`); `maps_to` pelo EF Core (`EXTRACTED`) e por alias de SQL (`INFERRED`);
os indicadores `unresolvedPropertyAccesses` e `unparsedSql`; e `cg_shortest_path` com `direction` e
`relationFilter` ([spec 004](docs/specs/004.dotnet-dados-propriedades-e-persistencia.md)). Todo artefato v1,
dos três extratores, aparece stale até o rebuild; ids de file/class/method não mudam.
`dotnet-ast` 0.6.0 acrescenta ao v2, como tipos aditivos ([ADR-0007](docs/ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md)),
o nó `channel` e as relações `publishes`/`consumes` (sempre `INFERRED`, lista configurável de APIs do
GrupoSonda.Framework e do RabbitMQ), `boundaryName` em `channel` e `table` e o indicador `unresolvedChannels`.
O host ganha o **conjunto de grafos** (`NCG_GRAPH_SET`): `cg_list_graph_set` (com indicadores de fila sem
consumidor/produtor e tabela sem leitor), `cg_query_boundary` e `cg_shortest_path` com `acrossGraphSet`
(hops `crosses_boundary`, ids `repoKey::nodeId`, envelope por grafo). O casamento entre grafos é calculado
na consulta e nunca é gravado; o Manifest do Knowledge Repo pode listar os nomes de fronteira, sem arestas
([spec 005](docs/specs/005.mensageria-e-fronteira-entre-repositorios.md)). Todo artefato .NET anterior aparece
stale até o rebuild; TypeScript e PHP não mudam.
`typescript-ast` 0.3.0 dá ao TypeScript as garantias do .NET: chamadas resolvidas pelo checker (própria classe,
barrel, alias do `tsconfig.json` da raiz, interface, `super`), funções de topo e membros de interface como nós,
hierarquia, `dispatches` e indicadores de qualidade ([spec 006](docs/specs/006.typescript-paridade-dotnet.md)).
Artefatos de versões anteriores aparecem stale até o `cg_generate_graph`.
`dotnet-ast` 0.6.1 corrige chamadas C# depois de `#region`/`#endregion`, que saíam duplicadas ou
com o alvo errado ([spec 007](docs/specs/007.dotnet-ambiguidade-de-chamadas.md)). Regenere os grafos .NET.

`cg_query_graph` retorna páginas de até 25 nós e 25 arestas por padrão
(`limit`: 1–100). Use `payload.page.nextCursor` com a mesma pergunta para
continuar; a primeira página pode ser incompleta.

## Artefato no checkout analisado

O padrão é **não versionar** o artefato (Q8): acrescente ao `.gitignore` do checkout analisado

```gitignore
.nero-code-graph/
```

Se o time decidir versioná-lo, fixe o fim de linha do arquivo do grafo no `.gitattributes`, para evitar avisos de CRLF e diffs espúrios entre Windows e Linux:

```gitattributes
.nero-code-graph/** text eol=lf
```

## Documentação

| Doc | Path |
| --- | --- |
| Agentes (índice) | [`AGENTS.md`](AGENTS.md) |
| Runtime / env | [`.agents/references/runtime.md`](.agents/references/runtime.md) |
| Specs (com status) / ADRs | [`docs/specs/`](docs/specs/) · [`docs/ADRs/`](docs/ADRs/) |
| Testing plan (L0–L4) | [`.agents/references/runtime.md`](.agents/references/runtime.md#como-testar-l0l4) |
| Backlog | GitHub Issues · [`docs/backlog/`](docs/backlog/) |

## Próximo passo

Viewer (`#10`). Aprofundar parsers PHP/.NET além do MVP regex quando necessário.
