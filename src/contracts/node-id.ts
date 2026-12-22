import type { GraphNode, NodeKind } from "./types.js";

/** Node kinds whose id carries no file path (ADR-0006, ADR-0007). */
export type DataStoreNodeKind = "table" | "column" | "channel";

/**
 * Parts of a Node.id. File-owned kinds carry `relativePath`; `table`/`column`/`channel` do not
 * (their symbol is `NOME` / `TABELA.COLUNA` in upper case, `destino/nome` in lower case).
 */
export type NodeIdParts =
  | { kind: Exclude<NodeKind, DataStoreNodeKind>; relativePath: string; symbol: string }
  | { kind: DataStoreNodeKind; symbol: string; relativePath?: undefined };

const FILE_KINDS = new Set<string>(["file", "class", "method", "property"]);
const DATA_STORE_KINDS = new Set<string>(["table", "column", "channel"]);

/** Separator of a repoKey-qualified id in graph-set responses (ADR-0007). */
const QUALIFIED_SEPARATOR = "::";

/** Normalize to forward-slash relative path (no leading `./`). */
export function normalizeRelativePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Stable Node.id (Q10, ADR-0006). Same inputs → same id across rebuilds.
 * - `file`/`class`/`method`/`property`: `kind:relative/path#symbol` (property symbol `Classe.Propriedade`);
 * - `table`: `table:NOME`; `column`: `column:TABELA.COLUNA` — upper case, no owner, no path;
 * - `channel`: `channel:destino/nome` or `channel:nome` — lower case, no path (ADR-0007).
 */
export function makeNodeId(parts: NodeIdParts): string {
  if (!parts.symbol) {
    throw new Error("Node.id requires a non-empty symbol");
  }
  if (parts.relativePath === undefined || DATA_STORE_KINDS.has(parts.kind)) {
    if (!DATA_STORE_KINDS.has(parts.kind)) {
      throw new Error(`Node.id of kind ${parts.kind} requires a relativePath`);
    }
    const symbol = parts.kind === "channel" ? parts.symbol.toLowerCase() : parts.symbol.toUpperCase();
    return `${parts.kind}:${symbol}`;
  }
  return `${parts.kind}:${normalizeRelativePath(parts.relativePath)}#${parts.symbol}`;
}

/** Inverse of `makeNodeId`; throws on an unknown kind or a malformed id. */
export function parseNodeId(id: string): NodeIdParts {
  const colon = id.indexOf(":");
  if (colon <= 0) {
    throw new Error(`Invalid Node.id: ${id}`);
  }
  const kind = id.slice(0, colon);
  if (DATA_STORE_KINDS.has(kind)) {
    const symbol = id.slice(colon + 1);
    if (!symbol) throw new Error(`Invalid Node.id: ${id}`);
    return { kind: kind as DataStoreNodeKind, symbol };
  }
  if (!FILE_KINDS.has(kind)) {
    throw new Error(`Invalid Node.kind in id: ${kind}`);
  }
  const hash = id.lastIndexOf("#");
  if (hash <= colon) {
    throw new Error(`Invalid Node.id: ${id}`);
  }
  return {
    kind: kind as Exclude<NodeKind, DataStoreNodeKind>,
    relativePath: id.slice(colon + 1, hash),
    symbol: id.slice(hash + 1),
  };
}

/**
 * Boundary name carried by a `table`/`channel` id (ADR-0007): the id without the `kind:` prefix
 * (`table:PEDIDO` → `PEDIDO`, `channel:intranet/x_in` → `intranet/x_in`).
 * @throws when the id is not of a `table` or `channel` node.
 */
export function boundaryNameFromId(id: string): string {
  const parts = parseNodeId(id);
  if (parts.kind !== "table" && parts.kind !== "channel") throw new Error(`Node.id is not a boundary point: ${id}`);
  return parts.symbol;
}

/**
 * Boundary name of a node: its `boundaryName` for `table`/`channel`, or `boundaryNameFromId` for
 * artifacts that predate the attribute (same value by ADR-0007); `null` for any other kind.
 */
export function boundaryNameOf(node: Pick<GraphNode, "id" | "kind" | "boundaryName">): string | null {
  if (node.kind !== "table" && node.kind !== "channel") return null;
  return node.boundaryName ?? boundaryNameFromId(node.id);
}

/** Name part of a boundary name without its destination: the segment after the last `/` (`intranet/x_in` → `x_in`). */
export function boundaryBaseName(boundaryName: string): string {
  return boundaryName.slice(boundaryName.lastIndexOf("/") + 1);
}

/**
 * Qualify a Node.id by the repoKey of its graph (`repoKey::nodeId`), as graph-set responses do
 * (ADR-0007). Ids inside each GraphDocument stay unqualified.
 * @throws when `repoKey` is empty or contains `::`, or `nodeId` is empty.
 */
export function qualifyNodeId(repoKey: string, nodeId: string): string {
  if (!repoKey || repoKey.includes(QUALIFIED_SEPARATOR)) {
    throw new Error(`Invalid repoKey for a qualified id: ${repoKey}`);
  }
  if (!nodeId) throw new Error("Qualified id requires a non-empty Node.id");
  return `${repoKey}${QUALIFIED_SEPARATOR}${nodeId}`;
}

/**
 * Inverse of `qualifyNodeId`: splits at the first `::` (a repoKey never contains it).
 * @throws when the id is not qualified.
 */
export function splitQualifiedNodeId(qualifiedId: string): { repoKey: string; nodeId: string } {
  const at = qualifiedId.indexOf(QUALIFIED_SEPARATOR);
  const repoKey = at > 0 ? qualifiedId.slice(0, at) : "";
  const nodeId = at > 0 ? qualifiedId.slice(at + QUALIFIED_SEPARATOR.length) : "";
  if (!repoKey || !nodeId) throw new Error(`Invalid qualified Node.id: ${qualifiedId}`);
  return { repoKey, nodeId };
}
