import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  boundarySchema,
  CodeGraphMcpHost,
  generateSchema,
  neighborsSchema,
  nodeSchema,
  pathSchema,
  querySchema,
  type McpHostOptions,
} from "./host.js";

export function createMcpServer(options: McpHostOptions): McpServer {
  const host = new CodeGraphMcpHost(options);
  const server = new McpServer({
    name: "nero-code-graph",
    version: "0.1.0",
  });

  server.registerTool(
    "cg_generate_graph",
    {
      description:
        "Generate/rebuild the code graph for the bound checkout (mutation; requires enableMutations).",
      inputSchema: generateSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    async (args) => host.cg_generate_graph(args),
  );

  server.registerTool(
    "cg_graph_status",
    {
      description: "Status of the active graph (fingerprint, counts, stale).",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => host.cg_graph_status(),
  );

  server.registerTool(
    "cg_list_graphs",
    {
      description: "List known graphs for this MCP process.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => host.cg_list_graphs(),
  );

  server.registerTool(
    "cg_query_graph",
    {
      description: "Query the code graph by keywords (paginated; default limit 25, maximum 100). Follow payload.page.nextCursor for remaining results. Optional attributeFilter keeps only class/method matches with (or without) given attributes. testCodeFilter: production | test | both (default). Optional relationFilter keeps only hops of those edge kinds.",
      inputSchema: querySchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => host.cg_query_graph(args),
  );

  server.registerTool(
    "cg_get_node",
    {
      description: "Get a graph node by id (kind:path#symbol).",
      inputSchema: nodeSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => host.cg_get_node(args),
  );

  server.registerTool(
    "cg_get_neighbors",
    {
      description: "1-hop neighbors with optional relation/provenance/attribute/testCode filters (attributeFilter applies to the neighbor node; testCodeFilter: production | test | both).",
      inputSchema: neighborsSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => host.cg_get_neighbors(args),
  );

  server.registerTool(
    "cg_shortest_path",
    {
      description: "Shortest path between two node ids: directed by default; direction both walks edges in either sense (column-to-column lineage via reads/writes/maps_to); optional relationFilter. acrossGraphSet (with NCG_GRAPH_SET) walks the graph set: qualified ids repoKey::nodeId, crosses_boundary hops at matched queues/tables, one envelope per graph.",
      inputSchema: pathSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => host.cg_shortest_path(args),
  );

  if (options.graphSet) {
    server.registerTool(
      "cg_list_graph_set",
      {
        description: "List the graphs of the configured graph set (NCG_GRAPH_SET): repoKey, exists, stale, fingerprint, extractor version, schemaVersion; plus informational indicators: queues published without consumer, consumed without publisher, tables written without reader in the set.",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      async () => host.cg_list_graph_set(),
    );

    server.registerTool(
      "cg_query_boundary",
      {
        description: "Who publishes, consumes, reads or writes a boundary point (table NAME or queue destino/nome) in every graph of the set. Ids qualified repoKey::nodeId; one envelope per graph; strict freshness refuses when any graph is stale unless allowStale.",
        inputSchema: boundarySchema,
        annotations: { readOnlyHint: true },
      },
      async (args) => host.cg_query_boundary(args),
    );
  }

  return server;
}

export { CodeGraphMcpHost } from "./host.js";
