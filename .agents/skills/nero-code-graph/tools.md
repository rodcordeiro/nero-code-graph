# cg_* tools and runtime

Disclosed from [SKILL.md](SKILL.md). Single source for tool shapes and env.

## Tools

| Tool | Role | Mutation |
| --- | --- | --- |
| `cg_generate_graph` | Rebuild **GraphDocument** via **Extractor** → **GraphStore** | Yes — needs `NCG_ENABLE_MUTATIONS=true` |
| `cg_graph_status` | exists, fingerprint, counts, `stale`, backend, `quality` block | No |
| `cg_list_graphs` | Known graphs for this process | No |
| `cg_query_graph` | Keyword / NL-ish question → matched nodes + related hops (optional `relationFilter` on hops, `attributeFilter`, `testCodeFilter`) | No |
| `cg_get_node` | One **Node** by id | No |
| `cg_get_neighbors` | 1-hop **Edges** (`direction`, `relationFilter`, `provenanceFilter`, `attributeFilter`, `testCodeFilter`) | No |
| `cg_shortest_path` | Shortest path `sourceId` → `targetId`; `direction` `outgoing` (default, directed) or `both` (walks edges in either sense, hops keep the stored `from`/`to`), optional `relationFilter`; `acrossGraphSet: true` walks the graph set (qualified ids `repoKey::nodeId`, `crosses_boundary` hops at matched queues/tables, `consumes`/`reads` walked point → method) | No |
| `cg_list_graph_set` | Only with `NCG_GRAPH_SET`: `{ graphs: [{ repoKey, exists, stale, sourceFingerprint, extractorId, extractorVersion, schemaVersion }], indicators }` | No |
| `cg_query_boundary` | Only with `NCG_GRAPH_SET`: `{ boundaryName, allowStale? }` → points and `publishes`/`consumes`/`reads`/`writes` hops in every graph, qualified ids, one envelope per graph | No |

Shared query arg: `allowStale` (boolean). Required when `NCG_STRICT_FRESHNESS=true` and the graph is stale.

### Keyword query pages

`cg_query_graph({ question, limit?, cursor?, allowStale? })` returns at most
`limit` entries in each of `payload.hops` and `payload.matchedNodeIds` (default
25; integer 1–100). `payload.page` includes the applied `limit`,
`totalMatchedNodes`, `totalHops`, and `truncated`.

If `page.nextCursor` is present, repeat the **exact same question** with that
cursor until `truncated` is false. Nodes and hops advance independently; after
one array is exhausted, later pages may contain entries only in the other. Hop
endpoints need not be among the matched nodes of that page. Do not interpret the
first page as a complete list of callers.

```text
cg_query_graph({ question: "PlaceOrder", limit: 10 })
cg_query_graph({ question: "PlaceOrder", limit: 10, cursor: "<page.nextCursor>" })
```

Cursors are opaque and tied to the query and indexed artifact. Rebuilds or graph
changes invalidate continuation: restart from the first page on
`invalid_query_cursor`. The schemaVersion and envelope are unchanged; large
responses are now paginated even when `limit` is omitted.

### Neighbors filters

- `direction`: `outgoing` \| `incoming` \| `both`
- `relationFilter`: `imports` \| `imports_from` \| `calls` \| `contains` \| `method` \| `inherits` \| `implements` \| `dispatches` \| `reads` \| `writes` \| `maps_to`
- `provenanceFilter`: `EXTRACTED` \| `INFERRED` \| `AMBIGUOUS`
- `attributeFilter` (also on `cg_query_graph`): `{ name, present?, argument? }[]`, all conditions
  must hold. `name` is normalized (`SwaggerOperationAttribute` = `SwaggerOperation`);
  `present: false` asks for absence; `argument` requires that named argument. Only `class`/`method`
  nodes match, absence included. Applies to the neighbor node (`cg_get_neighbors`) or to the
  matched nodes (`cg_query_graph`).
- `testCodeFilter` (also on `cg_query_graph`): `production` \| `test` \| `both` (default). Nodes
  without the `testCode` mark count as production; a hop passes only if both ends pass.
- `relationFilter` (also on `cg_query_graph`): keeps only hops of those edge kinds; `matchedNodeIds`
  is unaffected and the cursor is tied to the filter. Without it, every hop as before.
- Empty `question` on `cg_query_graph` with `attributeFilter` or `testCodeFilter` `production`/`test`:
  every `class`/`method` is a candidate and the filters select. Without a filter it matches nothing.

```text
// Actions of a controller without [SwaggerOperation]
cg_query_graph({ question: "OrdersController", attributeFilter: [{ name: "SwaggerOperation", present: false }] })
// Every method with [Task]
cg_query_graph({ question: "", attributeFilter: [{ name: "Task" }] })
// Who calls X outside tests
cg_get_neighbors({ nodeId: "<method id>", direction: "incoming", relationFilter: ["calls"], testCodeFilter: "production" })
```

### Typical who-calls

```text
cg_get_neighbors({
  nodeId: "method:src/orders/OrderService.ts#PlaceOrder",
  direction: "incoming",
  relationFilter: ["calls"]
})
```

Inspect each hop's provenance and `evidence.file` / `evidence.line`.
`EXTRACTED` is a resolved structural relation; `INFERRED` is a likely relation;
`AMBIGUOUS` is a candidate, not a confirmed caller. Do not promote a candidate
to a confirmed impact merely because it is the only returned candidate.

### Classes and method calls

`calls` edges join method nodes. A class query with `relationFilter: ["calls"]`
does not aggregate the calls of its methods. First get the class's outgoing
`method` edges, then query the resulting method IDs with the `calls` filter.
Class neighbors without that filter can include these structural membership edges.

### Hierarchy and dispatch (C#, and TypeScript since `typescript-ast` 0.3.0)

- `inherits` (heir → base, interface → extended interface) and `implements`
  (class → interface) are `EXTRACTED` when the base resolves to one local type.
- `dispatches` is never `EXTRACTED`. It covers three cases:
  - interface method → each local implementation, always `INFERRED` (the DI
    container's choice is not known);
  - caller → `Handle` of the local handler of the request it passes as an argument
    (`Send`, `SendAsync`, a base wrapper, a service-locator `var`: any receiver).
    `INFERRED` with one handler, `AMBIGUOUS` with several. A handler is a local type
    whose base list has the request as first generic argument and that declares `Handle`;
  - method passing a method group (`ConsumeAsync(queue, Process)`, `this.M`, typed
    `obj.M`, static `Type.M`, `event += Handler`) → the referenced method. `INFERRED`
    with one target, `AMBIGUOUS` with overloads (TypeScript overloads are one node). Locals, parameters, fields, properties,
    `nameof` and untyped receivers produce nothing.
- TypeScript handlers declare their own `execute` or `handle`, and may name the command in a class
  decorator ending in `Handler` (`@CommandHandler(Cmd)`). Interface links need an explicit `implements`.
- To find the adapters behind a port: `cg_get_neighbors({ nodeId: <interface method>,
  direction: "outgoing", relationFilter: ["dispatches"] })`. `cg_shortest_path` crosses
  `dispatches`, so a path from a controller or task to a concrete repository can contain
  inferred hops. Report them as candidates, not as proof of what runs.
- Column-to-column lineage (spec 004): `reads`/`writes` point from the method to the
  property, so use `cg_shortest_path({ sourceId: <column>, targetId: <column>,
  direction: "both", relationFilter: ["maps_to", "reads", "writes"] })`. Read each hop's
  `from`/`to` for the real edge sense.
- `provenanceFilter: ["EXTRACTED"]` drops every `dispatches` link and keeps hierarchy
  plus confirmed calls (including `new T().M()` and calls inside interpolated strings).

### Imports, attributes and test code (C#, `dotnet-ast` >= 0.4.0)

- **Behavior change in 0.4.0:** a C# `imports` edge now means "this file uses a type declared
  in that file" (ADR-0005). `EXTRACTED` when the name resolves to one local type, `AMBIGUOUS`
  with several; one edge per file pair, evidence on the first use. Namespace expansion
  (`INFERRED`) is no longer emitted: an unused `using`, an external type, a use in the same file
  or an alias produce no edge. "Who imports X" = the files that actually use X.
- Uses: parameter, return, property, field, variable, base list, generic argument, `new`,
  static receiver, `typeof`, `nameof`, cast, `is`/`as`, attribute. Not collected: generic
  arguments of a call (`M<T>()`) and `where` constraints.
- `class`/`method` nodes may carry `attributes: { name, originalName, arguments: { name?, kind,
  value? }[] }[]` (`kind`: `string`, `number`, `boolean`, `nameof`, `typeof`, `expression`;
  `expression` has no value). A method never carries its class's attributes: read the class
  node too (e.g. authorization on the controller).
- `testCode: true` marks test classes/methods: the nearest `.csproj` references xUnit, NUnit or
  MSTest via `PackageReference`, or a method in the file has a known test attribute.
- `methodsWithoutCalls.entrypoint` also counts methods with HTTP attributes (`HttpGet`...,
  `Route`) or `[Task]` on the method itself.

### Data: properties, tables and columns (C#, `dotnet-ast` >= 0.5.0, `schemaVersion` 2)

- New node kinds: `property` (`property:path#Class.Prop`, contained by the class, optional
  `declaredType`), `table` (`table:NAME`, upper case, no owner; optional `owner`, `objectType: "view"`
  for `VW_*`) and `column` (`column:TABLE.COL`, contained by the table; optional `columnType`).
  Ids of `file`/`class`/`method` did not change.
- `reads` / `writes` method → property: `EXTRACTED` with a typed local receiver and one target,
  `AMBIGUOUS` (at most one candidate) for an untyped receiver, nothing for an external type.
  Casts type the receiver: `((T)x).P`, `(x as T).P`, `var y = (T)x; y.P` → `EXTRACTED` for a single
  local `T`, nothing (counted `externalType`) for an external `T`; `(T)x` is never a read of a property named `T`.
  Object initializer members are writes; `+=`/`??=` are read + write; lambda accesses belong to
  the containing method.
- `reads` / `writes` method → table/column from Dapper SQL (literal, verbatim, raw, or a local
  constant — also `Consts.Sql` of another local class — resolved to a literal): **always `INFERRED`**. `maps_to` column → property from a SQL
  alias projected into a local `Query<T>`: `INFERRED` (case-insensitive name match).
- `maps_to` class → table (`ToTable`) and property → column (`HasColumnName`) from EF Core
  configurations: `EXTRACTED` only with one local type and a literal name (a local constant resolved
  to a literal counts); no convention columns. The EF `contains` table → column replaces the SQL one.
- `provenanceFilter: ["EXTRACTED"]` drops every SQL edge: typed property accesses and EF mappings stay.
- Dynamic SQL (concatenated, interpolated, `StringBuilder`) produces no edge; see `unparsedSql`.

```text
// Who writes a property
cg_get_neighbors({ nodeId: "property:src/Domain/CupomPagamento.cs#CupomPagamento.Bin", direction: "incoming", relationFilter: ["writes"] })
// Who touches a column (SQL candidates + EF mapping)
cg_get_neighbors({ nodeId: "column:CUPOM_ITEM.COD_CASADINHA_BIN", direction: "incoming", relationFilter: ["reads", "writes", "maps_to"] })
```

Full parser rules and hypotheses: `.agents/references/contracts.md` (section "Dados").

### Messaging and boundary points (C#, `dotnet-ast` >= 0.6.0)

- `channel` node (queue/topic): id `channel:destino/nome`, or `channel:nome` when the code gives no
  destination (vhost), lower case; `boundaryName` = id without `channel:`. No owning file; `location`
  is the first evidence. `table` nodes carry `boundaryName` = `NOME` (upper case, owner apart).
- `publishes` / `consumes` method → `channel`: **always `INFERRED`**, evidence at the call line.
  Recognized by method name on a receiver call: `PublishAsync`, `PublishBatchAsync`, `ConsumeAsync`,
  `ConsumeBatchAsync` (GrupoSonda.Framework), `BasicPublish[Async]` (routing key), `BasicConsume[Async]`.
- Queue name: literal or local constant (also `Consts.Queue` of another local class) resolved to a
  literal; destination from `ForVHost(...)` read the same way. Otherwise no node, counted in
  `unresolvedChannels` (`configuration`, `parameter`, `expression`).
- The consumer's method-group callback is reached through `dispatches` (spec 002 slice 8).

```text
// Who publishes / consumes a queue in this checkout
cg_get_neighbors({ nodeId: "channel:intranet/cupom_legado_in", direction: "incoming", relationFilter: ["publishes", "consumes"] })
```

### Graph set (`NCG_GRAPH_SET`, ADR-0007)

The operator declares `[{ "repoKey": "...", "root": "..." }]`; every root goes through the allowlist.
Each checkout keeps its own artifact and freshness (rebuild each one in its own session or with
`cg_generate_graph`). Responses carry `repoKey` and relative evidence only, never a root path.

- Ids are qualified `repoKey::nodeId`; one envelope per graph (`repoKey`, `exists`, `stale`, extractor).
- **Match** of boundary points between graphs (computed per query, never persisted, never `links:`):
  same full name → `INFERRED`; queue destination or table owner on one side only → `AMBIGUOUS`;
  different explicit owners → no match. Case-insensitive.
- `cg_query_boundary`: point provenance follows the same match (a point that matches another graph's
  point as `AMBIGUOUS` is `AMBIGUOUS`).
- `cg_shortest_path` + `acrossGraphSet: true`: `crosses_boundary` hops (`boundaryName`, provenance);
  with `direction: "outgoing"`, `consumes`/`reads` are walked point → method (data flow). Never two
  crossings in a row: after a `crosses_boundary` the next hop is local, so points that do not match each
  other (different vhosts or owners) never connect through a third one without destination/owner.
  `node_not_found` when the source or target does not exist (even when equal).
- `cg_list_graph_set` → `indicators` (information, not errors — the other side may be outside the set):
  `publishedWithoutConsumer`, `consumedWithoutPublisher`, `writtenWithoutReader`, each `{ id, boundaryName }`.
- Strict freshness refuses the set: `graph_missing` + `missingRepoKeys` when any graph has no artifact
  (checked first), `graph_stale` + `staleRepoKeys` when any is stale. `allowStale` lets both through
  (missing graphs are skipped with `exists: false`). The listing never refuses.

```text
cg_query_boundary({ boundaryName: "ZPOS_ITEM" })
cg_shortest_path({ sourceId: "cupom::method:src/Carga.cs#Publicar", targetId: "legado::method:src/Json.cs#Montar", acrossGraphSet: true })
```

### Quality block (`cg_graph_status`)

`quality` appears once a graph exists. Read it before trusting "no callers":

- `ambiguousCallPercent` (`ambiguousCalls` / `callEdges`): high values mean read the code.
- `unresolvedBases`: base references outside the checkout or not resolvable.
- `unresolvedCalls.{externalType, untypedReceiver, noLocalCandidate, discardedIncompatible}`:
  call sites without a `calls` edge. External APIs inflate `externalType`; extractor gaps
  show up mostly in `untypedReceiver`.
- `interfaceMethodsWithoutImplementation` (`count` + up to 10 `sampleIds`): ports without
  implementation, whose adapter is outside the checkout. Same field in `stats` and `quality`.
- `dispatchLinks`: how much of the graph depends on candidate links.
- `methodsWithoutCalls.{entrypoint, interfaceMemberWithoutCallers, implementationWithoutInbound,
  unexplained}`: each with `count` and up to 10 `sampleIds`. Only `unexplained` is a dead-code
  candidate, and even that is not proven.
- `namespaceImportsSkipped` (C# >= 0.4.0): file pairs the old namespace expansion would have linked.
- `unresolvedTypeUses.{externalType, ambiguous, blockedByAlias, blockedConservatively}`: type-use
  occurrences without an `EXTRACTED` import (approximate counts; `blockedByAlias` = `using` alias,
  `blockedConservatively` = multiple namespaces per file, conditional directives).
- `productionMethodsWithoutTestPath` (`count`, `depth`, up to 10 `sampleIds`): production methods
  no test method reaches over `calls`/`dispatches` within `depth` hops. Structural reach, not
  execution coverage.
- `unresolvedPropertyAccesses.{untypedReceiver, externalType, noLocalCandidate}` (C# >= 0.5.0):
  property accesses without `reads`/`writes`, each with `count` and up to 10 accessing method ids.
  Only counted when a local property with that name exists (except `noLocalCandidate`).
- `unparsedSql.{dynamic, unsupportedStatement, parseError}` (C# >= 0.5.0): Dapper command texts
  without edges, each with `count` and up to 10 calling method ids. High `dynamic` = lineage gaps.
- `unresolvedChannels.{configuration, parameter, expression}` (C# >= 0.6.0): publish/consume calls
  without a `channel` node, each with `count` and up to 10 calling method ids. High `configuration` =
  queue names from appsettings; the map is missing those producers/consumers. The reason comes from
  the declared/assigned type (`IConfiguration`, `IOptions<T>` and `o.Value` → `configuration`; field
  assigned from a constructor parameter → `parameter`), the identifier name only when no type is known.

An absent field was not measured. `typescript-ast` >= 0.3.0 fills `unresolvedBases`, `unresolvedCalls`,
`interfaceMethodsWithoutImplementation`, `dispatchLinks` and `methodsWithoutCalls` (accessors left out);
PHP fills none.
The reason criteria are hypotheses; see `.agents/references/contracts.md`.

### Extractor resolution limits and upgrades

Rebuild artifacts created by older extractor versions or `schemaVersion` 1 (current: `dotnet-ast`
0.6.0, `typescript-ast` 0.3.0, `php-ast` 0.1.1, `schemaVersion` 2). Extractor ID/version drift marks the artifact stale even when the
consumer's source fingerprint is unchanged. Strict freshness refuses it until
rebuild (unless `allowStale` is explicitly requested).

- C#: immediate class/interface members become methods, including implicit-private,
  abstract and expression-bodied members. Lambdas, delegates and local functions
  do not become method nodes; their calls belong to the containing method.
  Calls inside interpolation holes (regular, verbatim, raw) are regular calls.
- C#: supported receiver sources include declared fields/parameters/locals,
  `var x = new T()` / `new T { }`, `new T(...).M()` directly on the created object,
  `GetRequiredService<T>()` and known method return types.
  `Task<T>` / `ValueTask<T>` returns unwrap only when the initializer uses `await`.
  Interfaces are explicit destinations; implementations are reachable only through
  `INFERRED` `dispatches`, never from DI configuration. File imports come from type uses, not namespace expansion (>= 0.4.0).
- C#: this remains a lightweight structural scan, not Roslyn. Aliases, nested or multi-file `partial` hierarchies,
  extension methods, complex expression chains and multiple namespaces per file
  do not have full semantic resolution. Unresolved receiver calls produce
  `AMBIGUOUS` reachable candidates, filtered by arity, explicit generic arguments and
  literal argument types, or are omitted. Canonical v1 IDs still collapse
  same-name methods within a file; such destination collisions stay ambiguous.
- TypeScript: an overloaded method (signatures + implementation) is one node.
  The compiler's checker resolves targets through barrels, tsconfig aliases, interfaces,
  `super` and return types; unresolved receivers use ambiguous import-reachable candidates.
  `inherits`, `implements` and `dispatches` (interface -> implementation, command -> handler,
  method group) follow the C# guarantees. Top-level functions are method nodes.
- TypeScript: only the root `tsconfig.json` and its `extends` chain inside the bound root are read
  (no `references`, no nested tsconfig). Members with string/computed names, functions inside a
  `namespace` and object-literal methods have no node. Calls in constructors and at module level
  have no caller, so no edge.
- PHP: simple typed properties and explicit static class receivers can resolve;
  unsupported/dynamic receivers use ambiguous include-reachable candidates.

Freshness records the sources and extractor, not completeness of language coverage.

## Storage

| Mode | What |
| --- | --- |
| **project_artifact** (default) | `<bound>/.nero-code-graph/graph.json` |
| **knowledge_mirror** (optional dual-write) | **Manifest** under `NCG_KNOWLEDGE_ROOT` (optional `boundaryNames: { channels, tables }`, names only); **opaque blob** under `NCG_MIRROR_BLOB_ROOT` (outside KR) |

## Env (MCP process)

| Var | Meaning |
| --- | --- |
| `NCG_BOUND_ROOT` | Checkout to index |
| `NCG_ALLOWED_ROOTS` | Allowlist (`:` / `;`) |
| `NCG_ENABLE_MUTATIONS` | Allow `cg_generate_graph` |
| `NCG_REPO_KEY` | repoKey in status/list |
| `NCG_GIT_COMMIT` | HEAD stamped on rebuild; drift → `stale` |
| `NCG_STRICT_FRESHNESS` | Refuse stale queries unless `allowStale` |
| `NCG_GRAPH_SET` | Optional graph-set JSON `[{ "repoKey", "root" }]` → `cg_list_graph_set`, `cg_query_boundary` (ADR-0007) |
| `NCG_KNOWLEDGE_ROOT` + `NCG_MIRROR_BLOB_ROOT` | Enable dual-write mirror |
| `NCG_KNOWLEDGE_MANIFEST_PATH` | Manifest path under KR |
| `NCG_EXTRACTOR` | Force: `fixture` \| `typescript` \| `php` \| `dotnet`. Else host picks from bound-root signals (TS / PHP / .NET manifests + extensions). Tie-break: typescript > php > dotnet |
| `NCG_USE_FIXTURE_EXTRACTOR` | Dev: golden fixture (`true` same as `NCG_EXTRACTOR=fixture`) |
| `NCG_FIXTURE_GOLDEN` | Override FixtureExtractor golden path |

Start (Pack checkout): `NCG_ENABLE_MUTATIONS=true NCG_BOUND_ROOT=<checkout> npm run mcp`

Smoke: generate → status → neighbors on a known method id.

## Error shapes

| Signal | Meaning |
| --- | --- |
| `mutations_disabled` | Generate refused — enable mutations |
| `graph_not_indexed` | No artifact yet — generate |
| `graph_stale` | Strict freshness and stale — rebuild or `allowStale` |
| `node_not_found` / `path_not_found` | Id or path missing in current **GraphDocument** |
| `invalid_query_limit` | Core query limit outside integer 1–100; MCP also validates the argument |
| `invalid_query_cursor` | Malformed cursor, different question, or changed/rebuilt artifact; restart query |
| `extractor_unknown:<id>` | `NCG_EXTRACTOR` set to an unsupported value |
| `graph_set_not_configured` | Graph-set tool or `acrossGraphSet` without `NCG_GRAPH_SET` |
| `graph_stale` + `staleRepoKeys` | Graph set under strict freshness: those graphs are stale — rebuild or `allowStale` |
| `graph_missing` + `missingRepoKeys` | Graph set under strict freshness: those graphs have no artifact — generate, or `allowStale` to skip them |
