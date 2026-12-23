import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { TypescriptAstExtractor } from "../../src/extractors/typescript-ast-extractor.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes `files` to a fresh directory; the bound root is its `repo/`, anything else is outside. */
function workspace(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "ncg-ts-imports-"));
  temporary.push(dir);
  const write = (name: string, source: string) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), source);
  };
  for (const [name, source] of Object.entries(files)) write(name, source);
  const extractor = new TypescriptAstExtractor({ boundRoot: join(dir, "repo") });
  const cg = new CodeGraph({ extractor, store: new MemoryGraphStore() });
  const rebuild = () => cg.rebuild({ repoKey: "typescript-imports", rootLabel: "fixture" });
  return { dir, write, cg, rebuild };
}

async function graph(files: Record<string, string>): Promise<CodeGraph> {
  const { cg, rebuild } = workspace(files);
  await rebuild();
  return cg;
}

/** Outgoing edges as `line target provenance`, sorted. */
async function outgoing(cg: CodeGraph, nodeId: string, relation: EdgeKind): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: [relation] });
  if (!("hops" in payload)) throw new Error(`no hops for ${nodeId}: ${JSON.stringify(payload)}`);
  return payload.hops.map((hop) => `${hop.evidence?.line} ${hop.to} ${hop.provenance}`).sort();
}
const importsOf = (cg: CodeGraph, file: string) =>
  outgoing(cg, `file:${file}#${file.split("/").pop()}`, "imports");
const callsOf = (cg: CodeGraph, method: string) => outgoing(cg, `method:${method}`, "calls");

const tsconfig = (compilerOptions: object, rest: object = {}) => JSON.stringify({ compilerOptions, ...rest });
const bundler = { module: "ESNext", moduleResolution: "Bundler" };
const service = "export class Service { send(): void {} }\n";
const aliasCaller = `import { Service } from "@lib/Service";
export class Caller { go(s: Service) { s.send(); } }
`;

describe("TypeScript imports: tsconfig aliases", () => {
  it("confirms the import and the call that arrive through paths, even outside include", async () => {
    const cg = await graph({
      "repo/tsconfig.json": `// comments are valid here
${tsconfig({ ...bundler, paths: { "@lib/*": ["./lib/*"] } }, { include: ["app"] })}`,
      "repo/lib/Service.ts": service,
      "repo/other/Homonym.ts": "export class Homonym { send(): void {} }\n",
      "repo/app/Caller.ts": aliasCaller,
      "repo/tools/Outside.ts": aliasCaller,
    });
    for (const dir of ["app/Caller", "tools/Outside"]) {
      expect(await importsOf(cg, `${dir}.ts`)).toEqual(["1 file:lib/Service.ts#Service.ts EXTRACTED"]);
      expect(await callsOf(cg, `${dir}.ts#go`)).toEqual(["2 method:lib/Service.ts#send EXTRACTED"]);
    }
  });

  it("resolves baseUrl inherited from an extends inside the root", async () => {
    const cg = await graph({
      "repo/tsconfig.json": tsconfig({}, { extends: "./config/base.json" }),
      "repo/config/base.json": tsconfig({ ...bundler, baseUrl: "../src" }),
      "repo/src/lib/Service.ts": service,
      "repo/src/Caller.ts": 'import { Service } from "lib/Service";\nexport class Caller { go(s: Service) { s.send(); } }\n',
    });
    expect(await importsOf(cg, "src/Caller.ts")).toEqual(["1 file:src/lib/Service.ts#Service.ts EXTRACTED"]);
    expect(await callsOf(cg, "src/Caller.ts#go")).toEqual(["2 method:src/lib/Service.ts#send EXTRACTED"]);
  });

  it("limits an untyped call to candidates of the files imported, aliased ones included", async () => {
    const cg = await graph({
      "repo/tsconfig.json": tsconfig({ ...bundler, paths: { "@lib/*": ["./lib/*"] } }),
      "repo/lib/Service.ts": service,
      "repo/lib/Reexported.ts": "export class Reexported { send(): void {} }\n",
      "repo/Caller.ts": `import { Service } from "@lib/Service";
export * from "@lib/Reexported";
export class Caller { go(s: any) { s.send(); } }
`,
    });
    expect(await callsOf(cg, "Caller.ts#go")).toEqual(["3 method:lib/Service.ts#send AMBIGUOUS"]);
  });
});

describe("TypeScript imports: forms", () => {
  it("links barrels and import type, and nothing from node_modules", async () => {
    const cg = await graph({
      "repo/node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.ts" }',
      "repo/node_modules/pkg/index.ts": "export class Client { send(): void {} }\n",
      "repo/A.ts": "export class A {}\n",
      "repo/B.ts": "export class B {}\n",
      "repo/index.ts": `export * from "./A.js";
export { B } from "./B.js";
export * from "pkg";
import type { A } from "./A.js";
import { Client } from "pkg";
import { Client as Direct } from "./node_modules/pkg/index.js";
import "missing";
export const own = 1;
`,
    });
    expect(await importsOf(cg, "index.ts")).toEqual([
      "1 file:A.ts#A.ts EXTRACTED",
      "2 file:B.ts#B.ts EXTRACTED",
      "4 file:A.ts#A.ts EXTRACTED",
    ]);
  });

  it.each([
    ["no tsconfig", undefined],
    ["NodeNext", tsconfig({ module: "NodeNext" })],
    ["CommonJS with classic resolution", tsconfig({ module: "CommonJS", moduleResolution: "Classic" })],
    ["options without module", tsconfig({ strict: true })],
  ])("resolves every relative specifier form in an ESM package: %s", async (_name, config) => {
    const cg = await graph({
      "repo/package.json": '{ "type": "module" }',
      ...(config && { "repo/tsconfig.json": config }),
      "repo/a.ts": "export class A { a(): void {} }\n",
      "repo/b.ts": "export class B { b(): void {} }\n",
      "repo/c/index.ts": "export class C { c(): void {} }\n",
      "repo/d.ts": "export class D { d(): void {} }\n",
      "repo/Caller.ts": `import { A } from "./a.js";
import { B } from "./b";
import { C } from "./c";
import { D } from "./d.ts";
export class Caller { go(a: A, b: B, c: C, d: D) { a.a(); b.b(); c.c(); d.d(); } }
`,
    });
    expect(await importsOf(cg, "Caller.ts")).toEqual([
      "1 file:a.ts#a.ts EXTRACTED",
      "2 file:b.ts#b.ts EXTRACTED",
      "3 file:c/index.ts#index.ts EXTRACTED",
      "4 file:d.ts#d.ts EXTRACTED",
    ]);
    expect(await callsOf(cg, "Caller.ts#go")).toEqual([
      "5 method:a.ts#a EXTRACTED",
      "5 method:b.ts#b EXTRACTED",
      "5 method:c/index.ts#c EXTRACTED",
      "5 method:d.ts#d EXTRACTED",
    ]);
  });
});

describe("TypeScript imports: targets that are not sources of the graph", () => {
  it("links the source a specifier names, and nothing when it names another kind of file", async () => {
    const cg = await graph({
      "repo/tsconfig.json": tsconfig({ ...bundler, resolveJsonModule: true }),
      "repo/data.json": '{ "a": 1 }',
      "repo/plain.js": "export const plain = 1;\n",
      "repo/dist/built.ts": "export const built = 1;\n",
      "repo/both.js": "export const both = 1;\n",
      "repo/both.ts": "export const both = 1;\n",
      "repo/Caller.ts": `import data from "./data.json";
import { plain } from "./plain.js";
export { built } from "./dist/built";
import { both } from "./both.js";
`,
    });
    expect(await importsOf(cg, "Caller.ts")).toEqual(["4 file:both.ts#both.ts EXTRACTED"]);
  });
});

describe("TypeScript imports: nothing outside the bound root is read", () => {
  const link = (ws: { dir: string }, target: string, path: string) => {
    mkdirSync(dirname(join(ws.dir, path)), { recursive: true });
    symlinkSync(join(ws.dir, target), join(ws.dir, path), "junction");
  };

  // The outside config would make `@lib/*` resolve; the root one makes `lib/*` resolve on its own.
  it.each([
    ["relative path", "../outside/base.json"],
    ["path without extension", "../outside/base"],
    ["link inside the root", "./linked/base.json"],
    ["package linked into node_modules", "shared/base.json"],
    ["list with an inside config", ["../outside/base.json", "./inside.json"]],
  ])("ignores an external extends and keeps the rest of the tsconfig: %s", async (_name, target) => {
    const ws = workspace({
      "outside/base.json": tsconfig({ paths: { "@lib/*": ["./lib/*"] } }),
      "repo/inside.json": tsconfig({}),
      "repo/tsconfig.json": tsconfig({ ...bundler, baseUrl: "." }, { extends: target }),
      "repo/lib/Service.ts": service,
      "repo/Caller.ts": 'import "@lib/Service";\nimport "lib/Service";\n',
    });
    link(ws, "outside", "repo/linked");
    link(ws, "outside", "repo/node_modules/shared");
    await ws.rebuild();
    expect(await importsOf(ws.cg, "Caller.ts")).toEqual(["2 file:lib/Service.ts#Service.ts EXTRACTED"]);
  });

  it("leaves sources reached by paths, relative specifiers or links unresolved", async () => {
    const ws = workspace({
      "outside/Secret.ts": "export class Secret { send(): void {} }\n",
      "repo/tsconfig.json": tsconfig({ ...bundler, paths: { "@out/*": ["../outside/*"], "@linked/*": ["./linked/*"] } }),
      "repo/Service.ts": service,
      "repo/Caller.ts": `import { Service } from "./Service";
import { Secret as A } from "@out/Secret";
import { Secret as B } from "@linked/Secret";
import { Secret as C } from "../outside/Secret";
import { Secret as D } from "./linked/Secret";
export class Caller { go(a: A, b: B, c: C, d: D) {
  a.send();
  b.send();
  c.send();
  d.send();
} }
`,
    });
    link(ws, "outside", "repo/linked");
    await ws.rebuild();
    expect(await importsOf(ws.cg, "Caller.ts")).toEqual(["1 file:Service.ts#Service.ts EXTRACTED"]);
    // Had the checker read Secret, these calls would be resolved to a non-node and have no candidate.
    expect(await callsOf(ws.cg, "Caller.ts#go")).toEqual(
      [7, 8, 9, 10].map((line) => `${line} method:Service.ts#send AMBIGUOUS`).sort(),
    );
    const { payload } = await ws.cg.getNode("file:linked/Secret.ts#Secret.ts");
    expect(payload).toEqual({ error: "node_not_found" });
  });

  it("follows a workspace package linked inside the root to its source", async () => {
    const ws = workspace({
      "repo/packages/lib/package.json": '{ "name": "@app/lib", "types": "Service.ts" }',
      "repo/packages/lib/Service.ts": service,
      "repo/Caller.ts": 'import { Service } from "@app/lib";\nexport class Caller { go(s: Service) { s.send(); } }\n',
    });
    link(ws, "repo/packages/lib", "repo/node_modules/@app/lib");
    await ws.rebuild();
    expect(await importsOf(ws.cg, "Caller.ts")).toEqual(["1 file:packages/lib/Service.ts#Service.ts EXTRACTED"]);
    expect(await callsOf(ws.cg, "Caller.ts#go")).toEqual(["2 method:packages/lib/Service.ts#send EXTRACTED"]);
  });

  it("lists each real directory once, under its own path, whatever links to it", async () => {
    const ws = workspace({
      "repo/lib/Service.ts": service,
      "repo/dist/built/Built.ts": "export class Built { run(): void {} }\n",
      "repo/Caller.ts": `import { Service } from "./alias/Service.js";
import { Built } from "./built/Built.js";
import { Built as Same } from "./other/built/Built";
export class Caller { go(s: Service, b: Built, c: Same) {
  s.send();
  b.run();
  c.run();
} }
`,
    });
    link(ws, "repo", "repo/again");
    link(ws, "repo/lib", "repo/alias");
    link(ws, "repo/dist/built", "repo/built");
    link(ws, "repo/dist/built", "repo/other/built");
    await ws.rebuild();
    const files = (await ws.cg.load())!.nodes.filter((node) => node.kind === "file").map((node) => node.location!.file);
    expect(files.sort()).toEqual(["Caller.ts", "built/Built.ts", "lib/Service.ts"]);
    // An import through any link leads to the file that is in the graph.
    expect(await importsOf(ws.cg, "Caller.ts")).toEqual([
      "1 file:lib/Service.ts#Service.ts EXTRACTED",
      "2 file:built/Built.ts#Built.ts EXTRACTED",
      "3 file:built/Built.ts#Built.ts EXTRACTED",
    ]);
    expect(await callsOf(ws.cg, "Caller.ts#go")).toEqual([
      "5 method:lib/Service.ts#send EXTRACTED",
      "6 method:built/Built.ts#run EXTRACTED",
      "7 method:built/Built.ts#run EXTRACTED",
    ]);
  });
});

describe("TypeScript imports: tsconfig lifecycle", () => {
  it("falls back to the default options when the tsconfig is malformed", async () => {
    const cg = await graph({
      "repo/tsconfig.json": '{ "compilerOptions": { "module": "CommonJS", "paths": { "@lib/*": ["./lib/*"] } ',
      "repo/lib/Service.ts": service,
      "repo/Caller.ts": 'import "@lib/Service";\nimport { Service } from "./lib/Service.js";\nexport class Caller { go(s: Service) { s.send(); } }\n',
    });
    expect(await importsOf(cg, "Caller.ts")).toEqual(["2 file:lib/Service.ts#Service.ts EXTRACTED"]);
    expect(await callsOf(cg, "Caller.ts#go")).toEqual(["3 method:lib/Service.ts#send EXTRACTED"]);
  });

  it("goes stale when the tsconfig, or a config it extends, changes", async () => {
    const ws = workspace({ "repo/a.ts": "export const a = 1;\n", "repo/config/base.json": tsconfig({}) });
    const stale = async () => (await ws.cg.status()).stale;
    await ws.rebuild();
    expect(await stale()).toBe(false);
    ws.write("repo/tsconfig.json", tsconfig({}, { extends: "./config/base.json" }));
    expect(await stale()).toBe(true);
    await ws.rebuild();
    expect(await stale()).toBe(false);
    ws.write("repo/config/base.json", tsconfig({ baseUrl: "." }));
    expect(await stale()).toBe(true);
  });

  it("goes stale when a package.json changes how modules resolve, and not for its other fields", async () => {
    const pkg = (fields: object) => JSON.stringify({ name: "@app/lib", type: "module", ...fields });
    const ws = workspace({
      "repo/a.ts": "export const a = 1;\n",
      "repo/packages/lib/package.json": pkg({ version: "1.0.0" }),
    });
    const stale = async () => (await ws.cg.status()).stale;
    await ws.rebuild();
    ws.write("repo/packages/lib/package.json", pkg({ version: "2.0.0", scripts: { test: "vitest" } }));
    expect(await stale()).toBe(false);
    for (const fields of [
      { type: "commonjs" }, { exports: "./a.ts" }, { imports: { "#a": "./a.ts" } }, { types: "./a.ts" },
    ]) {
      ws.write("repo/packages/lib/package.json", pkg(fields));
      expect(await stale(), JSON.stringify(fields)).toBe(true);
    }
  });
});

describe("TypeScript files without import or export", () => {
  it("keep their own scope whatever the tsconfig says, so homonyms never bind across files", async () => {
    const cg = await graph({
      "repo/tsconfig.json": tsconfig({ module: "CommonJS", moduleDetection: "legacy" }),
      "repo/A.ts": "class Service { send(): void {} }\n",
      "repo/B.ts": "class Caller { go(s: Service) { s.send(); new Helper().help(); } }\nclass Helper { help(): void {} }\n",
      "repo/C.ts": "class Helper { help(): void {} }\n",
    });
    expect(await callsOf(cg, "B.ts#go")).toEqual(["1 method:B.ts#help EXTRACTED"]);
  });
});
