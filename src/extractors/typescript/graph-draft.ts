import ts from "typescript";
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
  private readonly classCounts = new Map<string, number>();
  private readonly classNodes = new Map<ts.ClassDeclaration | ts.InterfaceDeclaration, GraphNode>();
  private readonly methodIds = new Map<ts.Node, string>();
  /** Method id → its logical declarations; more than one means a collapsed id. */
  private readonly methodGroups = new Map<string, (readonly ts.Declaration[])[]>();
  private readonly reassigned = new Set<ts.Declaration>();
  private readonly ownerIds = new Map<string, string>();
  private readonly membersByFile = new Map<string, Map<string, string>>();

  get nodes(): GraphNode[] {
    return [...this.nodesById.values()];
  }

  /** One node per id: colliding v1 ids (homonyms across classes in a file) share the first node. */
  addNode(node: GraphNode): void {
    if (!this.nodesById.has(node.id)) this.nodesById.set(node.id, node);
  }

  /** Adds the `class` node of ONE declaration; the same id again (merging, homonyms) marks it as collapsed. */
  addClass(node: GraphNode, declaration: ts.ClassDeclaration | ts.InterfaceDeclaration): void {
    this.addNode(node);
    this.classNodes.set(declaration, node);
    this.classCounts.set(node.id, (this.classCounts.get(node.id) ?? 0) + 1);
  }

  /**
   * Adds a `method` node and indexes what declares it.
   *
   * @param declarations every AST node of ONE logical declaration (overload signatures and
   * implementation, a `get`/`set` pair). Registering the same id again marks it as collapsed.
   * @param classId class or interface node that owns the member; absent for a top-level function.
   */
  addMethod(unit: SourceUnit, node: GraphNode, declarations: readonly ts.Declaration[], classId?: string): void {
    this.addNode(node);
    for (const declaration of declarations) this.methodIds.set(declaration, node.id);
    this.methodGroups.set(node.id, [...(this.methodGroups.get(node.id) ?? []), declarations]);
    if (!classId) return;
    this.ownerIds.set(node.id, classId);
    const name = ts.getNameOfDeclaration(declarations[0]);
    if (name && ts.isPrivateIdentifier(name)) return;
    const byName = this.membersByFile.get(unit.abs) ?? new Map<string, string>();
    this.membersByFile.set(unit.abs, byName.set(node.name, node.id));
  }

  /** Each class and interface declaration with its node, whose location is that of the declaration itself. */
  get classDeclarations(): ReadonlyMap<ts.ClassDeclaration | ts.InterfaceDeclaration, GraphNode> {
    return this.classNodes;
  }

  /** Id of the `class` node that `declaration` declares, if it is a node. */
  classIdOf(declaration: ts.Declaration): string | undefined {
    return (this.classNodes as ReadonlyMap<ts.Node, GraphNode>).get(declaration)?.id;
  }

  /** Id of the `method` node that `declaration` declares, if it is a node. */
  methodIdOf(declaration: ts.Node): string | undefined {
    return this.methodIds.get(declaration);
  }

  /** Every AST declaration behind a `method` id, overload signatures and collapsed homonyms included. */
  declarationsOf(id: string): readonly ts.Declaration[] {
    return (this.methodGroups.get(id) ?? []).flat();
  }

  /** Records that some assignment gives `declaration` another value than its initializer. */
  markReassigned(declaration: ts.Declaration): void {
    this.reassigned.add(declaration);
  }

  /** Whether {@link markReassigned} was called for `declaration`: what it runs is not certain. */
  isReassigned(declaration: ts.Declaration): boolean {
    return this.reassigned.has(declaration);
  }

  /** Id of the member called `name` that other files can reach in the file at `abs`: no `#private`, no function. */
  memberNamed(abs: string, name: string): string | undefined {
    return this.membersByFile.get(abs)?.get(name);
  }

  /** False when several class or interface declarations share the id: its relations are never `EXTRACTED`. */
  isUniqueClass(id: string): boolean {
    return this.classCounts.get(id) === 1;
  }

  /**
   * False when unrelated declarations collapsed into the id, or into the id of its class: its
   * edges are never `EXTRACTED`. Only final once every file had its nodes collected.
   */
  isUniqueMethod(id: string): boolean {
    const owner = this.ownerIds.get(id);
    return this.methodGroups.get(id)?.length === 1 && (owner === undefined || this.isUniqueClass(owner));
  }

  /**
   * Provenance of a `dispatches` link found at a reference or a delivery: never confirmed, and
   * `AMBIGUOUS` with several targets (`single` false) or a collapsed id on either side.
   */
  candidateProvenance(from: string, to: string, single: boolean): "INFERRED" | "AMBIGUOUS" {
    return single && this.isUniqueMethod(from) && this.isUniqueMethod(to) ? "INFERRED" : "AMBIGUOUS";
  }
}
