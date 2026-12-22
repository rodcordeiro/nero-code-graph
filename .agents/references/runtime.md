# Runtime

| Item | Estado |
| --- | --- |
| Transport | stdio (MVP) |
| Start | `NCG_ENABLE_MUTATIONS=true NCG_BOUND_ROOT=<checkout> npm run mcp` |
| Entrypoint | `src/mcp/stdio-main.ts` |
| Host | Cursor / clientes MCP stdio |

## Env

| Var | Meaning |
| --- | --- |
| `NCG_BOUND_ROOT` | Checkout to index (default cwd) |
| `NCG_ALLOWED_ROOTS` | Allowlist, `:` / `;` separated (default = bound root) |
| `NCG_ENABLE_MUTATIONS` | `true` to allow `cg_generate_graph` (default off) |
| `NCG_REPO_KEY` | repoKey in status/list |
| `NCG_GIT_COMMIT` | Optional HEAD for stale checks (stamped on rebuild) |
| `NCG_STRICT_FRESHNESS` | `true` → queries refuse when stale unless `allowStale` |
| `NCG_GRAPH_SET` | Opcional: JSON `[{ "repoKey", "root" }]`; cada root passa pela allowlist; expõe `cg_list_graph_set` / `cg_query_boundary` (ADR-0007) |
| `NCG_KNOWLEDGE_ROOT` | Optional KR root; with `NCG_MIRROR_BLOB_ROOT` enables dual write |
| `NCG_MIRROR_BLOB_ROOT` | Opaque GraphDocument root **outside** KR (Q13) |
| `NCG_KNOWLEDGE_MANIFEST_PATH` | Relative Manifest path under KR (default `knowledge/projects/local/code-graph.manifest.json`) |
| `NCG_EXTRACTOR` | Force extractor: `fixture` \| `typescript` \| `php` \| `dotnet` (highest after fixture flag). Without override, host selects by bound-root signals (`package.json` / `tsconfig*` / `.ts*`, `composer.json` / `.php`, `*.csproj` / `*.sln` / `global.json` / `.cs`). Tie-break when scores equal: typescript > php > dotnet. Unknown values → `extractor_unknown:<id>`. |
| `NCG_USE_FIXTURE_EXTRACTOR` | `true` → FixtureExtractor (same as `NCG_EXTRACTOR=fixture`; wins over language signals) |
| `NCG_FIXTURE_GOLDEN` | Override FixtureExtractor golden path (dev) |

When knowledge mirror is enabled, rebuild dual-writes: project `.nero-code-graph/graph.json` + Manifest in KR + opaque blob under `NCG_MIRROR_BLOB_ROOT`. Manifest never contains nodes/edges/`links:`.

HTTP MCP: fora do MVP.

Artefato: `<bound>/.nero-code-graph/graph.json`.

## Como testar (L0–L4)

| Nível | O quê | Setup | Pass |
| --- | --- | --- | --- |
| **L0** | Automatizado, sempre | `npm test` + `npm run typecheck` | tudo verde |
| **L1** | Golden via MCP | `NCG_USE_FIXTURE_EXTRACTOR=true`, `NCG_BOUND_ROOT=<pack>`, `NCG_REPO_KEY=fixture.minimal` | V1 abaixo |
| **L2** | TS AST real | `NCG_BOUND_ROOT=<pack>/fixtures/ts-pilot`, sem flag de fixture | o mesmo V1 a partir das fontes reais |
| **L3** | Agente conectado (Cursor/Codex) | o mesmo stdio + env, com a skill `nero-code-graph` | generate → status → neighbors sem inventar callers; pergunta de operação vai para `nero_*` |
| **L4** | Checkout piloto | `NCG_BOUND_ROOT` = `NCG_ALLOWED_ROOTS` = checkout, `NCG_GIT_COMMIT=<sha>` | uma aresta `EXTRACTED` confere com o disco; nenhum segredo no artefato |

Todo nível MCP precisa de `NCG_ENABLE_MUTATIONS=true`.

**V1 de L1/L2:** `cg_get_neighbors` com `nodeId: "method:src/orders/OrderService.ts#PlaceOrder"`, `direction: "incoming"` e `relationFilter: ["calls"]` devolve um hop de `method:src/api/OrdersController.ts#create`, `EXTRACTED`, `evidence.line` 10.

**Inspector:** ele sobe o servidor com o próprio ambiente. Passe as variáveis como `-e` (ou no painel Environment); o `$env:` do shell costuma não chegar.

```powershell
npx @modelcontextprotocol/inspector -e NCG_ENABLE_MUTATIONS=true -e NCG_BOUND_ROOT="$PWD" -e NCG_USE_FIXTURE_EXTRACTOR=true -e NCG_REPO_KEY=fixture.minimal -- npm run start:mcp
```

**Cursor/Codex:** `command: "npx"`, `args: ["tsx", "<pack>/src/mcp/stdio-main.ts"]`, com as mesmas variáveis em `env`.

**Freshness smoke:** indexe com `NCG_GIT_COMMIT=<sha>` e reinicie com outro sha → `stale: true`. Com `NCG_STRICT_FRESHNESS=true`, a consulta sem `allowStale` devolve `graph_stale`. Depois do rebuild, `stale: false`.

**Mirror (opcional):** com `NCG_KNOWLEDGE_ROOT` + `NCG_MIRROR_BLOB_ROOT`, o Manifest tem fingerprint e `primaryLocation`, sem `nodes`/`edges`/`links:`, e o blob fica fora do KR.

| Sinal | Significado |
| --- | --- |
| `npm run mcp` parado num terminal | Esperado: o stdio espera um cliente MCP |
| `mutations_disabled` | A env não chegou ao processo **servidor** |
| Vizinhos vazios num checkout real | Id de nó errado ou limite do extrator: veja `quality.unresolvedCalls` em `cg_graph_status` e os limites por linguagem em `contracts.md` |
| Resposta só por grep com grafo fresco | Falha de roteamento: prefira `cg_*` |
