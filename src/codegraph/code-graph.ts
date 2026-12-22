import { createHash } from "node:crypto";
import {
  GRAPH_SCHEMA_VERSION,
  SAMPLE_LIMIT,
  type EdgeKind,
  type GraphDocument,
  type GraphEdge,
  type GraphNode,
  type GraphStats,
  type Provenance,
  type QueryEnvelope,
  type QueryHop,
  type QueryResponse,
  type SampledCount,
  type StorageMode,
} from "../contracts/types.js";
import { normalizeAttributeName } from "../contracts/attribute-name.js";
import type { Extractor, GraphStore } from "./ports.js";

export type CodeGraphOptions = {
  extractor: Extractor;
  store: GraphStore;
  backend?: StorageMode;
  /** When set, compare to doc.gitCommit for stale. */
  currentGitCommit?: string;
  /**
   * When true, query tools refuse stale graphs unless `allowStale` is passed.
   * Default false (stale is always visible on the envelope).
   */
  strictFreshness?: boolean;
};

export type GraphStatus = {
  exists: boolean;
  sourceFingerprint?: string;
  gitCommit?: string;
  nodeCount: number;
  edgeCount: number;
  extractorId?: string;
  extractorVersion?: string;
  stale: boolean;
  backend: StorageMode;
  /** Present only when a document exists. Additive: never changes the fields above. */
  quality?: GraphQuality;
};

/**
 * Quality indicators for `status()`: values derived from the edges plus the
 * extractor-produced `stats` fields passed through as-is.
 */
export type GraphQuality = Omit<GraphStats, "nodeCount" | "edgeCount" | "interfaceMethodsWithoutImplementation"> & {
  /** Number of `calls` edges. */
  callEdges: number;
  /** `calls` edges with provenance `AMBIGUOUS`. */
  ambiguousCalls: number;
  /** `ambiguousCalls / callEdges` as a percentage, one decimal; 0 without calls. */
  ambiguousCallPercent: number;
  /**
   * Port without implementation: interface methods with no outgoing `dispatches` (no local
   * implementation found). Taken from `stats.interfaceMethodsWithoutImplementation` when the
   * extractor produces it (it also sees interfaces with no local relation). Fallback derived from
   * the edges: interfaces are targets of `implements`, closed over interface-to-interface
   * `inherits`; an interface with no such edge is not counted.
   */
  interfaceMethodsWithoutImplementation: SampledCount;
};

/**
 * Test-code filter (spec 003): `production` keeps only nodes without the `testCode` mark, `test`
 * only marked nodes, `both` (default) everything. A hop is kept when both endpoints pass.
 */
export type TestCodeFilter = "production" | "test" | "both";

/**
 * Predicate over node ids for a test-code filter; `null` when nothing is filtered.
 *
 * @param doc Loaded document (source of the `testCode` marks).
 * @param filter Requested filter; absent or `both` disables filtering.
 */
function testCodePredicate(doc: GraphDocument, filter?: TestCodeFilter): ((id: string) => boolean) | null {
  if (!filter || filter === "both") return null;
  const tests = new Set(doc.nodes.filter((n) => n.testCode === true).map((n) => n.id));
  return filter === "test" ? (id) => tests.has(id) : (id) => !tests.has(id);
}

/**
 * Attribute condition on a node (spec 003). `name` is compared normalized (no namespace, no
 * `Attribute` suffix). `present` (default true) asks for presence or absence; with `argument`,
 * the condition is "has (or lacks) this attribute with this named argument". Only `class` and
 * `method` nodes can satisfy a filter, absence included.
 */
export type AttributeFilter = {
  name: string;
  present?: boolean;
  argument?: string;
};

export type NeighborQuery = {
  nodeId: string;
  direction?: "outgoing" | "incoming" | "both";
  relationFilter?: EdgeKind[];
  provenanceFilter?: Provenance[];
  testCodeFilter?: TestCodeFilter;
  /** Every condition must hold on the neighbor node (the other end of the edge). */
  attributeFilter?: AttributeFilter[];
  allowStale?: boolean;
};

export type QueryOptions = {
  allowStale?: boolean;
};

/**
 * Options of `shortestPath` (spec 004, story 28). `direction: "both"` walks every edge in either
 * sense (data lineage: `reads`/`writes` point from the method to the property); the hops keep the
 * original edge's `from`/`to`. `relationFilter` restricts the edge kinds walked.
 */
export type ShortestPathOptions = QueryOptions & {
  direction?: "outgoing" | "both";
  relationFilter?: EdgeKind[];
};

export const DEFAULT_QUERY_LIMIT = 25;
export const MAX_QUERY_LIMIT = 100;

export type KeywordQueryOptions = QueryOptions & {
  /** Every condition must hold on a matched node; hops follow the filtered matches. */
  attributeFilter?: AttributeFilter[];
  /** Maximum entries in each result array (1–100, default 25). */
  limit?: number;
  /** Opaque continuation returned by the preceding page of this query. */
  cursor?: string;
  testCodeFilter?: TestCodeFilter;
  /** Edge kinds of the returned hops (spec 004, story 27); matched nodes are unaffected. Default: every kind. */
  relationFilter?: EdgeKind[];
};

export type KeywordQueryPayload = {
  hops: QueryHop[];
  matchedNodeIds: string[];
  page: {
    limit: number;
    totalMatchedNodes: number;
    totalHops: number;
    truncated: boolean;
    nextCursor?: string;
  };
};

/**
 * Whether `node` satisfies every attribute condition. No filter (or an empty one) accepts any
 * node; otherwise only `class`/`method` nodes qualify.
 */
function matchesAttributeFilter(node: GraphNode | undefined, filter?: AttributeFilter[]): boolean {
  if (!filter?.length) return true;
  if (!node || (node.kind !== "class" && node.kind !== "method")) return false;
  return filter.every(({ name, present = true, argument }) => {
    const key = normalizeAttributeName(name);
    const found = (node.attributes ?? []).some(attribute => attribute.name === key &&
      (argument === undefined || attribute.arguments.some(arg => arg.name === argument)));
    return found === present;
  });
}

function contentHash(doc: GraphDocument): string {
  return createHash("sha256")
    .update(JSON.stringify({ nodes: doc.nodes, edges: doc.edges }))
    .digest("hex")
    .slice(0, 16);
}

/** Quality block for `status()`, computed over the loaded document. */
function quality(doc: GraphDocument): GraphQuality {
  const { nodeCount: _nodes, edgeCount: _edges, ...extracted } = doc.stats ?? { nodeCount: 0, edgeCount: 0 };
  const calls = doc.edges.filter((e) => e.kind === "calls");
  const ambiguousCalls = calls.filter((e) => e.provenance === "AMBIGUOUS").length;
  return {
    ...extracted,
    interfaceMethodsWithoutImplementation:
      extracted.interfaceMethodsWithoutImplementation ?? interfaceMethodsWithoutImplementation(doc.edges),
    callEdges: calls.length,
    ambiguousCalls,
    ambiguousCallPercent: calls.length ? Math.round((ambiguousCalls / calls.length) * 1000) / 10 : 0,
  };
}

/** Fallback for extractors that do not publish `stats.interfaceMethodsWithoutImplementation`. */
function interfaceMethodsWithoutImplementation(edges: GraphEdge[]): SampledCount {
  const interfaces = new Set(edges.filter((e) => e.kind === "implements").map((e) => e.to));
  const inherits = edges.filter((e) => e.kind === "inherits");
  // An interface only inherits interfaces, and only an interface inherits one.
  for (let grew = true; grew;) {
    grew = false;
    for (const e of inherits) {
      if (interfaces.has(e.from) === interfaces.has(e.to)) continue;
      interfaces.add(e.from);
      interfaces.add(e.to);
      grew = true;
    }
  }
  const dispatching = new Set(edges.filter((e) => e.kind === "dispatches").map((e) => e.from));
  const methods = new Set(
    edges.filter((e) => e.kind === "method" && interfaces.has(e.from)).map((e) => e.to),
  );
  const without = [...methods].filter((m) => !dispatching.has(m)).sort();
  return { count: without.length, sampleIds: without.slice(0, SAMPLE_LIMIT) };
}

export class CodeGraph {
  private readonly extractor: Extractor;
  private readonly store: GraphStore;
  private readonly backend: StorageMode;
  private readonly currentGitCommit?: string;
  private readonly strictFreshness: boolean;

  constructor(options: CodeGraphOptions) {
    this.extractor = options.extractor;
    this.store = options.store;
    this.backend = options.backend ?? "project_artifact";
    this.currentGitCommit = options.currentGitCommit;
    this.strictFreshness = options.strictFreshness ?? false;
  }

  async load(): Promise<GraphDocument | null> {
    return this.store.read();
  }

  async rebuild(input: {
    repoKey: string;
    rootLabel: string;
  }): Promise<GraphDocument> {
    const doc = await this.extractor.extract(input);
    if (this.currentGitCommit) {
      doc.gitCommit = this.currentGitCommit;
    }
    doc.stats = {
      ...doc.stats,
      nodeCount: doc.nodes.length,
      edgeCount: doc.edges.length,
    };
    await this.store.write(doc);
    return doc;
  }

  async status(): Promise<GraphStatus> {
    const doc = await this.store.read();
    if (!doc) {
      return {
        exists: false,
        nodeCount: 0,
        edgeCount: 0,
        stale: true,
        backend: this.backend,
      };
    }
    return {
      exists: true,
      sourceFingerprint: doc.sourceFingerprint,
      gitCommit: doc.gitCommit,
      nodeCount: doc.nodes.length,
      edgeCount: doc.edges.length,
      extractorId: doc.extractorId,
      extractorVersion: doc.extractorVersion,
      stale: await this.isStale(doc),
      backend: this.backend,
      quality: quality(doc),
    };
  }

  async getNode(
    nodeId: string,
    options?: QueryOptions,
  ): Promise<QueryResponse<{ node: GraphNode } | { error: string }>> {
    const doc = await this.requireDoc();
    const envelope = await this.envelope(doc);
    const blocked = this.refuseIfStale(envelope, options?.allowStale);
    if (blocked) return blocked;
    const node = doc.nodes.find((n) => n.id === nodeId);
    if (!node) {
      return { envelope, payload: { error: "node_not_found" } };
    }
    return { envelope, payload: { node } };
  }

  async getNeighbors(
    query: NeighborQuery,
  ): Promise<QueryResponse<{ hops: QueryHop[] } | { error: string }>> {
    const doc = await this.requireDoc();
    const envelope = await this.envelope(doc);
    const blocked = this.refuseIfStale(envelope, query.allowStale);
    if (blocked) return blocked;
    const direction = query.direction ?? "both";
    const keep = testCodePredicate(doc, query.testCodeFilter);
    const nodes = query.attributeFilter?.length ? new Map(doc.nodes.map((n) => [n.id, n])) : undefined;
    const hops: QueryHop[] = [];
    for (const edge of doc.edges) {
      if (keep && !(keep(edge.from) && keep(edge.to))) continue;
      if (query.relationFilter && !query.relationFilter.includes(edge.kind)) {
        continue;
      }
      if (
        query.provenanceFilter &&
        !query.provenanceFilter.includes(edge.provenance)
      ) {
        continue;
      }
      const out =
        (direction === "outgoing" || direction === "both") &&
        edge.from === query.nodeId;
      const inn =
        (direction === "incoming" || direction === "both") &&
        edge.to === query.nodeId;
      if (!out && !inn) continue;
      if (nodes && !matchesAttributeFilter(nodes.get(out ? edge.to : edge.from), query.attributeFilter)) continue;
      hops.push({
        from: edge.from,
        to: edge.to,
        kind: edge.kind,
        provenance: edge.provenance,
        evidence: edge.evidence,
      });
    }
    return { envelope, payload: { hops } };
  }

  /**
   * Shortest path (BFS, fewest hops) from `sourceId` to `targetId`. Directed by default; with
   * `direction: "both"` an edge can be walked against its sense, and the hop still reports the
   * edge as stored. `relationFilter` limits the edge kinds. `path_not_found` when unreachable.
   */
  async shortestPath(
    sourceId: string,
    targetId: string,
    options?: ShortestPathOptions,
  ): Promise<QueryResponse<{ hops: QueryHop[] } | { error: string }>> {
    const doc = await this.requireDoc();
    const envelope = await this.envelope(doc);
    const blocked = this.refuseIfStale(envelope, options?.allowStale);
    if (blocked) return blocked;
    const both = options?.direction === "both";
    const adj = new Map<string, { next: string; edge: GraphEdge }[]>();
    const link = (at: string, next: string, edge: GraphEdge) => {
      const list = adj.get(at) ?? [];
      list.push({ next, edge });
      adj.set(at, list);
    };
    for (const edge of doc.edges) {
      if (options?.relationFilter && !options.relationFilter.includes(edge.kind)) continue;
      link(edge.from, edge.to, edge);
      if (both) link(edge.to, edge.from, edge);
    }
    const queue: string[] = [sourceId];
    const prev = new Map<string, { from: string; edge: GraphEdge }>();
    const seen = new Set<string>([sourceId]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === targetId) break;
      for (const { next, edge } of adj.get(cur) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        prev.set(next, { from: cur, edge });
        queue.push(next);
      }
    }
    if (sourceId !== targetId && !prev.has(targetId)) {
      return { envelope, payload: { error: "path_not_found" } };
    }
    const hops: QueryHop[] = [];
    let walk = targetId;
    while (walk !== sourceId) {
      const step = prev.get(walk);
      if (!step) break;
      hops.unshift({
        from: step.edge.from,
        to: step.edge.to,
        kind: step.edge.kind,
        provenance: step.edge.provenance,
        evidence: step.edge.evidence,
      });
      walk = step.from;
    }
    return { envelope, payload: { hops } };
  }

  /**
   * Keyword query over node ids and names (tokens longer than 2 chars, any token matches). With no
   * usable token and an attribute filter or a `production`/`test` filter, every class/method node
   * is a candidate and the filters select (spec 003, story 13); otherwise an empty question
   * matches nothing. Paginated by `limit`/`cursor`.
   */
  async queryGraph(
    question: string,
    options?: KeywordQueryOptions,
  ): Promise<QueryResponse<KeywordQueryPayload | { error: string }>> {
    const doc = await this.requireDoc();
    const envelope = await this.envelope(doc);
    const blocked = this.refuseIfStale(envelope, options?.allowStale);
    if (blocked) return blocked;
    const limit = options?.limit ?? DEFAULT_QUERY_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_QUERY_LIMIT) {
      return { envelope, payload: { error: "invalid_query_limit" } };
    }
    // Bind continuation to the exact query and artifact, including rebuilds
    // which leave the source fingerprint unchanged.
    const scope = createHash("sha256")
      .update(JSON.stringify({
        question,
        testCodeFilter: options?.testCodeFilter ?? "both",
        attributeFilter: options?.attributeFilter,
        relationFilter: options?.relationFilter,
        target: doc.target,
        builtAt: doc.builtAt,
        sourceFingerprint: doc.sourceFingerprint,
        gitCommit: doc.gitCommit,
        extractorId: doc.extractorId,
        extractorVersion: doc.extractorVersion,
        contentHash: envelope.contentHash,
      }))
      .digest("hex");
    let offset = 0;
    if (options?.cursor !== undefined) {
      try {
        if (options.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(options.cursor)) {
          throw new Error("invalid_query_cursor");
        }
        const cursor: unknown = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8"));
        if (
          !cursor || typeof cursor !== "object" ||
          !("v" in cursor) || cursor.v !== 1 ||
          !("scope" in cursor) || cursor.scope !== scope ||
          !("offset" in cursor) || typeof cursor.offset !== "number" ||
          !Number.isSafeInteger(cursor.offset) || cursor.offset < 1
        ) {
          throw new Error("invalid_query_cursor");
        }
        offset = cursor.offset;
      } catch {
        return { envelope, payload: { error: "invalid_query_cursor" } };
      }
    }
    const tokens = question
      .toLowerCase()
      .split(/[^a-z0-9_#./:-]+/i)
      .filter((t) => t.length > 2);
    const keep = testCodePredicate(doc, options?.testCodeFilter);
    // No usable token but a filter: every class/method is a candidate and the filters select.
    const listAll = tokens.length === 0 && (Boolean(options?.attributeFilter?.length) || keep !== null);
    const matched = doc.nodes.filter((n) => {
      if (keep && !keep(n.id)) return false;
      const hay = `${n.id} ${n.name}`.toLowerCase();
      const candidate = listAll ? n.kind === "class" || n.kind === "method" : tokens.some((t) => hay.includes(t));
      return candidate && matchesAttributeFilter(n, options?.attributeFilter);
    });
    const ids = new Set(matched.map((n) => n.id));
    const hops: QueryHop[] = [];
    let totalHops = 0;
    for (const edge of doc.edges) {
      if (keep && !(keep(edge.from) && keep(edge.to))) continue;
      if (options?.relationFilter && !options.relationFilter.includes(edge.kind)) continue;
      if (ids.has(edge.from) || ids.has(edge.to)) {
        if (totalHops >= offset && hops.length < limit) {
          hops.push({
            from: edge.from,
            to: edge.to,
            kind: edge.kind,
            provenance: edge.provenance,
            evidence: edge.evidence,
          });
        }
        totalHops++;
      }
    }
    const total = Math.max(ids.size, totalHops);
    if (offset > 0 && offset >= total) {
      return { envelope, payload: { error: "invalid_query_cursor" } };
    }
    const truncated = offset + limit < total;
    const nextCursor = truncated
      ? Buffer.from(JSON.stringify({ v: 1, scope, offset: offset + limit })).toString("base64url")
      : undefined;
    return {
      envelope,
      payload: {
        hops,
        matchedNodeIds: [...ids].slice(offset, offset + limit),
        page: {
          limit,
          totalMatchedNodes: ids.size,
          totalHops,
          truncated,
          ...(nextCursor ? { nextCursor } : {}),
        },
      },
    };
  }

  /**
   * Loaded document with its trust envelope, for queries composed outside this class (graph set,
   * ADR-0007). `null` when no document exists; `graph_stale` under strict freshness unless
   * `allowStale`, as every other query.
   */
  async openForQuery(
    options?: QueryOptions,
  ): Promise<{ envelope: QueryEnvelope; doc: GraphDocument } | { envelope: QueryEnvelope; error: "graph_stale" } | null> {
    const doc = await this.store.read();
    if (!doc) return null;
    const envelope = await this.envelope(doc);
    if (this.refuseIfStale(envelope, options?.allowStale)) return { envelope, error: "graph_stale" };
    return { envelope, doc };
  }

  private async requireDoc(): Promise<GraphDocument> {
    const doc = await this.store.read();
    if (!doc) {
      throw new Error("graph_not_indexed");
    }
    return doc;
  }

  private refuseIfStale(
    envelope: QueryEnvelope,
    allowStale?: boolean,
  ): QueryResponse<{ error: string }> | null {
    if (this.strictFreshness && envelope.stale && !allowStale) {
      return { envelope, payload: { error: "graph_stale" } };
    }
    return null;
  }

  private async isStale(doc: GraphDocument): Promise<boolean> {
    // Every extractor emits GRAPH_SCHEMA_VERSION: an older stored document needs a rebuild (ADR-0006).
    if (doc.schemaVersion !== GRAPH_SCHEMA_VERSION) return true;
    if (
      doc.extractorId !== this.extractor.id ||
      doc.extractorVersion !== this.extractor.version
    ) {
      return true;
    }
    if (
      this.currentGitCommit &&
      doc.gitCommit &&
      this.currentGitCommit !== doc.gitCommit
    ) {
      return true;
    }
    if (this.extractor.fingerprint && doc.sourceFingerprint) {
      const live = await this.extractor.fingerprint();
      if (live !== doc.sourceFingerprint) return true;
    }
    return false;
  }

  private async envelope(doc: GraphDocument): Promise<QueryEnvelope> {
    return {
      repoKey: doc.target.repoKey,
      sourceFingerprint: doc.sourceFingerprint,
      gitCommit: doc.gitCommit,
      stale: await this.isStale(doc),
      backend: this.backend,
      contentHash: contentHash(doc),
      schemaVersion: doc.schemaVersion,
    };
  }
}
