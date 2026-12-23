import type { CodeGraph } from "../../../src/codegraph/index.js";
import { DotnetAstExtractor, type DotnetAstExtractorOptions } from "../../../src/extractors/dotnet-ast-extractor.js";
import { useExtractorGraph } from "./extractor-graph.js";

/**
 * {@link useExtractorGraph} for C# sources.
 *
 * @param options extractor options other than `boundRoot` (e.g. `entrypointAttributes`).
 */
export function useDotnetGraph(
  repoKey: string,
  options: Omit<DotnetAstExtractorOptions, "boundRoot"> = {},
): (files: Record<string, string>) => Promise<CodeGraph> {
  return useExtractorGraph(repoKey, (boundRoot) => new DotnetAstExtractor({ ...options, boundRoot }));
}
