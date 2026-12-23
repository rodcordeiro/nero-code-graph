import type { CodeGraph } from "../../../src/codegraph/index.js";
import { TypescriptAstExtractor } from "../../../src/extractors/typescript-ast-extractor.js";
import { useExtractorGraph } from "./extractor-graph.js";

/** {@link useExtractorGraph} for TypeScript sources. */
export function useTypescriptGraph(repoKey: string): (files: Record<string, string>) => Promise<CodeGraph> {
  return useExtractorGraph(repoKey, (boundRoot) => new TypescriptAstExtractor({ boundRoot }));
}
