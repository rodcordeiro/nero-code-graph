import type ts from "typescript";
import type { GraphEdge, GraphNode } from "../../contracts/types.js";

/** One TS source of the checkout being extracted. */
export type SourceUnit = {
  /** Absolute path, as listed by `listTsFiles`. */
  abs: string;
  /** Path relative to the bound root, with `/`. */
  file: string;
  /** Id of the `file` node. */
  fileId: string;
  sf: ts.SourceFile;
};

/** 1-based line where `node` starts. */
export function lineOf(unit: SourceUnit, node: ts.Node): number {
  return unit.sf.getLineAndCharacterOfPosition(node.getStart(unit.sf)).line + 1;
}

/**
 * Document under construction, plus the index from declarations to `method` nodes that the
 * relation passes (calls, dispatches) resolve against.
 */
export class GraphDraft {
  readonly edges: GraphEdge[] = [];
  private readonly nodesById = new Map<string, GraphNode>();
  private readonly methodIds = new Map<ts.Node, string>();
  private readonly declarationCounts = new Map<string, number>();
  private readonly methodsByFile = new Map<string, Map<string, string>>();

  get nodes(): GraphNode[] {
    return [...this.nodesById.values()];
  }

  /** One node per id: colliding v1 ids (homonyms across classes in a file) share the first node. */
  addNode(node: GraphNode): void {
    if (!this.nodesById.has(node.id)) this.nodesById.set(node.id, node);
  }

  /**
   * Adds a `method` node and indexes what declares it.
   *
   * @param declarations every AST node of ONE logical declaration (overload signatures and
   * implementation, a `get`/`set` pair). Registering the same id again marks it as collapsed.
   */
  addMethod(unit: SourceUnit, node: GraphNode, declarations: readonly ts.Declaration[]): void {
    this.addNode(node);
    for (const declaration of declarations) this.methodIds.set(declaration, node.id);
    this.declarationCounts.set(node.id, (this.declarationCounts.get(node.id) ?? 0) + 1);
    const byName = this.methodsByFile.get(unit.abs) ?? new Map<string, string>();
    this.methodsByFile.set(unit.abs, byName.set(node.name, node.id));
  }

  /** Id of the `method` node that `declaration` declares, if it is a node. */
  methodIdOf(declaration: ts.Node): string | undefined {
    return this.methodIds.get(declaration);
  }

  /** Id of the `method` node called `name` in the file at `abs`. */
  methodNamed(abs: string, name: string): string | undefined {
    return this.methodsByFile.get(abs)?.get(name);
  }

  /** False when unrelated declarations collapsed into the id: its edges are never `EXTRACTED`. */
  isUniqueMethod(id: string): boolean {
    return this.declarationCounts.get(id) === 1;
  }
}
