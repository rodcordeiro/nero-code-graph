import { posix } from "node:path";
import ts from "typescript";
import type { RootGuard } from "./root-guard.js";

/** What the tsconfig of the bound root contributes to the extraction. */
export type BoundTsconfig = {
  /** Only options that change module resolution or types; empty without a valid tsconfig. */
  options: ts.CompilerOptions;
  /** Text of every config read (the root one and its `extends` chain), by absolute path. */
  sources: ReadonlyMap<string, string>;
};

/**
 * Options taken from the tsconfig. Everything else (emit, `types`, `allowJs`, plugins) stays out:
 * it does not change the graph, or would widen what the program reads.
 */
const USED_OPTIONS = [
  // Module resolution. `pathsBasePath` is where the compiler keeps the folder of the config that declares `paths`.
  "baseUrl", "paths", "pathsBasePath", "rootDirs", "module", "moduleResolution", "moduleSuffixes",
  "customConditions", "resolvePackageJsonExports", "resolvePackageJsonImports", "allowImportingTsExtensions",
  "resolveJsonModule", "allowArbitraryExtensions", "esModuleInterop", "allowSyntheticDefaultImports",
  // Types.
  "target", "lib", "jsx", "jsxImportSource", "strict", "strictNullChecks", "strictFunctionTypes",
  "strictBindCallApply", "strictPropertyInitialization", "strictBuiltinIteratorReturn", "noImplicitAny",
  "noImplicitThis", "useUnknownInCatchVariables", "exactOptionalPropertyTypes", "noUncheckedIndexedAccess",
  "experimentalDecorators", "useDefineForClassFields",
] as const;

/**
 * Reads `tsconfig.json` of the bound root through the guard. An `extends` that leaves the root does
 * not exist for the parser: it is skipped and the rest of the config still applies. A missing or
 * malformed root config gives no options. `references` are not followed.
 */
export function readBoundTsconfig(guard: RootGuard): BoundTsconfig {
  const sources = new Map<string, string>();
  const host: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    fileExists: (path) => ts.sys.fileExists(path) && guard.contains(path),
    readFile: (path) => {
      const text = guard.contains(path) ? ts.sys.readFile(path) : undefined;
      if (text !== undefined) sources.set(path, text);
      return text;
    },
    // The sources are always those of `listTsFiles`: `include`, `files` and `exclude` do not restrict them.
    readDirectory: () => [],
  };
  // The parser asserts that its paths use `/`, as in every path it builds itself.
  const basePath = guard.root.replace(/\\/g, "/");
  const path = posix.join(basePath, "tsconfig.json");
  if (!host.fileExists(path)) return { options: {}, sources };
  const { config, error } = ts.readConfigFile(path, host.readFile);
  if (error || !config) return { options: {}, sources };
  const parsed = ts.parseJsonConfigFileContent(config, host, basePath, undefined, path).options;
  const options: ts.CompilerOptions = Object.fromEntries(
    USED_OPTIONS.filter((name) => parsed[name] !== undefined).map((name) => [name, parsed[name]]),
  );
  return { options, sources };
}
