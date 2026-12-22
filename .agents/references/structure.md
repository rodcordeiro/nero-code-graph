# Structure

Checkout factual:

```text
nero-code-graph/
  src/contracts/     # schemaVersion 2 (lê v1); node-id: ids, repoKey::nodeId, boundaryNameOf/boundaryBaseName
  src/codegraph/     # CodeGraph + FixtureExtractor + MemoryStore + path (BFS comum)
                     # graph-set: núcleo do conjunto (casamento de fronteira, caminho entre grafos, indicadores)
  src/extractors/    # typescript-ast, php-ast, dotnet-ast
  src/store/         # ProjectArtifactStore + knowledge_mirror + allowlist
  src/mcp/           # cg_* host, resolve-extractor, stdio entry
                     # graph-set: lê NCG_GRAPH_SET e liga store/extractor por checkout (openGraphSet)
  fixtures/          # minimal, ts-pilot, php-pilot, dotnet-pilot
  tests/
  docs/
  .agents/           # skill + references
```

Start MCP: `npm run mcp` (see `.agents/references/runtime.md`).
