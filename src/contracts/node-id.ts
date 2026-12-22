import type { NodeKind } from "./types.js";

/** Node kinds whose id carries no file path (ADR-0006). */
export type DataStoreNodeKind = "table" | "column";

/**
 * Parts of a Node.id. File-owned kinds carry `relativePath`; `table`/`column` do not
 * (their symbol is `NOME` / `TABELA.COLUNA`, normalized to upper case).
 */
export type NodeIdParts =
  | { kind: Exclude<NodeKind, DataStoreNodeKind>; relativePath: string; symbol: string }
  | { kind: DataStoreNodeKind; symbol: string; relativePath?: undefined };

const FILE_KINDS = new Set<string>(["file", "class", "method", "property"]);
const DATA_STORE_KINDS = new Set<string>(["table", "column"]);

/** Normalize to forward-slash relative path (no leading `./`). */
export function normalizeRelativePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Stable Node.id (Q10, ADR-0006). Same inputs → same id across rebuilds.
 * - `file`/`class`/`method`/`property`: `kind:relative/path#symbol` (property symbol `Classe.Propriedade`);
 * - `table`: `table:NOME`; `column`: `column:TABELA.COLUNA` — upper case, no owner, no path.
 */
export function makeNodeId(parts: NodeIdParts): string {
  if (!parts.symbol) {
    throw new Error("Node.id requires a non-empty symbol");
  }
  if (parts.relativePath === undefined || DATA_STORE_KINDS.has(parts.kind)) {
    if (!DATA_STORE_KINDS.has(parts.kind)) {
      throw new Error(`Node.id of kind ${parts.kind} requires a relativePath`);
    }
    return `${parts.kind}:${parts.symbol.toUpperCase()}`;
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
