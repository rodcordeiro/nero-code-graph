import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { makeNodeId } from "../../contracts/node-id.js";
import { lineOf, type GraphDraft, type SourceUnit } from "./graph-draft.js";
import { isPathInsideRoot, rel } from "./program.js";

function resolveImport(fromFile: string, spec: string, root: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
    base.replace(/\.js$/, ".ts"),
  ];
  for (const c of candidates) {
    try {
      if (statSync(c).isFile() && isPathInsideRoot(root, c)) return c;
    } catch {
      /* continue */
    }
  }
  return null;
}

/**
 * Adds the `imports` edges of the file.
 *
 * @returns absolute paths of the imported local files: the reach of unresolved call candidates.
 */
export function collectImports(unit: SourceUnit, draft: GraphDraft, root: string): Set<string> {
  const imported = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const target = resolveImport(unit.abs, (node.moduleSpecifier as ts.StringLiteral).text, root);
      if (target) {
        imported.add(target);
        const targetRel = rel(root, target);
        draft.edges.push({
          from: unit.fileId,
          to: makeNodeId({ kind: "file", relativePath: targetRel, symbol: targetRel.split("/").pop()! }),
          kind: "imports",
          provenance: "EXTRACTED",
          evidence: { file: unit.file, line: lineOf(unit, node) },
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(unit.sf);
  return imported;
}
