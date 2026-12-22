import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import ts from "typescript";

const CODE_EXTS = new Set([".ts", ".tsx", ".mts", ".cts"]);

/** TS sources under `root` (absolute paths), without dependencies and build output. */
export function listTsFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist" || name === ".nero-code-graph") {
        continue;
      }
      const full = join(dir, name);
      const st = statSync(full);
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

export function isPathInsideRoot(root: string, candidate: string): boolean {
  const relPath = relative(resolve(root), resolve(candidate));
  return relPath === "" || (!relPath.startsWith("..") && !isAbsolute(relPath));
}

/** Content-ish fingerprint of TS sources under root (path + mtime). */
export function fingerprintTsSources(root: string): string {
  const files = listTsFiles(resolve(root)).sort();
  return createHash("sha256")
    .update(files.map((f) => rel(resolve(root), f) + ":" + statSync(f).mtimeMs).join("|"))
    .digest("hex")
    .slice(0, 16);
}

/** Program over `files` that reads only inside `root` and the TypeScript default library. */
export function createBoundProgram(root: string, files: string[]): ts.Program {
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    types: [],
  };
  const host = ts.createCompilerHost(compilerOptions);
  const libraryRoot = dirname(ts.getDefaultLibFilePath(compilerOptions));
  const mayRead = (path: string) => isPathInsideRoot(root, path) ||
    (isPathInsideRoot(libraryRoot, path) && path.endsWith(".d.ts"));
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (path) => mayRead(path) ? readFile(path) : undefined;
  host.fileExists = (path) => mayRead(path) && fileExists(path);
  host.getSourceFile = (path, ...args) => mayRead(path) ? getSourceFile(path, ...args) : undefined;
  return ts.createProgram(files, compilerOptions, host);
}
