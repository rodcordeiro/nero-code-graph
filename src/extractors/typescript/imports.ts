import ts from "typescript";
import { makeNodeId } from "../../contracts/node-id.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";
import type { ModuleResolver } from "./module-resolver.js";
import { rel } from "./program.js";

/**
 * Adds the `imports` edges of the file: `import` and `export ... from` of local modules.
 *
 * @returns absolute paths of the imported local files: the reach of unresolved call candidates.
 * Re-exported files stay out, because a re-export brings no name into this file.
 */
export function collectImports(unit: SourceUnit, draft: GraphDraft, root: string, modules: ModuleResolver): Set<string> {
  const imported = new Set<string>();
  const visit = (node: ts.Node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : undefined;
    const target = specifier && ts.isStringLiteral(specifier) ? modules.localTarget(specifier, unit.sf) : undefined;
    if (target) {
      if (ts.isImportDeclaration(node)) imported.add(target);
      const targetRel = rel(root, target);
      draft.edges.push({
        from: unit.fileId,
        to: makeNodeId({ kind: "file", relativePath: targetRel, symbol: targetRel.split("/").pop()! }),
        kind: "imports",
        provenance: "EXTRACTED",
        evidence: { file: unit.file, line: lineOf(unit, node) },
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(unit.sf);
  return imported;
}
