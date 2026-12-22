/**
 * GraphDocument and related contracts. schemaVersion 2 adds data nodes (spec 004, ADR-0006) and,
 * additively, `channel` + `publishes`/`consumes` (spec 005, ADR-0007).
 */

/** Version every extractor emits. */
export const GRAPH_SCHEMA_VERSION = 2 as const;

/**
 * Versions the `CodeGraph` reads (status, freshness). A stored document whose version differs
 * from `GRAPH_SCHEMA_VERSION` is stale until rebuilt (ADR-0006).
 */
export type GraphSchemaVersion = 1 | typeof GRAPH_SCHEMA_VERSION;

/**
 * `property`, `table` and `column` exist from schemaVersion 2 on (ADR-0006); `channel` (queue or
 * topic) is an additive v2 kind (ADR-0007). `table`/`column`/`channel` ids have no owning file
 * (`table:NOME`, `column:TABELA.COLUNA`, `channel:destino/nome`).
 */
export type NodeKind = "file" | "class" | "method" | "property" | "table" | "column" | "channel";

export type EdgeKind =
  | "imports"
  | "imports_from"
  | "calls"
  | "contains"
  | "method"
  /** Heir → local base class, or interface → extended local interface. */
  | "inherits"
  /** Class → local interface in its base list. */
  | "implements"
  /** Delivery point → code chosen elsewhere (DI, mediator, callback). Never `EXTRACTED` (ADR-0002). */
  | "dispatches"
  /** Method → property, table or column it reads (schemaVersion 2). */
  | "reads"
  /** Method → property, table or column it writes (schemaVersion 2). */
  | "writes"
  /** Class → table; property → column (schemaVersion 2). */
  | "maps_to"
  /** Method → `channel` it publishes to. Always `INFERRED` (ADR-0007). */
  | "publishes"
  /** Method → `channel` it consumes from. Always `INFERRED` (ADR-0007). */
  | "consumes";

/**
 * Kind of a response hop: a stored edge kind, or `crosses_boundary` for the passage between two
 * graphs of a graph set through matching boundary names. `crosses_boundary` is computed at query
 * time and never persisted in a `GraphEdge` or in `links:` (ADR-0007, Q13).
 */
export type HopKind = EdgeKind | "crosses_boundary";

export type Provenance = "EXTRACTED" | "INFERRED" | "AMBIGUOUS";

export type StorageMode = "project_artifact" | "knowledge_mirror";

export type SourceLocation = {
  /** Path relative to bound root; forward slashes only. */
  file: string;
  line: number;
  endLine?: number;
};

/**
 * Argument of a declared attribute (spec 003). `name` is set for named arguments
 * (`Summary = "..."`, `name: ...`). `value` is present only for literals: the string content,
 * the number, the boolean, or the operand as written for `nameof(X)` / `typeof(T)`.
 * Any other expression is `kind: "expression"` without a value.
 */
export type AttributeArgument = {
  name?: string;
  kind: "string" | "number" | "boolean" | "nameof" | "typeof" | "expression";
  value?: string | number | boolean;
};

/** Attribute declared on a class or method (spec 003). Optional node field, schemaVersion 1. */
export type NodeAttribute = {
  /** Bare name: no namespace, no `Attribute` suffix (`HttpGet`). */
  name: string;
  /** Name as written in source (`Mvc.HttpGetAttribute`). */
  originalName: string;
  arguments: AttributeArgument[];
};

export type GraphNode = {
  /** `kind:relative/path#symbol` — stable across rebuilds if symbol unchanged. */
  id: string;
  kind: NodeKind;
  name: string;
  location: SourceLocation;
  language?: string;
  /**
   * `class`/`method` only, emitted only when `true`: the node is test code (spec 003). Absent means
   * production or not measured by the extractor.
   */
  testCode?: boolean;
  /**
   * Attributes declared on this `class`/`method` only (a method never carries its class's
   * attributes). Absent when none. Additive: consumers ignore unknown fields.
   */
  attributes?: NodeAttribute[];
  /** `table` only: database owner/schema as written, when known. Not part of the id (ADR-0006). */
  owner?: string;
  /** `table` only: whether the object is a table or a view, when known. */
  objectType?: "table" | "view";
  /** `column` only: database type as written in a literal EF Core `HasColumnType` (`NUMBER(10)`), when known. */
  columnType?: string;
  /** `property` only: declared type as written in source, whitespace removed (`List<Item>`, `int?`). */
  declaredType?: string;
  /**
   * `channel`/`table` only: boundary name matched across the graphs of a graph set — the id
   * without the `kind:` prefix (`destino/nome` lower case; `NOME` upper case, owner apart). ADR-0007.
   */
  boundaryName?: string;
};

export type GraphEdge = {
  from: string;
  to: string;
  kind: EdgeKind;
  provenance: Provenance;
  confidence?: number;
  evidence?: SourceLocation;
};

export type GraphDocument = {
  schemaVersion: GraphSchemaVersion;
  target: {
    repoKey: string;
    /** Logical root id; not an absolute machine path. */
    rootLabel: string;
  };
  builtAt: string;
  sourceFingerprint: string;
  gitCommit?: string;
  extractorId: string;
  extractorVersion: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats?: GraphStats;
};

/** Why a call site produced no `calls` edge (spec 002). */
export type UnresolvedCallReason =
  | "untypedReceiver"
  | "externalType"
  | "noLocalCandidate"
  | "discardedIncompatible";

/**
 * Why a .NET type use produced no `imports` edge (spec 003). Uses resolving to the own file emit
 * nothing and are not counted. `blockedByAlias`: the using file has a `using` alias (or
 * `using static`); `blockedConservatively`: the using file, or the file of a hit, is outside the
 * supported layout (several namespaces, conditional directives).
 */
export type UnresolvedTypeUseReason = "externalType" | "ambiguous" | "blockedByAlias" | "blockedConservatively";

/**
 * Why Dapper SQL produced no edge (spec 004): built at run time (concatenation with non-literals,
 * interpolation, `StringBuilder`), not a DML statement (procedure name, DDL), or not closed by the
 * tolerant parser.
 */
export type UnparsedSqlReason = "dynamic" | "unsupportedStatement" | "parseError";

/**
 * Why a .NET property access produced no `reads`/`writes` edge (spec 004).
 * `untypedReceiver`: receiver without known type (`dynamic`, `var` from an external call, a call
 * result) and several local properties with that name; `externalType`: receiver type outside the
 * checkout (or a local type whose base is external) while a local homonym exists; `noLocalCandidate`:
 * receiver type local but no property, field or method with that name in it or its local bases.
 * Accesses with no local homonym and a non-local receiver are not property accesses of the checkout
 * and are not counted.
 */
export type UnresolvedPropertyAccessReason = "untypedReceiver" | "externalType" | "noLocalCandidate";

/**
 * Why a publish/consume call produced no `channel` (spec 005): name read from run-time configuration
 * (`IConfiguration`, appsettings, options), from a parameter of the calling method, or from any other
 * expression the extractor does not resolve to a literal.
 */
export type UnresolvedChannelReason = "configuration" | "parameter" | "expression";

/** Why a method has no incoming `calls`/`dispatches` (spec 002). */
export type MethodWithoutCallsReason =
  | "entrypoint"
  | "interfaceMemberWithoutCallers"
  | "implementationWithoutInbound"
  | "unexplained";

/** Maximum example ids kept in a `SampledCount`. */
export const SAMPLE_LIMIT = 10;

/** A count with up to `SAMPLE_LIMIT` example node ids (sorted). */
export type SampledCount = {
  count: number;
  /** Up to `SAMPLE_LIMIT` method node ids. */
  sampleIds: string[];
};

/**
 * Document statistics. `nodeCount`/`edgeCount` are recomputed by `CodeGraph.rebuild`;
 * every other field is optional and produced only by the extractor (absent = not measured).
 */
export type GraphStats = {
  nodeCount: number;
  edgeCount: number;
  /** Base-list references that do not resolve to a single local type. */
  unresolvedBases?: number;
  unresolvedCalls?: Record<UnresolvedCallReason, number>;
  /** File pairs the former namespace expansion would have linked with `imports` `INFERRED` (spec 003). */
  namespaceImportsSkipped?: number;
  /** Type-use occurrences with no `EXTRACTED` import, by reason (`ambiguous` uses still emit `AMBIGUOUS`). */
  unresolvedTypeUses?: Record<UnresolvedTypeUseReason, number>;
  /** `dispatches` links emitted (interface → impl, request → handler, method group). */
  dispatchLinks?: number;
  methodsWithoutCalls?: Record<MethodWithoutCallsReason, SampledCount>;
  /**
   * Port without implementation: instance interface members with no outgoing `dispatches` (no
   * local implementation found), including interfaces with no local relation at all (adapter
   * outside the checkout).
   */
  interfaceMethodsWithoutImplementation?: SampledCount;
  /** Property accesses with no `reads`/`writes` edge, by reason; sample ids are accessing methods (spec 004). */
  unresolvedPropertyAccesses?: Record<UnresolvedPropertyAccessReason, SampledCount>;
  /**
   * Production methods (no `testCode` mark) that no test method reaches over `calls`/`dispatches`
   * within `depth` hops (spec 003, stories 20-21). Structural reach, not execution coverage.
   */
  productionMethodsWithoutTestPath?: SampledCount & {
    /** Maximum BFS depth used (hops from a test method). */
    depth: number;
  };
  /** Dapper SQL command arguments with no `reads`/`writes` edge, by reason; sample ids are calling methods. */
  unparsedSql?: Record<UnparsedSqlReason, SampledCount>;
  /** Publish/consume calls with no `channel`, by reason; sample ids are calling methods (spec 005). */
  unresolvedChannels?: Record<UnresolvedChannelReason, SampledCount>;
};

export type StorageLocation = {
  mode: StorageMode;
  /** Relative dir under bound root for project_artifact (default `.nero-code-graph`). */
  projectArtifactDir?: string;
  /** Knowledge Repo relative path for Manifest only (Q13: blob not in KR git). */
  knowledgeManifestPath?: string;
};

export type RebuildPolicy = {
  trigger: "explicit" | "fingerprint_mismatch";
  codeOnly: true;
  writeTargets: StorageMode[];
  languages?: string[];
  includeGlobs?: string[];
  excludeGlobs?: string[];
};

/** Envelope required on every query/tool response (trust metadata). */
export type QueryEnvelope = {
  repoKey: string;
  sourceFingerprint: string;
  gitCommit?: string;
  stale: boolean;
  backend: StorageMode;
  contentHash?: string;
  /** Version of the stored document answering the query (1 until rebuilt). */
  schemaVersion: GraphSchemaVersion;
};

export type QueryHop = {
  from: string;
  to: string;
  kind: HopKind;
  provenance: Provenance;
  evidence?: SourceLocation;
  /**
   * `crosses_boundary` only: the matched boundary name. Provenance is `INFERRED` for the same full
   * name on both sides, `AMBIGUOUS` when one side lacks owner/destination (ADR-0007).
   */
  boundaryName?: string;
};

export type QueryResponse<TPayload> = {
  envelope: QueryEnvelope;
  payload: TPayload;
};
