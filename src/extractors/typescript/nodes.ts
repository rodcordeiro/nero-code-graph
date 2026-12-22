import ts from "typescript";
import { makeNodeId } from "../../contracts/node-id.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";

/** Adds the `class` and `method` nodes declared in the file, with their containment edges. */
export function collectNodes(unit: SourceUnit, draft: GraphDraft): void {
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node) && node.name) addClass(unit, draft, node, node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(unit.sf);
}

function addClass(unit: SourceUnit, draft: GraphDraft, node: ts.ClassDeclaration, name: string): void {
  const { file, fileId } = unit;
  const classId = makeNodeId({ kind: "class", relativePath: file, symbol: name });
  const line = lineOf(unit, node);
  draft.addNode({ id: classId, kind: "class", name, location: { file, line }, language: "typescript" });
  draft.edges.push({
    from: fileId, to: classId, kind: "contains", provenance: "EXTRACTED", evidence: { file, line },
  });

  // Overload signatures + implementation are one declaration: group by name
  // and anchor on the implementation (or the first signature when bodiless).
  const overloads = new Map<string, ts.MethodDeclaration[]>();
  for (const member of node.members) {
    if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
      const group = overloads.get(member.name.text) ?? [];
      group.push(member);
      overloads.set(member.name.text, group);
    }
  }
  for (const [methodName, group] of overloads) {
    const anchor = group.find((declaration) => declaration.body) ?? group[0];
    addMember(unit, draft, classId, methodName, anchor, group);
  }
}

function addMember(
  unit: SourceUnit,
  draft: GraphDraft,
  classId: string,
  name: string,
  anchor: ts.Declaration,
  declarations: readonly ts.Declaration[],
): void {
  const { file } = unit;
  const id = makeNodeId({ kind: "method", relativePath: file, symbol: name });
  const line = lineOf(unit, anchor);
  draft.addMethod(unit, { id, kind: "method", name, location: { file, line }, language: "typescript" }, declarations);
  draft.edges.push({
    from: classId, to: id, kind: "method", provenance: "EXTRACTED", evidence: { file, line },
  });
}
