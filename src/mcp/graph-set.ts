import { readFileSync } from "node:fs";
import { z } from "zod";
import { CodeGraph, type ShortestPathOptions } from "../codegraph/code-graph.js";
import { qualifyNodeId, splitQualifiedNodeId } from "../contracts/node-id.js";
import type { EdgeKind, GraphDocument, GraphNode, NodeKind, Provenance, QueryEnvelope, QueryHop } from "../contracts/types.js";
import { ProjectArtifactStore } from "../store/project-artifact-store.js";
import { resolveExtractor } from "./resolve-extractor.js";

/** One checkout of a graph set, as declared in the `NCG_GRAPH_SET` file (ADR-0007). */
export type GraphSetEntry = { repoKey: string; root: string };

/** A checkout of the set with its own artifact, freshness and bound root. */
export type GraphSetMember = { repoKey: string; codeGraph: CodeGraph };

export type OpenGraphSetOptions = {
  /** Allowlist (`NCG_ALLOWED_ROOTS`): every `root` must be inside one of them. */
  allowedRoots: string[];
  /** Refuse queries when any graph involved is stale, unless `allowStale`. */
  strictFreshness?: boolean;
  /** Env for extractor selection (`NCG_EXTRACTOR`); defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
};

/** Per-graph listing entry: no root path, only the repoKey (security rule 6). */
export type GraphSetListing = {
  repoKey: string;
  exists: boolean;
  stale: boolean;
  sourceFingerprint?: string;
  extractorId?: string;
  extractorVersion?: string;
  schemaVersion?: number;
};

/** Boundary point matched in one graph; `id` is qualified `repoKey::nodeId`. */
export type BoundaryPoint = {
  id: string;
  kind: NodeKind;
  boundaryName: string;
  owner?: string;
  /**
   * `AMBIGUOUS` when the name matches the query only without the destination, or when the point
   * matches a point of another graph as `AMBIGUOUS` (`matchBoundaryNodes`, the path's rule: queue
   * destination or table owner on one side only); `INFERRED` otherwise.
   */
  provenance: Provenance;
};

/** Envelope of one graph involved in a set response (`repoKey` is the set's, not the artifact's). */
export type GraphSetEnvelope = Partial<QueryEnvelope> & {
  repoKey: string;
  exists: boolean;
  stale: boolean;
  extractorId?: string;
  extractorVersion?: string;
};

/** Boundary point flagged by a set indicator; `id` is qualified `repoKey::nodeId`. */
export type BoundaryIndicatorPoint = { id: string; boundaryName: string };

/**
 * Informational indicators over the whole set (spec 005, stories 23 and 24): a point counts as
 * consumed/published/read when it, or a matching point of another graph (`matchBoundaryNodes`,
 * `INFERRED` or `AMBIGUOUS`), has that relation. Not an error: the other side may be outside the set.
 */
export type GraphSetIndicators = {
  publishedWithoutConsumer: BoundaryIndicatorPoint[];
  consumedWithoutPublisher: BoundaryIndicatorPoint[];
  writtenWithoutReader: BoundaryIndicatorPoint[];
};

export type BoundaryQueryResult = {
  boundaryName: string;
  envelopes: GraphSetEnvelope[];
  payload: { points: BoundaryPoint[]; hops: QueryHop[] } | GraphSetFreshnessError;
};

/**
 * Set-level freshness refusal under strict freshness: `graph_missing` when a member has no artifact
 * (checked first), `graph_stale` when a member is stale. `allowStale` lets both through: stale
 * members are queried, missing ones skipped (envelope `exists: false`).
 */
export type GraphSetFreshnessError =
  | { error: "graph_missing"; missingRepoKeys: string[] }
  | { error: "graph_stale"; staleRepoKeys: string[] };

export type SetShortestPathResult = {
  envelopes: GraphSetEnvelope[];
  payload: { hops: QueryHop[] } | { error: "path_not_found" } | { error: "node_not_found" } | GraphSetFreshnessError;
};

/** Relations that touch a boundary point: messaging and data (ADR-0007). */
const BOUNDARY_RELATIONS = new Set<EdgeKind>(["publishes", "consumes", "reads", "writes"]);

/**
 * Boundary name of a `table`/`channel` node: its `boundaryName`, or the id without the `kind:`
 * prefix for artifacts that predate the attribute (same value by ADR-0007). `null` otherwise.
 */
function boundaryNameOf(node: GraphNode): string | null {
  if (node.kind !== "table" && node.kind !== "channel") return null;
  return node.boundaryName ?? node.id.slice(node.kind.length + 1);
}

/**
 * Match of a queried boundary name against a node's, case-insensitive: `INFERRED` when equal,
 * `AMBIGUOUS` when only one side has a destination (`destino/nome`) and the names agree, else `null`.
 */
function matchBoundaryName(query: string, candidate: string): Provenance | null {
  const a = query.toLowerCase();
  const b = candidate.toLowerCase();
  if (a === b) return "INFERRED";
  if (a.includes("/") === b.includes("/")) return null;
  const tail = (s: string) => s.slice(s.lastIndexOf("/") + 1);
  return tail(a) === tail(b) ? "AMBIGUOUS" : null;
}

/**
 * Match of two boundary nodes of different graphs (ADR-0007): names by `matchBoundaryName`; for
 * tables, explicit owners that differ never match and an owner on one side only is `AMBIGUOUS`.
 */
function matchBoundaryNodes(a: GraphNode, b: GraphNode): Provenance | null {
  const nameA = boundaryNameOf(a);
  const nameB = boundaryNameOf(b);
  if (nameA === null || nameB === null || a.kind !== b.kind) return null;
  const byName = matchBoundaryName(nameA, nameB);
  if (!byName || a.kind !== "table") return byName;
  const ownerA = a.owner?.toUpperCase();
  const ownerB = b.owner?.toUpperCase();
  if (ownerA && ownerB) return ownerA === ownerB ? byName : null;
  return ownerA || ownerB ? "AMBIGUOUS" : byName;
}

/** Relations whose stored edge (method → point) is walked from the point to the method across a set. */
const FLOW_OUT_OF_POINT = new Set<EdgeKind>(["consumes", "reads"]);

const entriesSchema = z
  .array(z.object({
    repoKey: z.string().min(1).refine((k) => !k.includes("::"), "repoKey must not contain '::'"),
    root: z.string().min(1),
  }).strict())
  .min(1)
  .refine((list) => new Set(list.map((e) => e.repoKey)).size === list.length, "repoKey must be unique");

/**
 * Reads and validates the graph-set file named by `NCG_GRAPH_SET`: a JSON array of
 * `{ repoKey, root }`, non-empty, repoKeys unique and without `::`.
 * @throws on unreadable file, invalid JSON or invalid entries.
 */
export function readGraphSetFile(path: string): GraphSetEntry[] {
  const parsed = entriesSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) {
    throw new Error(`invalid NCG_GRAPH_SET file: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  return parsed.data;
}

/**
 * Opens every checkout of a graph set: each `root` goes through the allowlist and path resolution
 * of `ProjectArtifactStore` and gets its own extractor, artifact and `CodeGraph`.
 * @throws `PathSecurityError` naming the repoKey when a root is outside the allowlist (fails closed).
 */
export function openGraphSet(entries: GraphSetEntry[], options: OpenGraphSetOptions): GraphSet {
  const valid = entriesSchema.parse(entries);
  const members = valid.map(({ repoKey, root }) => {
    let store: ProjectArtifactStore;
    try {
      store = new ProjectArtifactStore({ boundRoot: root, allowedRoots: options.allowedRoots });
    } catch (e) {
      if (e instanceof Error) e.message = `graph set checkout '${repoKey}' refused: ${e.message}`;
      throw e;
    }
    const { extractor } = resolveExtractor({ boundRoot: store.boundRootReal, env: options.env });
    const codeGraph = new CodeGraph({
      extractor,
      store,
      backend: "project_artifact",
      strictFreshness: options.strictFreshness,
    });
    return { repoKey, codeGraph };
  });
  return new GraphSet(members, options.strictFreshness ?? false);
}

/**
 * Graph set (ADR-0007): several checkouts queried together. Nothing is copied between checkouts
 * and nothing derived from the set is persisted.
 */
export class GraphSet {
  /**
   * @param members checkouts of the set, in declaration order.
   * @param strictFreshness same flag given to each member's `CodeGraph`; also refuses missing graphs.
   */
  constructor(readonly members: readonly GraphSetMember[], private readonly strictFreshness = false) {}

  /** Lists every graph of the set in declaration order. */
  async list(): Promise<GraphSetListing[]> {
    return Promise.all(this.members.map(async ({ repoKey, codeGraph }) => {
      const status = await codeGraph.status();
      const doc = status.exists ? await codeGraph.load() : null;
      return {
        repoKey,
        exists: status.exists,
        stale: status.stale,
        ...(status.exists ? {
          sourceFingerprint: status.sourceFingerprint,
          extractorId: status.extractorId,
          extractorVersion: status.extractorVersion,
          schemaVersion: doc?.schemaVersion,
        } : {}),
      };
    }));
  }

  /**
   * Set indicators (`GraphSetIndicators`) over every graph that has an artifact, stale or not:
   * queues published without consumer, consumed without publisher, and tables written without
   * reader anywhere in the set. Points in declaration order of graphs, then of nodes.
   */
  async indicators(): Promise<GraphSetIndicators> {
    const points: { repoKey: string; node: GraphNode; name: string; relations: Set<EdgeKind> }[] = [];
    for (const { repoKey, codeGraph } of this.members) {
      const doc = await codeGraph.load();
      if (!doc) continue;
      const relations = new Map<string, Set<EdgeKind>>();
      for (const edge of doc.edges) {
        if (!BOUNDARY_RELATIONS.has(edge.kind)) continue;
        relations.set(edge.to, (relations.get(edge.to) ?? new Set()).add(edge.kind));
      }
      for (const node of doc.nodes) {
        const name = boundaryNameOf(node);
        if (name !== null) points.push({ repoKey, node, name, relations: relations.get(node.id) ?? new Set() });
      }
    }
    const reached = (point: (typeof points)[number], kind: EdgeKind) => point.relations.has(kind) || points.some((other) =>
      other.repoKey !== point.repoKey && other.relations.has(kind) && matchBoundaryNodes(point.node, other.node) !== null);
    const flagged = (has: EdgeKind, lacks: EdgeKind) => points
      .filter((p) => p.relations.has(has) && !reached(p, lacks))
      .map((p) => ({ id: qualifyNodeId(p.repoKey, p.node.id), boundaryName: p.name }));
    return {
      publishedWithoutConsumer: flagged("publishes", "consumes"),
      consumedWithoutPublisher: flagged("consumes", "publishes"),
      writtenWithoutReader: flagged("writes", "reads"),
    };
  }

  /**
   * Who publishes, consumes, reads or writes a boundary point, in every graph of the set. Ids are
   * qualified `repoKey::nodeId`; one envelope per graph. Point provenance uses the path's match
   * (`matchBoundaryNodes`) against the points of the other graphs. Graphs without an artifact are reported
   * (`exists: false`) and skipped. Under strict freshness a missing graph refuses the whole query
   * with `graph_missing`, a stale one with `graph_stale`, unless `allowStale` (`GraphSetFreshnessError`).
   */
  async queryBoundary(boundaryName: string, options?: { allowStale?: boolean }): Promise<BoundaryQueryResult> {
    const { envelopes, refused, docs } = await this.openAll(options);
    if (refused) return { boundaryName, envelopes, payload: refused };
    const matched: { repoKey: string; node: GraphNode; name: string; byName: Provenance }[] = [];
    const hops: QueryHop[] = [];
    for (const { repoKey, doc } of docs) {
      const ids = new Set<string>();
      for (const node of doc.nodes) {
        const name = boundaryNameOf(node);
        const byName = name === null ? null : matchBoundaryName(boundaryName, name);
        if (!byName || name === null) continue;
        ids.add(node.id);
        matched.push({ repoKey, node, name, byName });
      }
      for (const edge of doc.edges) {
        if (!BOUNDARY_RELATIONS.has(edge.kind) || !ids.has(edge.to)) continue;
        hops.push({
          from: qualifyNodeId(repoKey, edge.from),
          to: qualifyNodeId(repoKey, edge.to),
          kind: edge.kind,
          provenance: edge.provenance,
          evidence: edge.evidence,
        });
      }
    }
    const points: BoundaryPoint[] = matched.map((point) => {
      const pairs = matched
        .filter((other) => other.repoKey !== point.repoKey)
        .map((other) => matchBoundaryNodes(point.node, other.node));
      const ambiguous = point.byName === "AMBIGUOUS" || pairs.includes("AMBIGUOUS");
      return {
        id: qualifyNodeId(point.repoKey, point.node.id),
        kind: point.node.kind,
        boundaryName: point.name,
        ...(point.node.owner ? { owner: point.node.owner } : {}),
        provenance: ambiguous ? "AMBIGUOUS" : "INFERRED",
      };
    });
    return { boundaryName, envelopes, payload: { points, hops } };
  }

  /**
   * Shortest path over the logical union of the set's graphs (spec 005, stories 15–17). Ids are
   * qualified `repoKey::nodeId`. Boundary points (`channel`/`table`) of different graphs that match
   * (ADR-0007) are a passage, emitted as a `crosses_boundary` hop with the boundary name of the
   * point it leaves and the match provenance; it is never persisted. Two crossings are never
   * consecutive: after one the next hop must be a local edge, so points that do not match each other
   * never connect through a third point that matches both. With `direction: "outgoing"`
   * the walk follows data flow: edges as stored, except `consumes`/`reads`, walked only from the
   * point to the method. `direction: "both"` walks every edge in either sense. Local hops keep the
   * stored edge; `relationFilter` limits local edges only. Freshness as in `queryBoundary`;
   * `node_not_found` when the source or the target is not a node of a queried graph.
   * @throws when an id is not qualified or names a repoKey outside the set.
   */
  async shortestPath(sourceId: string, targetId: string, options?: ShortestPathOptions): Promise<SetShortestPathResult> {
    for (const id of [sourceId, targetId]) {
      const { repoKey } = splitQualifiedNodeId(id);
      if (!this.members.some((m) => m.repoKey === repoKey)) throw new Error(`unknown repoKey in graph set: ${repoKey}`);
    }
    const { envelopes, refused, docs } = await this.openAll(options);
    if (refused) return { envelopes, payload: refused };
    const exists = (id: string) => {
      const { repoKey, nodeId } = splitQualifiedNodeId(id);
      return docs.some((d) => d.repoKey === repoKey && d.doc.nodes.some((n) => n.id === nodeId));
    };
    if (!exists(sourceId) || !exists(targetId)) return { envelopes, payload: { error: "node_not_found" } };

    const both = options?.direction === "both";
    const adj = new Map<string, { next: string; hop: QueryHop }[]>();
    const link = (at: string, next: string, hop: QueryHop) => {
      const list = adj.get(at) ?? [];
      list.push({ next, hop });
      adj.set(at, list);
    };
    const points = new Map<string, { id: string; repoKey: string; node: GraphNode }[]>();
    for (const { repoKey, doc } of docs) {
      for (const edge of doc.edges) {
        if (options?.relationFilter && !options.relationFilter.includes(edge.kind)) continue;
        const from = qualifyNodeId(repoKey, edge.from);
        const to = qualifyNodeId(repoKey, edge.to);
        const hop: QueryHop = { from, to, kind: edge.kind, provenance: edge.provenance, evidence: edge.evidence };
        const backwardOnly = !both && FLOW_OUT_OF_POINT.has(edge.kind);
        if (!backwardOnly) link(from, to, hop);
        if (both || backwardOnly) link(to, from, hop);
      }
      for (const node of doc.nodes) {
        const name = boundaryNameOf(node);
        if (name === null) continue;
        const key = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
        points.set(key, [...(points.get(key) ?? []), { id: qualifyNodeId(repoKey, node.id), repoKey, node }]);
      }
    }
    for (const group of points.values()) {
      for (const a of group) {
        for (const b of group) {
          if (a.repoKey === b.repoKey) continue;
          const provenance = matchBoundaryNodes(a.node, b.node);
          if (!provenance) continue;
          link(a.id, b.id, { from: a.id, to: b.id, kind: "crosses_boundary", provenance, boundaryName: boundaryNameOf(a.node)! });
        }
      }
    }

    // BFS over (node, arrived by a crossing): after a crossing the next hop must be local, so two
    // points that do not match never connect through a third that matches both (ADR-0007).
    const state = (id: string, crossed: boolean) => `${crossed ? "x" : "l"}|${id}`;
    const start = state(sourceId, false);
    const prev = new Map<string, { from: string; hop: QueryHop }>();
    const queue: { id: string; crossed: boolean; key: string }[] = [{ id: sourceId, crossed: false, key: start }];
    const seen = new Set([start]);
    let reached: string | null = null;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.id === targetId) { reached = cur.key; break; }
      for (const { next, hop } of adj.get(cur.id) ?? []) {
        const crossing = hop.kind === "crosses_boundary";
        if (crossing && cur.crossed) continue;
        const key = state(next, crossing);
        if (seen.has(key)) continue;
        seen.add(key);
        prev.set(key, { from: cur.key, hop });
        queue.push({ id: next, crossed: crossing, key });
      }
    }
    if (reached === null) return { envelopes, payload: { error: "path_not_found" } };
    const hops: QueryHop[] = [];
    for (let walk = reached; walk !== start;) {
      const step = prev.get(walk)!;
      hops.unshift(step.hop);
      walk = step.from;
    }
    return { envelopes, payload: { hops } };
  }

  /**
   * Opens every member for a query: one envelope per graph, the freshness refusal
   * (`GraphSetFreshnessError`, `null` when none) and the documents to query.
   */
  private async openAll(options?: { allowStale?: boolean }): Promise<{
    envelopes: GraphSetEnvelope[];
    refused: GraphSetFreshnessError | null;
    docs: { repoKey: string; doc: GraphDocument }[];
  }> {
    const opened = await Promise.all(this.members.map(async ({ repoKey, codeGraph }) => {
      const [status, view] = await Promise.all([codeGraph.status(), codeGraph.openForQuery(options)]);
      return { repoKey, status, view };
    }));
    const envelopes: GraphSetEnvelope[] = opened.map(({ repoKey, status, view }) => ({
      ...view?.envelope,
      repoKey,
      stale: view?.envelope.stale ?? true,
      exists: status.exists,
      extractorId: status.extractorId,
      extractorVersion: status.extractorVersion,
    }));
    const missingRepoKeys = this.strictFreshness && !options?.allowStale
      ? opened.filter(({ view }) => !view).map((o) => o.repoKey) : [];
    const staleRepoKeys = opened.filter(({ view }) => view && "error" in view).map((o) => o.repoKey);
    const refused: GraphSetFreshnessError | null = missingRepoKeys.length > 0
      ? { error: "graph_missing", missingRepoKeys }
      : staleRepoKeys.length > 0 ? { error: "graph_stale", staleRepoKeys } : null;
    const docs = opened.flatMap(({ repoKey, view }) => (view && "doc" in view ? [{ repoKey, doc: view.doc }] : []));
    return { envelopes, refused, docs };
  }
}
