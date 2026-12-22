# CONTEXT.md — nero-code-graph

## Purpose

This pack builds a **code graph** from a project checkout. Agents use the MCP to generate, manage, and query that graph.

## Ubiquitous language

### Pack and storage

| Term | Meaning |
| --- | --- |
| **Pack** | Optional nero-core add-on (MCP + skill). Not part of Nero core schema. |
| **CodeGraph** | Core module. Loads, rebuilds, and queries the graph. |
| **GraphDocument** | Versioned graph snapshot (`schemaVersion`, nodes, edges, fingerprint). |
| **Extractor** | Adapter that reads source and returns a `GraphDocument`. |
| **GraphStore** | Adapter that reads/writes a `GraphDocument`. |
| **project_artifact** | Graph file in the analyzed checkout (default `.nero-code-graph/`). |
| **knowledge_mirror** | Optional copy under the Nero Knowledge Repo. |
| **Manifest** | Small metadata note (fingerprint, built time, primary location; optionally the graph's boundary names). Never nodes, edges, matches or `links:` (Q13). |
| **Opaque blob** | Full graph file (JSON bytes). Not a Nero operational note. **Not** committed to Knowledge Repo git (Q13). |
| **Bound root** | Allowlisted checkout root for read/rebuild. |
| **Pilot** | First real checkout used to prove “who calls X?”. |

### Graph structure

| Term | Meaning |
| --- | --- |
| **Node** | `file`, `class`, or `method` in the checkout; since `schemaVersion` 2 (ADR-0006) also the **data nodes** `property`, `table` and `column`, and (ADR-0007, additive) `channel`. Interfaces, records and structs are `class` nodes; top-level functions are `method` nodes contained by their file (ADR-0003). |
| **Property** | Node for a property declared in a local type (auto, with body or `init`), contained by its class. Id `property:path#Class.Property`. Fields are not properties. |
| **Data node** | A `property`, `table` or `column` node: what the graph follows to answer "who reads or writes this value". Only `dotnet-ast` ≥ 0.5.0 produces them. |
| **Table** | Database table or view seen in Dapper SQL or an EF `ToTable`. Id `table:NAME`, upper case, without owner; `owner` and `objectType` (`view` for `VW_*`) are optional attributes. Same name with different owners collapses (hypothesis). |
| **Column** | Database column seen in SQL or an EF `HasColumnName`, contained by its table. Id `column:TABLE.COLUMN`. The EF naming convention is never inferred. |
| **Channel** | Queue or topic a method publishes to or consumes from. Id `channel:destino/nome`, or `channel:nome` when the code gives no destination (vhost), lower case. No owning file. Only `dotnet-ast` ≥ 0.6.0 produces them. _Avoid_: queue node, topic node. |
| **Boundary point** | A node another checkout can also reference: a `channel` or a `table`. Graphs of a set meet only at boundary points. |
| **Boundary name** | Normalized name of a boundary point (`boundaryName`): `destino/nome` (lower case) for a channel, `NOME` (upper case, owner apart) for a table — the id without the `kind:` prefix. What graphs are matched by and what the Manifest may list. |
| **Graph set** | Checkouts the host queries together, declared by the operator in `NCG_GRAPH_SET` (`repoKey` + root, each in the allowlist). Each keeps its own artifact, freshness and bound root; ids in set responses are qualified `repoKey::nodeId`. Nothing derived from the set is persisted. |
| **Edge** | Directed relation between two nodes, with provenance and, when known, evidence. |
| **Provenance** | `EXTRACTED` (resolved structure), `INFERRED` (likely relation), `AMBIGUOUS` (candidate). |
| **Evidence** | File and line of the code that justifies an edge — for calls, the call site, not the declaration. |
| **Local type** | Type declared inside the bound root and resolvable to a single declaration. Anything else is **external**. _Avoid_: internal type. |
| **Unresolved reference** | A base or call target that the extractor cannot tie to a single local type. It produces no confirmed edge. |

### Relations

| Term | Meaning |
| --- | --- |
| **calls** | A method invokes another at an evidenced call site. |
| **inherits** | A class extends a local base class, or an interface extends a local interface. Direction: heir → base. _Avoid_: extends. |
| **implements** | A class declares a local interface in its base list. Direction: implementer → interface. |
| **dispatches** | Execution handed to code chosen elsewhere (DI container, mediator, external callback API): interface member → implementation, caller → request (or command) handler, registrar → method group. Never `EXTRACTED`. Direction: delivery point → executed code. _Avoid_: virtual call, binding. |
| **reads** | A method reads a property (typed receiver) or a table/column (Dapper SQL). Direction: method → data node. SQL edges are always `INFERRED`. |
| **writes** | A method writes a property (left side of an assignment, object initializer member; compound assignment is read + write) or a table/column (`INSERT`/`UPDATE`/`DELETE`/`MERGE`). Direction: method → data node. |
| **maps_to** | A class maps to a table and a property to a column (EF Core, `EXTRACTED`), or a SQL column projected by alias maps to the same-name property of the `Query<T>` type (`INFERRED`). |
| **publishes** | A method publishes to a channel (a call to a known publish API with a resolved queue name). Direction: method → channel. Always `INFERRED`. |
| **consumes** | A method registers consumption of a channel (a call to a known consume API). Direction: method → channel; a set path walks it channel → method. Always `INFERRED`. |
| **crosses_boundary** | Response-only hop between matched boundary points of two graphs of a set, with the boundary name and the match provenance: `INFERRED` (same full name) or `AMBIGUOUS` (destination or owner on one side only). Not an edge kind, never persisted, never `links:`. _Avoid_: cross-repo edge. |
| **Candidate link** | An `INFERRED` or `AMBIGUOUS` edge: plausible, but not proven by the extractor. |

### C# shapes the extractor recognizes

| Term | Meaning |
| --- | --- |
| **Base list** | Every type reference after `:` in a declaration, generics included, `where` excluded. |
| **Explicit interface implementation** | `void IFoo.M()`: counts as the implementation of `IFoo.M` only. |
| **Creation receiver** | `new T(...)` (with initializer, parentheses or generic arguments) used directly as receiver: typed as `T`. Implicit `new(...)` is not. |
| **Explicit base call** | `base.M(...)`: resolved inside the verified local class hierarchy only. |
| **Request handler** | Local type whose base list has the request as first generic argument and that declares `Handle`. |
| **Method group** | A method named without an argument list and passed as a value (argument or `+=`). _Avoid_: delegate, function pointer. |
| **Interpolation hole** | The code inside `{...}` of an interpolated string. Literal text and escaped braces are not code. |
| **Type use** | A reference to a type in code (parameter, return, field, property, variable, base list, generic argument, `new`, static receiver, `typeof`, `nameof`, cast, `is`/`as`, attribute). Since `dotnet-ast` 0.4.0, a C# `imports` edge links a file only to the files declaring the local types it uses (ADR-0005). _Avoid_: namespace import (no longer an edge). |
| **Attribute** | A `[...]` annotation on a class or method, kept on that node as `attributes` with a bare `name` (no namespace, no `Attribute` suffix), the `originalName`, and arguments whose value is kept only when literal. A method never carries its class's attributes. |
| **Test code** | Class or method marked `testCode`: its file belongs to the nearest `.csproj` that references xUnit, NUnit or MSTest, or the file has a method with a known test attribute. Unmarked nodes count as production. |

### TypeScript shapes the extractor recognizes

| Term | Meaning |
| --- | --- |
| **Command handler** | Local class that declares its own `execute` or `handle` and names the command as first generic argument of a base, or in a class decorator whose name ends in `Handler`. The TypeScript counterpart of the request handler. |
| **Method group** | A method or function referenced without a call and handed over: argument, `m.bind(...)`, callback property or JSX attribute. |
| **Declaration merging** | Interface and class (or two interfaces) with one name in one file: a single `class` node whose relations are never `EXTRACTED`. |

### Quality

| Term | Meaning |
| --- | --- |
| **Quality block** | Optional `quality` part of the graph status (`dotnet-ast` ≥ 0.6.0 fills every field; `typescript-ast` ≥ 0.3.0 those of bases, calls, ports, candidate links and methods without calls) that says how far to trust the graph: ambiguity ratio, unresolved bases, calls, type uses and property accesses by reason, unparsed SQL, unresolved channels, namespace imports no longer emitted, ports without implementation, candidate links emitted, methods without calls by reason, production methods without test path. Absent field = not measured. |
| **Unparsed SQL** | Dapper command text that produced no `reads`/`writes`: `dynamic` (concatenated, interpolated, `StringBuilder`), `unsupportedStatement` (not DML), `parseError`. Field `unparsedSql`, a known gap in lineage. |
| **Unresolved channel** | A publish/consume call whose queue name is not resolved to a literal: `configuration`, `parameter` or `expression`. No `channel` node; field `unresolvedChannels`. |
| **Set indicators** | Informational lists in the graph-set listing: queues published without consumer, consumed without publisher, tables written without reader anywhere in the set (matched points count). Not errors: the other side may be outside the set. |
| **Unresolved property access** | A property access without `reads`/`writes`: `untypedReceiver`, `externalType` (both only when a local property has that name) or `noLocalCandidate`. Field `unresolvedPropertyAccesses`; criteria are a hypothesis. |
| **Unresolved call reason** | Why a call site produced no `calls` edge: `externalType` (receiver type outside the checkout), `untypedReceiver` (receiver type unknown), `noLocalCandidate` (local type without the method), `discardedIncompatible` (every homonym failed the applicability filter). Criteria are a hypothesis; external APIs inflate `externalType`. |
| **Applicability filter** | Drops name-only candidates of an unresolved receiver whose arity, generic arguments or literal argument types cannot fit the call. |
| **Port without implementation** | Instance interface member with no outgoing `dispatches`: its adapter, if any, is outside the checkout. Field `interfaceMethodsWithoutImplementation` in `stats` and in the quality block. |
| **Entrypoint** | Method expected to have no local caller: `Main`, a method carrying a known entrypoint attribute (test, ASP.NET Core HTTP, `Task`; extensible by extractor option), or an override whose member is not in the local base chain (external base or `object`). TypeScript: a route, messaging, scheduling or event decorator, a top-level `main` or `bootstrap`, or an override of an external base. |
| **Implementation without inbound** | Method without calls that is reached through a contract the graph cannot see: explicit interface implementation, override of a local base member, or public instance method of a type with an unresolved base. |
| **Production method without test path** | Method without the `testCode` mark that no test method reaches over `calls`/`dispatches` within the configured depth. Structural reach, not execution coverage. _Avoid_: untested (not proven). |
| **Unexplained method** | Method without calls that fits no other reason: not an entrypoint, not an interface member without callers, not an implementation without inbound links. Candidate for dead code. _Avoid_: dead code (not proven). |

## Product boundary

- Structural questions → this MCP (`cg_*`).
- Operational knowledge (decisions, rules) → Nero Knowledge MCP.
- Do not turn code-graph edges into Nero `links:`.
- Integration identity, owner and agreed contract → Nero Knowledge; the code-graph only extracts and matches boundary names (hypothesis, ADR-0007).

## Decisions and specs

- ADRs: `docs/ADRs/`.
- Specs, each with a status (`pendente` or `implementado`): `docs/specs/`.
