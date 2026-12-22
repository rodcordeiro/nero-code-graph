import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { createModuleResolver, type ModuleResolver } from "./module-resolver.js";
import { createRootGuard, isPathInsideRoot } from "./root-guard.js";
import { readBoundTsconfig } from "./tsconfig.js";

const CODE_EXTS = new Set([".ts", ".tsx", ".mts", ".cts"]);

/** TS sources under `root` (absolute paths), without dependencies, build output and links that leave `root`. */
export function listTsFiles(root: string): string[] {
  const guard = createRootGuard(root);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const { name } = entry;
      if (name === "node_modules" || name === "dist" || name === ".nero-code-graph") {
        continue;
      }
      const full = join(dir, name);
      if (entry.isSymbolicLink() && !guard.contains(full)) continue;
      const st = entry.isSymbolicLink() ? statSync(full) : entry;
      if (st.isDirectory()) walk(full);
      else if (CODE_EXTS.has(extname(name))) out.push(full);
    }
  };
  walk(root);
  return out;
}

/** Path relative to `root`, with `/`. */
export function rel(root: string, abs: string): string {
  return relative(root, abs).replace(/\\/g, "/");
}

/** Fingerprint of the TS sources under root (path + mtime) and of the tsconfig files in effect (path + text). */
export function fingerprintTsSources(boundRoot: string): string {
  const root = resolve(boundRoot);
  const files = listTsFiles(root).sort();
  const configs = [...readBoundTsconfig(createRootGuard(root)).sources].map(([path, text]) => rel(root, path) + ":" + text);
  return createHash("sha256")
    .update([...files.map((f) => rel(root, f) + ":" + statSync(f).mtimeMs), ...configs.sort()].join("|"))
    .digest("hex")
    .slice(0, 16);
}

/** Options without a tsconfig; `module` and `moduleResolution` give way together, as one depends on the other. */
const DEFAULT_MODULE: ts.CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
};

/**
 * Program over `files` with the tsconfig of `root`. It reads only inside `root` (by real location)
 * and the TypeScript default library.
 */
export function createBoundProgram(root: string, files: string[]): { program: ts.Program; modules: ModuleResolver } {
  const guard = createRootGuard(root);
  const configured = readBoundTsconfig(guard).options;
  const definesModule = configured.module !== undefined || configured.moduleResolution !== undefined;
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.Latest,
    ...(!definesModule && DEFAULT_MODULE),
    ...configured,
    // Files without import/export would share one global scope and bind homonyms of other files.
    moduleDetection: ts.ModuleDetectionKind.Force,
    noEmit: true,
    types: [],
  };
  const host = ts.createCompilerHost(compilerOptions);
  const libraryRoot = dirname(ts.getDefaultLibFilePath(compilerOptions));
  const mayRead = (path: string) => guard.contains(path) ||
    (isPathInsideRoot(libraryRoot, path) && path.endsWith(".d.ts"));
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (path) => mayRead(path) ? readFile(path) : undefined;
  host.fileExists = (path) => mayRead(path) && fileExists(path);
  host.getSourceFile = (path, ...args) => mayRead(path) ? getSourceFile(path, ...args) : undefined;
  host.directoryExists = (path) => guard.contains(path) && ts.sys.directoryExists(path);
  host.getDirectories = (path) => guard.contains(path) ? ts.sys.getDirectories(path) : [];
  host.realpath = (path) => guard.realpath(path);
  host.getCurrentDirectory = () => root;
  const modules = createModuleResolver(guard, files, compilerOptions, host);
  host.resolveModuleNameLiterals = (specifiers, _path, _redirect, _options, from) =>
    specifiers.map((specifier) => ({ resolvedModule: modules.resolve(specifier, from) }));
  return { program: ts.createProgram(files, compilerOptions, host), modules };
}
