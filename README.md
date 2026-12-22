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

Tools: `cg_generate_graph`, `cg_graph_status`, `cg_list_graphs`, `cg_query_graph`, `cg_get_node`, `cg_get_neighbors`, `cg_shortest_path`.

Override de linguagem: `NCG_EXTRACTOR=fixture|typescript|php|dotnet`. Sem override, sinais do checkout (`package.json` / `tsconfig` / `.ts*`, `composer.json` / `.php`, `*.csproj` / `*.sln` / `.cs`).

## Escopo

- Nós: file / class / method  
- Arestas: imports e calls **import-reachable**; no .NET também `inherits`, `implements` e `dispatches` (interface → implementação, request → handler e method group; nunca `EXTRACTED`, [ADR-0002](docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md))  
- `cg_graph_status` traz um bloco `quality`: taxa de `AMBIGUOUS`, bases e chamadas não resolvidas por motivo, portas sem implementação e métodos sem chamada por motivo ([garantias](.agents/references/contracts.md))  
- Proveniência: `EXTRACTED` / `INFERRED` / `AMBIGUOUS`
- Perguntas estruturais → `cg_*`; ops/decisões → Nero Knowledge (`nero_*`)

Extratores `0.1.1` corrigem a confirmação indevida de chamadas homônimas.
Regenere grafos `0.1.0`: a troca de extrator/versão passa a marcar o artefato
como stale. Candidatos `AMBIGUOUS` não são callers confirmados; imports C#
expandidos por namespace são `INFERRED`. Limites por linguagem e navegação
classe → método → chamadas estão em [tools.md](.agents/skills/nero-code-graph/tools.md).

`dotnet-ast` 0.2.0 e `typescript-ast` 0.2.0 mudam o documento (hierarquia C#,
`new T().M()`, sobrecarga TypeScript como nó único). `dotnet-ast` 0.3.0 acrescenta
request → handler, method group, chamadas em strings interpoladas, filtro de
candidatos incompatíveis e os indicadores de qualidade ([spec 002](docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md)).
Artefatos de versões anteriores aparecem stale até o `cg_generate_graph`.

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
