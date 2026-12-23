import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/**
 * True when `candidate` is `root` or below it, by path only (links are not followed). Not the same
 * as the one of `store/project-artifact-store.ts`: this one resolves relative paths and follows the
 * case sensitivity of the platform.
 */
export function isPathInsideRoot(root: string, candidate: string): boolean {
  const relPath = relative(resolve(root), resolve(candidate));
  return relPath === "" || (!relPath.startsWith("..") && !isAbsolute(relPath));
}

/** Allowlist of the bound root: decides by the real location, so links cannot lead out of it. */
export type RootGuard = {
  /** Absolute bound root, as given (its own links are not expanded). */
  readonly root: string;
  /** True when `path` exists and both it and its real location are inside the root. */
  contains(path: string): boolean;
  /** Real location of a contained path, still expressed under `root`; other paths come back as they are. */
  realpath(path: string): string;
};

/**
 * Guard of `boundRoot`, which must exist. Locations are read from disk once per path and kept for
 * the life of the guard: use one guard per extraction.
 */
export function createRootGuard(boundRoot: string): RootGuard {
  const root = resolve(boundRoot);
  const realRoot = realpathSync.native(root);
  const known = new Map<string, string | undefined>();
  const locate = (path: string): string | undefined => {
    if (!isPathInsideRoot(root, path)) return undefined;
    if (known.has(path)) return known.get(path);
    let real: string | undefined;
    try {
      const target = realpathSync.native(path);
      if (isPathInsideRoot(realRoot, target)) real = join(root, relative(realRoot, target));
    } catch {
      /* missing or unreadable: not contained */
    }
    known.set(path, real);
    return real;
  };
  return { root, contains: (path) => locate(path) !== undefined, realpath: (path) => locate(path) ?? path };
}
