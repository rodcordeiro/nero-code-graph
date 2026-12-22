# Routing — Nero Knowledge vs code-graph vs filesystem

When an agent working in Nero should call **which** surface.

## Routing table

| Question type | Use | Do not use |
| --- | --- | --- |
| Who calls / imports this symbol? Path A→B in code? Neighbors of a class/method? | **nero-code-graph** MCP (`cg_*`) | Nero Knowledge `find_related` / `links:` |
| Who publishes / consumes queue X? Who writes / reads table T in any repo of the set? Path from a method in repo A to a method in repo C? (graph set, `NCG_GRAPH_SET`) | **nero-code-graph** — `cg_query_boundary`, `cg_shortest_path` with `acrossGraphSet: true`, `cg_list_graph_set` (indicators: queue without consumer/publisher, table without reader) | Nero `links:` between projects; grep across checkouts |
| Who owns queue X? What message contract was agreed? Why does this integration exist? | **Nero Knowledge** MCP (`nero_*`) — integration notes may cite the **boundary name** (`destino/nome`, `NOME`) | code-graph (it only extracts and matches names) |
| What did we decide? Business rule? Troubleshooting? Project context? | **Nero Knowledge** MCP (`nero_*`) | code-graph |
| Exact file contents, edit buffer, unindexed WIP | **Filesystem** (Read/Grep) | Treating FS grep as a substitute for graph provenance |
| “Where is the graph artifact / is it stale?” | `cg_graph_status` / `cg_list_graphs` | Inventing paths |

**Freshness:** every query envelope includes `stale`. With `NCG_STRICT_FRESHNESS=true`, stale graphs return `graph_stale` unless the tool arg `allowStale: true`. Stale triggers: `NCG_GIT_COMMIT` ≠ indexed `gitCommit`, or live source fingerprint ≠ indexed `sourceFingerprint`. After source drift, call `cg_generate_graph` then re-query.

## Anti-patterns

1. **Do not** copy AST edges (`calls`, `imports`) into Nero Knowledge `links:` or `nero_link_knowledge`.
2. **Do not** answer structural “who calls X?” only with grep when the graph is indexed and fresh.
3. **Do not** treat Nero operational notes as a call graph.
4. **Do not** write GraphDocument blobs into Knowledge Repo git (Manifest only — Q13).
5. **Do not** turn a boundary match or a `crosses_boundary` hop into a Nero `links:` entry or a persisted edge: the match is computed per query and its provenance (`INFERRED`/`AMBIGUOUS`) is a candidate, not a fact about the integration.

## Weak bridge (allowed)

Cite `file:line` from code-graph evidence inside a Nero note/evidence text. That is a citation, not an AST edge in the knowledge graph.

The Manifest may list the graph's **boundary names** (`boundaryNames.channels` / `tables`) so Nero Knowledge can relate an integration note to a name — names only, never nodes, edges or matches. _Hypothesis (ADR-0007):_ Nero Knowledge owns identity and owner of each integration; if nero-core gets an integration registry, its names should follow the ADR-0007 format.

## Mixed scenarios

### A — Structure (code-graph)

Agent: “Who calls `PlaceOrder` in this checkout?”  
→ `cg_generate_graph` (if mutations on + stale/missing) → `cg_get_neighbors` / `cg_query_graph`.  
Expect `EXTRACTED` hops with `file:line`.

### B — Operation (Nero Knowledge)

Agent: “What is the active decision for dual storage of graphs?”  
→ `nero_get_project_context` / `nero_search_knowledge` on `nero-code-graph`.  
Do **not** invent edges in the GraphDocument.

### D — Integration across repos (graph set + Nero)

Agent: “Who consumes `cupom_legado_in`, and who owns that queue?”  
→ `cg_list_graph_set` (freshness, indicators) → `cg_query_boundary({ boundaryName: "cupom_legado_in" })` for publishers/consumers with qualified ids `repoKey::nodeId`.  
→ Owner, contract and rationale: `nero_search_knowledge` by the boundary name. Do **not** register the match as a link.

### C — File (filesystem)

Agent: “Show me the body of `stdio-main.ts` to fix env parsing.”  
→ Read the file. Optionally confirm callers via code-graph after the edit + rebuild.
