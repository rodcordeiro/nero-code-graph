import { z } from "zod";
import { MAX_QUERY_LIMIT, type AttributeFilter, type CodeGraph, type TestCodeFilter } from "../codegraph/code-graph.js";
import type { EdgeKind, Provenance } from "../contracts/types.js";
import type { GraphSet } from "./graph-set.js";

export type McpHostOptions = {
  codeGraph: CodeGraph;
  /** When false, mutating tools refuse (Q9). Default false. */
  enableMutations?: boolean;
  defaultRepoKey?: string;
  defaultRootLabel?: string;
  /** Graph set from `NCG_GRAPH_SET` (ADR-0007). Absent → single checkout, set tools not exposed. */
  graphSet?: GraphSet;
};

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(message: string) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
    isError: true as const,
  };
}

/**
 * Tool host for cg_* MCP tools — testable without stdio.
 */
export class CodeGraphMcpHost {
  private readonly cg: CodeGraph;
  private readonly enableMutations: boolean;
  private readonly defaultRepoKey: string;
  private readonly defaultRootLabel: string;
  private readonly graphSet?: GraphSet;

  constructor(options: McpHostOptions) {
    this.cg = options.codeGraph;
    this.enableMutations = options.enableMutations ?? false;
    this.defaultRepoKey = options.defaultRepoKey ?? "local";
    this.defaultRootLabel = options.defaultRootLabel ?? ".";
    this.graphSet = options.graphSet;
  }

  listToolNames(): string[] {
    return [
      "cg_generate_graph",
      "cg_graph_status",
      "cg_list_graphs",
      "cg_query_graph",
      "cg_get_node",
      "cg_get_neighbors",
      "cg_shortest_path",
      ...(this.graphSet ? ["cg_list_graph_set", "cg_query_boundary"] : []),
    ];
  }

  /**
   * Lists the graphs of the set (repoKey, existence, freshness, fingerprint, extractor version) and
   * the informational set indicators (queues without consumer/publisher, tables without reader).
   */
  async cg_list_graph_set() {
    if (!this.graphSet) return errorResult("graph_set_not_configured");
    const [graphs, indicators] = await Promise.all([this.graphSet.list(), this.graphSet.indicators()]);
    return jsonResult({ graphs, indicators });
  }

  /**
   * Who publishes, consumes, reads or writes a boundary point (`boundaryName`) in every graph of
   * the set: qualified ids `repoKey::nodeId`, one envelope per graph, strict freshness per set.
   */
  async cg_query_boundary(args: { boundaryName: string; allowStale?: boolean }) {
    if (!this.graphSet) return errorResult("graph_set_not_configured");
    try {
      return jsonResult(await this.graphSet.queryBoundary(args.boundaryName, { allowStale: args.allowStale }));
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  }

  async cg_generate_graph(args: {
    repoKey?: string;
    rootLabel?: string;
  }) {
    if (!this.enableMutations) {
      return errorResult("mutations_disabled");
    }
    const doc = await this.cg.rebuild({
      repoKey: args.repoKey ?? this.defaultRepoKey,
      rootLabel: args.rootLabel ?? this.defaultRootLabel,
    });
    return jsonResult({
      ok: true,
      sourceFingerprint: doc.sourceFingerprint,
      nodeCount: doc.nodes.length,
      edgeCount: doc.edges.length,
      extractorId: doc.extractorId,
      extractorVersion: doc.extractorVersion,
    });
  }

  async cg_graph_status() {
    return jsonResult(await this.cg.status());
  }

  async cg_list_graphs() {
    const status = await this.cg.status();
    return jsonResult({
      graphs: status.exists
        ? [
            {
              repoKey: this.defaultRepoKey,
              backend: status.backend,
              sourceFingerprint: status.sourceFingerprint,
              stale: status.stale,
            },
          ]
        : [],
    });
  }

  async cg_query_graph(args: {
    question: string;
    allowStale?: boolean;
    limit?: number;
    cursor?: string;
    testCodeFilter?: TestCodeFilter;
    attributeFilter?: AttributeFilter[];
    relationFilter?: EdgeKind[];
  }) {
    try {
      return jsonResult(
        await this.cg.queryGraph(args.question, {
          relationFilter: args.relationFilter,
          allowStale: args.allowStale,
          limit: args.limit,
          cursor: args.cursor,
          testCodeFilter: args.testCodeFilter,
          attributeFilter: args.attributeFilter,
        }),
      );
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  }

  async cg_get_node(args: { nodeId: string; allowStale?: boolean }) {
    try {
      return jsonResult(
        await this.cg.getNode(args.nodeId, { allowStale: args.allowStale }),
      );
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  }

  async cg_get_neighbors(args: {
    nodeId: string;
    direction?: "outgoing" | "incoming" | "both";
    relationFilter?: EdgeKind[];
    provenanceFilter?: Provenance[];
    testCodeFilter?: TestCodeFilter;
    attributeFilter?: AttributeFilter[];
    allowStale?: boolean;
  }) {
    try {
      return jsonResult(await this.cg.getNeighbors(args));
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Shortest path between two node ids. `direction: "both"` walks edges in either sense (lineage
   * through `reads`/`writes`); hops keep the stored edge. `relationFilter` limits the edge kinds.
   * `acrossGraphSet` walks the graph set (qualified ids, `crosses_boundary` hops, one envelope per
   * graph); without it the bound checkout is queried as before.
   */
  async cg_shortest_path(args: {
    sourceId: string;
    targetId: string;
    direction?: "outgoing" | "both";
    relationFilter?: EdgeKind[];
    allowStale?: boolean;
    acrossGraphSet?: boolean;
  }) {
    if (args.acrossGraphSet && !this.graphSet) return errorResult("graph_set_not_configured");
    try {
      if (args.acrossGraphSet && this.graphSet) {
        return jsonResult(await this.graphSet.shortestPath(args.sourceId, args.targetId, {
          direction: args.direction,
          relationFilter: args.relationFilter,
          allowStale: args.allowStale,
        }));
      }
      return jsonResult(
        await this.cg.shortestPath(args.sourceId, args.targetId, {
          direction: args.direction,
          relationFilter: args.relationFilter,
          allowStale: args.allowStale,
        }),
      );
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  }
}

/** Edge kinds accepted by relation filters. */
const relationFilterSchema = z
  .array(z.enum([
    "imports", "imports_from", "calls", "contains", "method",
    "inherits", "implements", "dispatches", "reads", "writes", "maps_to", "publishes", "consumes",
  ]))
  .optional();

/** Test-code filter (spec 003): production only, test only, or both (default). */
const testCodeFilterSchema = z.enum(["production", "test", "both"]).optional();

export const generateSchema = {
  repoKey: z.string().optional(),
  rootLabel: z.string().optional(),
};

/** Attribute conditions (AND): presence by default, `present: false` for absence. */
const attributeFilterSchema = z
  .array(z.object({
    name: z.string().min(1).describe("Attribute name; namespace and `Attribute` suffix optional (HttpGet)."),
    present: z.boolean().optional().describe("false = node lacks the attribute. Default true."),
    argument: z.string().min(1).optional().describe("Named argument the attribute must have (or lack), e.g. Summary."),
  }))
  .optional()
  .describe("Only class/method nodes carrying (or lacking) these attributes; all conditions must hold.");

export const querySchema = {
  question: z.string(),
  allowStale: z.boolean().optional(),
  limit: z.number().int().min(1).max(MAX_QUERY_LIMIT).optional(),
  cursor: z.string().min(1).max(512).optional(),
  testCodeFilter: testCodeFilterSchema,
  attributeFilter: attributeFilterSchema,
  relationFilter: relationFilterSchema,
};

export const boundarySchema = {
  boundaryName: z.string().min(1).max(512)
    .describe("Boundary name: table NAME (owner apart) or queue destino/nome or nome; case-insensitive."),
  allowStale: z.boolean().optional(),
};

export const nodeSchema = {
  nodeId: z.string(),
  allowStale: z.boolean().optional(),
};

export const neighborsSchema = {
  nodeId: z.string(),
  direction: z.enum(["outgoing", "incoming", "both"]).optional(),
  relationFilter: relationFilterSchema,
  provenanceFilter: z
    .array(z.enum(["EXTRACTED", "INFERRED", "AMBIGUOUS"]))
    .optional(),
  testCodeFilter: testCodeFilterSchema,
  attributeFilter: attributeFilterSchema,
  allowStale: z.boolean().optional(),
};

export const pathSchema = {
  sourceId: z.string(),
  targetId: z.string(),
  direction: z
    .enum(["outgoing", "both"])
    .optional()
    .describe("outgoing (default) = directed; both = walk edges in either sense (data lineage), hops keep the stored edge."),
  relationFilter: relationFilterSchema,
  allowStale: z.boolean().optional(),
  acrossGraphSet: z
    .boolean()
    .optional()
    .describe("Walk the graph set (NCG_GRAPH_SET): ids repoKey::nodeId, crosses_boundary hops at matched queues/tables, one envelope per graph."),
};
