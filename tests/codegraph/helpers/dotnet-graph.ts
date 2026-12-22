import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../../src/codegraph/index.js";
import { DotnetAstExtractor, type DotnetAstExtractorOptions } from "../../../src/extractors/dotnet-ast-extractor.js";

/**
 * Builder of C# graphs through the public CodeGraph seam with the real extractor: each call writes
 * `files` (relative path → source; folders are created) to a fresh temporary bound root and rebuilds into an in-memory store.
 * Call it at the top level of a test file: it registers an `afterEach` that removes the roots.
 *
 * @param repoKey `target.repoKey` of the built graphs (also the temporary directory prefix).
 * @param options extractor options other than `boundRoot` (e.g. `entrypointAttributes`).
 * @returns `graph(files)`, resolving to the rebuilt `CodeGraph`.
 */
export function useDotnetGraph(
  repoKey: string,
  options: Omit<DotnetAstExtractorOptions, "boundRoot"> = {},
): (files: Record<string, string>) => Promise<CodeGraph> {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  return async (files) => {
    const root = mkdtempSync(join(tmpdir(), `ncg-${repoKey}-`));
    roots.push(root);
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), source);
    }
    const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ ...options, boundRoot: root }), store: new MemoryGraphStore() });
    await cg.rebuild({ repoKey, rootLabel: "fixture" });
    return cg;
  };
}
