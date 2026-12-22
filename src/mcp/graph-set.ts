import { readFileSync } from "node:fs";
import { z } from "zod";
import { CodeGraph } from "../codegraph/code-graph.js";
import { qualifyNodeId } from "../contracts/node-id.js";
import type { EdgeKind, GraphNode, NodeKind, Provenance, QueryEnvelope, QueryHop } from "../contracts/types.js";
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
    const refused = opened.filter(({ view }) =>
      (view && "error" in view) || (!view && this.strictFreshness && !options?.allowStale));
    if (refused.length > 0) {
      return { boundaryName, envelopes, payload: { error: "graph_stale", staleRepoKeys: refused.map((o) => o.repoKey) } };
    }
    const points: BoundaryPoint[] = [];
    const hops: QueryHop[] = [];
    for (const { repoKey, view } of opened) {
      if (!view || !("doc" in view)) continue;
      const matched = new Set<string>();
      for (const node of view.doc.nodes) {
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
      for (const edge of view.doc.edges) {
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
}
