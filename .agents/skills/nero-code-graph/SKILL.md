---
name: nero-code-graph
description: >-
  Code-graph Pack (MCP cg_*): who-calls, who-imports, neighbors, shortest path,
  GraphDocument freshness, who publishes/consumes a queue or writes/reads a table across
  a graph set. Use for structural code questions on a bound checkout or graph set;
  complement to Nero Knowledge (ops/decisions) — never AST edges as Nero links.
---

# nero-code-graph

Optional **Pack** for nero-core. Server `nero-code-graph` exposes `cg_*` tools over a **CodeGraph**: rebuild and query a **GraphDocument** (file / class / method **Nodes**, `imports` / `calls` **Edges** with **Provenance**; in C# since `schemaVersion` 2 also property / table / column nodes with `reads` / `writes` / `maps_to`, and since `dotnet-ast` 0.6.0 `channel` nodes with `publishes` / `consumes`). With `NCG_GRAPH_SET` the host also queries a **graph set** (several checkouts, each with its own artifact and freshness) through **boundary points** (queues and tables) matched by **boundary name**.

## Complement to Nero

| Surface | Owns | Typical tools |
| --- | --- | --- |
| **This Pack** | Structure of a checkout | `cg_*` |
| **Nero Knowledge** | Ops: decisions, rules, troubleshooting, project context | `nero_*` |
| **Filesystem** | Exact file body, unindexed WIP | Read / Grep |

**Bridge:** cite `file:line` from code-graph evidence inside a Nero note. Keep AST edges out of Nero `links:` / `nero_link_knowledge`. Optional **knowledge_mirror** writes a **Manifest** only into the Knowledge Repo; the **opaque blob** stays out of Knowledge Repo git.

When both skills apply: run structural queries here first; register operational conclusions with `$nero`.

## Process

### 1. Classify

Completion: one surface chosen.

- “Who calls / imports X?”, path A→B, neighbors of a symbol → **this Pack**
- Decision, rule, playbook, project inventory → **Nero Knowledge** (`$nero`)
- Show / edit this file’s body → **Filesystem**

### 2. Ready the graph

Completion: `cg_graph_status` shows `exists: true` and acceptable `stale`.

1. Call `cg_graph_status` (or `cg_list_graphs`).
2. If missing or stale and mutations are enabled → `cg_generate_graph`.
3. If `mutations_disabled` → tell the human to start the MCP with `NCG_ENABLE_MUTATIONS=true` (and a correct `NCG_BOUND_ROOT`).
4. Under strict freshness, pass `allowStale: true` only when a stale read is intentional; otherwise rebuild.

### 3. Query

Completion: response has envelope + payload; prefer **EXTRACTED** hops with `file:line`.

| Need | Tool |
| --- | --- |
| Keyword / “who calls …” phrasing | `cg_query_graph` |
| 1-hop callers/callees/imports | `cg_get_neighbors` |
| Node by id (`kind:path#symbol`) | `cg_get_node` |
| Directed path between two ids | `cg_shortest_path` |
| Who reads / writes a property, table or column; column-to-column lineage (C#) | `cg_get_neighbors` with `relationFilter: ["reads", "writes", "maps_to"]`; `cg_shortest_path` with `direction: "both"` and the same filter |
| Who publishes / consumes a queue in this checkout (C#) | `cg_get_neighbors` on `channel:destino/nome` (or `channel:nome`), `direction: "incoming"`, `relationFilter: ["publishes", "consumes"]` |
| Both sides of a queue or table across repos | `cg_query_boundary` (graph set); queues/tables without the other side: `cg_list_graph_set` → `indicators` |
| Flow from a method in repo A to a method in repo C | `cg_shortest_path` with `acrossGraphSet: true` and qualified ids `repoKey::nodeId` |
| Nodes with / without an attribute; production-only or test-only (C#) | `attributeFilter` / `testCodeFilter` on `cg_query_graph` / `cg_get_neighbors` |

Node ids: `method:src/orders/OrderService.ts#PlaceOrder` (see contracts in the Pack checkout).

### 4. Trust the envelope

Completion: every answer accounts for `stale`, `sourceFingerprint` / `gitCommit`, `backend`, and edge **Provenance**.

- Treat **EXTRACTED** as citable structure. Every SQL-derived edge is `INFERRED`: a candidate, not proof. So is every `publishes` / `consumes`.
- A `crosses_boundary` hop is a name match computed per query: `INFERRED` (same full name) or `AMBIGUOUS` (queue destination or table owner on one side only). In a graph set, check every envelope (one per `repoKey`).
- After edits to the checkout, rebuild before treating callers as current.

### 5. Hand off to Nero (optional)

Completion: operational note cites evidence; no AST edges copied into knowledge links.

Queue/table owner, agreed message contract and why an integration exists belong to Nero Knowledge; cite the boundary name there, never the match as a link.

## Tool card

Full args and env: [tools.md](tools.md). Pack checkout pointers: `CONTEXT.md`, `.agents/references/routing.md`, `.agents/references/runtime.md` (incl. testing L0–L4), `.agents/references/contracts.md` (provenance guarantees).
