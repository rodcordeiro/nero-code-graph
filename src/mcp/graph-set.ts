import { readFileSync } from "node:fs";
import { z } from "zod";
import { CodeGraph } from "../codegraph/code-graph.js";
import { GraphSet } from "../codegraph/graph-set.js";
import { PathSecurityError, ProjectArtifactStore } from "../store/project-artifact-store.js";
import { resolveExtractor } from "./resolve-extractor.js";

/** One checkout of a graph set, as declared in the `NCG_GRAPH_SET` file (ADR-0007). */
export type GraphSetEntry = { repoKey: string; root: string };

export type OpenGraphSetOptions = {
  /** Allowlist (`NCG_ALLOWED_ROOTS`): every `root` must be inside one of them. */
  allowedRoots: string[];
  /** Refuse queries when any graph involved is stale, unless `allowStale`. */
  strictFreshness?: boolean;
  /** Env for extractor selection (`NCG_EXTRACTOR`); defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
};

const entriesSchema = z
  .array(z.object({
    repoKey: z.string().min(1).refine((k) => !k.includes("::"), "repoKey must not contain '::'"),
    root: z.string().min(1),
  }).strict())
  .min(1)
  .refine((list) => new Set(list.map((e) => e.repoKey)).size === list.length, "repoKey must be unique");

/**
 * Reads and validates the graph-set file named by `NCG_GRAPH_SET`: a JSON array of
 * `{ repoKey, root }`, non-empty, repoKeys unique and without `::`.
 * @throws on unreadable file, invalid JSON or invalid entries.
 */
export function readGraphSetFile(path: string): GraphSetEntry[] {
  const parsed = entriesSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) {
    throw new Error(`invalid NCG_GRAPH_SET file: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  return parsed.data;
}

/**
 * Opens every checkout of a graph set: each `root` goes through the allowlist and path resolution
 * of `ProjectArtifactStore` and gets its own extractor, artifact and `CodeGraph`.
 * @throws `PathSecurityError` naming the repoKey (no path; the store's error as `cause`) when a root
 *   is missing or outside the allowlist (fails closed).
 */
export function openGraphSet(entries: GraphSetEntry[], options: OpenGraphSetOptions): GraphSet {
  const valid = entriesSchema.parse(entries);
  const members = valid.map(({ repoKey, root }) => {
    let store: ProjectArtifactStore;
    try {
      store = new ProjectArtifactStore({ boundRoot: root, allowedRoots: options.allowedRoots });
    } catch (e) {
      if (!(e instanceof PathSecurityError)) throw e;
      // Reason only (text before the path): no absolute path reaches a tool response (security rule 6).
      throw new PathSecurityError(`graph set checkout '${repoKey}' refused: ${e.message.replace(/:\s.*$/s, "")}`, { cause: e });
    }
    const { extractor } = resolveExtractor({ boundRoot: store.boundRootReal, env: options.env });
    const codeGraph = new CodeGraph({
      extractor,
      store,
      backend: "project_artifact",
      strictFreshness: options.strictFreshness,
    });
    return { repoKey, codeGraph };
  });
  return new GraphSet(members, options.strictFreshness ?? false);
}

