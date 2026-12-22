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
  /** `INFERRED` for the same full name; `AMBIGUOUS` when only one side carries the destination. */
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

export type BoundaryQueryResult = {
  boundaryName: string;
  envelopes: GraphSetEnvelope[];
  payload: { points: BoundaryPoint[]; hops: QueryHop[] } | { error: "graph_stale"; staleRepoKeys: string[] };
};

export type SetShortestPathResult = {
  envelopes: GraphSetEnvelope[];
  payload: { hops: QueryHop[] } | { error: "path_not_found" } | { error: "graph_stale"; staleRepoKeys: string[] };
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
   * Who publishes, consumes, reads or writes a boundary point, in every graph of the set. Ids are
   * qualified `repoKey::nodeId`; one envelope per graph. Graphs without an artifact are reported
   * (`exists: false`) and skipped. Under strict freshness any stale or missing graph refuses the
   * whole query unless `allowStale`.
   */
  async queryBoundary(boundaryName: string, options?: { allowStale?: boolean }): Promise<BoundaryQueryResult> {
    const { envelopes, staleRepoKeys, docs } = await this.openAll(options);
    if (staleRepoKeys.length > 0) {
      return { boundaryName, envelopes, payload: { error: "graph_stale", staleRepoKeys } };
    }
    const points: BoundaryPoint[] = [];
    const hops: QueryHop[] = [];
    for (const { repoKey, doc } of docs) {
      const matched = new Set<string>();
      for (const node of doc.nodes) {
        const name = boundaryNameOf(node);
        const provenance = name === null ? null : matchBoundaryName(boundaryName, name);
        if (!provenance || name === null) continue;
        matched.add(node.id);
        points.push({
          id: qualifyNodeId(repoKey, node.id),
          kind: node.kind,
          boundaryName: name,
          ...(node.owner ? { owner: node.owner } : {}),
          provenance,
        });
      }
      for (const edge of doc.edges) {
        if (!BOUNDARY_RELATIONS.has(edge.kind) || !matched.has(edge.to)) continue;
        hops.push({
          from: qualifyNodeId(repoKey, edge.from),
          to: qualifyNodeId(repoKey, edge.to),
          kind: edge.kind,
          provenance: edge.provenance,
          evidence: edge.evidence,
        });
      }
    }
    return { boundaryName, envelopes, payload: { points, hops } };
  }

  /**
   * Shortest path over the logical union of the set's graphs (spec 005, stories 15–17). Ids are
   * qualified `repoKey::nodeId`. Boundary points (`channel`/`table`) of different graphs that match
   * (ADR-0007) are a passage, emitted as a `crosses_boundary` hop with the boundary name of the
   * point it leaves and the match provenance; it is never persisted. With `direction: "outgoing"`
   * the walk follows data flow: edges as stored, except `consumes`/`reads`, walked only from the
   * point to the method. `direction: "both"` walks every edge in either sense. Local hops keep the
   * stored edge; `relationFilter` limits local edges only. Freshness as in `queryBoundary`.
   * @throws when an id is not qualified or names a repoKey outside the set.
   */
  async shortestPath(sourceId: string, targetId: string, options?: ShortestPathOptions): Promise<SetShortestPathResult> {
    for (const id of [sourceId, targetId]) {
      const { repoKey } = splitQualifiedNodeId(id);
      if (!this.members.some((m) => m.repoKey === repoKey)) throw new Error(`unknown repoKey in graph set: ${repoKey}`);
    }
    const { envelopes, staleRepoKeys, docs } = await this.openAll(options);
    if (staleRepoKeys.length > 0) return { envelopes, payload: { error: "graph_stale", staleRepoKeys } };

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

    const prev = new Map<string, { from: string; hop: QueryHop }>();
    const queue = [sourceId];
    const seen = new Set([sourceId]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === targetId) break;
      for (const { next, hop } of adj.get(cur) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        prev.set(next, { from: cur, hop });
        queue.push(next);
      }
    }
    if (sourceId !== targetId && !prev.has(targetId)) return { envelopes, payload: { error: "path_not_found" } };
    const hops: QueryHop[] = [];
    for (let walk = targetId; walk !== sourceId;) {
      const step = prev.get(walk)!;
      hops.unshift(step.hop);
      walk = step.from;
    }
    return { envelopes, payload: { hops } };
  }

  /**
   * Opens every member for a query: one envelope per graph, the repoKeys refused by freshness
   * (stale under strict, or missing under strict without `allowStale`) and the documents to query.
   */
  private async openAll(options?: { allowStale?: boolean }): Promise<{
    envelopes: GraphSetEnvelope[];
    staleRepoKeys: string[];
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
    const staleRepoKeys = opened
      .filter(({ view }) => (view && "error" in view) || (!view && this.strictFreshness && !options?.allowStale))
      .map((o) => o.repoKey);
    const docs = opened.flatMap(({ repoKey, view }) => (view && "doc" in view ? [{ repoKey, doc: view.doc }] : []));
    return { envelopes, staleRepoKeys, docs };
  }
}
