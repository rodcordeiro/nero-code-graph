import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import type { RootGuard } from "./root-guard.js";

/** One resolution for the `imports` edges and for the checker, so that they never disagree. */
export type ModuleResolver = {
  /** For the compiler host. */
  resolve(specifier: ts.StringLiteralLike, from: ts.SourceFile): ts.ResolvedModuleFull | undefined;
  /** Absolute path of the graph source the specifier names; undefined for any other file, packages and unresolved ones. */
  localTarget(specifier: ts.StringLiteralLike, from: ts.SourceFile): string | undefined;
};

/**
 * Resolver over the options of the bound tsconfig, with a fallback for relative specifiers that the
 * configured mode rejects but a bundler or loader accepts.
 *
 * @param host compiler host that already refuses to read outside the root.
 * @param files sources of the graph, absolute.
 */
export function createModuleResolver(
  guard: RootGuard,
  files: readonly string[],
  options: ts.CompilerOptions,
  host: ts.CompilerHost,
): ModuleResolver {
  const canonical = (path: string) => host.getCanonicalFileName(resolve(path));
  const sources = new Map(files.map((file) => [canonical(file), file]));
  const sourcesByLocation = new Map(files.map((file) => [canonical(guard.realpath(file)), file]));
  // The graph lists a directory once: a path through another link to it leads to the same source.
  const sourceAt = (path: string) => sources.get(canonical(path)) ?? sourcesByLocation.get(canonical(guard.realpath(path)));
  const cache = ts.createModuleResolutionCache(guard.root, (name) => host.getCanonicalFileName(name), options);

  const resolveSpecifier: ModuleResolver["resolve"] = (specifier, from) => {
    const mode = ts.getModeForUsageLocation(from, specifier, options);
    const found = ts.resolveModuleName(specifier.text, from.fileName, options, host, cache, undefined, mode).resolvedModule;
    if (found) return { ...found, resolvedFileName: sourceAt(found.resolvedFileName) ?? found.resolvedFileName };
    // The configured mode may demand what the code omits (extension, `/index`); the bundler or loader does not.
    const loose = relativeFile(guard, from.fileName, specifier.text);
    const source = loose && sourceAt(loose);
    return source ? { resolvedFileName: source, extension: tsExtension(source), isExternalLibraryImport: false } : undefined;
  };

  return {
    resolve: resolveSpecifier,
    localTarget(specifier, from) {
      const found = resolveSpecifier(specifier, from)?.resolvedFileName;
      return found && sources.get(canonical(found));
    },
  };
}

/** File inside the root that a relative specifier names, trying the extension and `/index` it may omit. */
function relativeFile(guard: RootGuard, from: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = resolve(dirname(from), specifier);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx"), base.replace(/\.js$/, ".ts")]
    .find((path) => guard.contains(path) && statSync(path).isFile());
}

function tsExtension(path: string): ts.Extension {
  const extensions = [ts.Extension.Dts, ts.Extension.Dmts, ts.Extension.Dcts, ts.Extension.Tsx, ts.Extension.Mts, ts.Extension.Cts];
  return extensions.find((extension) => path.endsWith(extension)) ?? ts.Extension.Ts;
}
