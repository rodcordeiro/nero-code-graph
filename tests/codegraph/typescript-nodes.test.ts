import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-nodes");

async function edges(cg: CodeGraph, nodeId: string, direction: "incoming" | "outgoing", relations: EdgeKind[]) {
  const { payload } = await cg.getNeighbors({ nodeId, direction, relationFilter: relations });
  if (!("hops" in payload)) throw new Error(`no hops for ${nodeId}: ${JSON.stringify(payload)}`);
  return payload.hops;
}

/** Outgoing `calls` of a method as `line target provenance`, sorted. */
async function callsFrom(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const hops = await edges(cg, nodeId, "outgoing", ["calls"]);
  return hops.map((hop) => `${hop.evidence?.line} ${hop.to} ${hop.provenance}`).sort();
}

/** What a file or class contains, as `line relation target`, in source order. */
async function contents(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const hops = await edges(cg, nodeId, "outgoing", ["contains", "method"]);
  return hops
    .sort((a, b) => a.evidence!.line - b.evidence!.line)
    .map((hop) => `${hop.evidence!.line} ${hop.kind} ${hop.to}`);
}

const target = "export class Target { hit(): void {} }\n";

describe("TypeScript class members as nodes", () => {
  it("publishes #private methods, accessors and function properties, which own and receive calls", async () => {
    const cg = await graph({
      "Target.ts": target,
      "Service.ts": `import { Target } from "./Target.js";
export class Service {
  constructor(private target: Target) {}
  #secret() { this.target.hit(); }
  get handler() { this.target.hit(); return () => {}; }
  set handler(value) { this.target.hit(); }
  arrow = () => { this.target.hit(); };
  static wrapped = (function () { new Target().hit(); }) as () => void;
  plain = 1;
  go() {
    this.#secret();
    this.handler();
    this.arrow();
    Service.wrapped();
  }
}
`,
    });
    expect(await contents(cg, "class:Service.ts#Service")).toEqual([
      "4 method method:Service.ts#secret",
      "5 method method:Service.ts#handler",
      "7 method method:Service.ts#arrow",
      "8 method method:Service.ts#wrapped",
      "10 method method:Service.ts#go",
    ]);
    expect(await callsFrom(cg, "method:Service.ts#go")).toEqual([
      "11 method:Service.ts#secret EXTRACTED",
      "12 method:Service.ts#handler EXTRACTED",
      "13 method:Service.ts#arrow EXTRACTED",
      "14 method:Service.ts#wrapped EXTRACTED",
    ]);
    const hits = await edges(cg, "method:Target.ts#hit", "incoming", ["calls"]);
    expect(hits.map((hop) => `${hop.evidence?.line} ${hop.from} ${hop.provenance}`).sort()).toEqual([
      "4 method:Service.ts#secret EXTRACTED",
      "5 method:Service.ts#handler EXTRACTED",
      "6 method:Service.ts#handler EXTRACTED",
      "7 method:Service.ts#arrow EXTRACTED",
      "8 method:Service.ts#wrapped EXTRACTED",
    ]);
  });

  it("publishes an overloaded method once, on its implementation, or on the first signature when abstract", async () => {
    const cg = await graph({
      "Service.ts": `export abstract class Service {
  send(): void;
  send(x: number): void;
  send(x?: number): void {}
  abstract run(): void;
  abstract run(x: number): void;
}
`,
      "Caller.ts": `import { Service } from "./Service.js";
export function go(service: Service) { service.send(1); }
`,
    });
    expect(await contents(cg, "class:Service.ts#Service")).toEqual([
      "4 method method:Service.ts#send", "5 method method:Service.ts#run",
    ]);
    expect((await cg.getNode("method:Service.ts#send")).payload)
      .toEqual({ node: expect.objectContaining({ location: { file: "Service.ts", line: 4 } }) });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual(["2 method:Service.ts#send EXTRACTED"]);
  });

  it("collapses #x with x and static with instance homonyms, which are never confirmed", async () => {
    const cg = await graph({
      "Service.ts": `export class Service {
  #x() {}
  x() {}
  static y() {}
  y() {}
  go() { this.#x(); this.y(); }
}
`,
    });
    expect(await callsFrom(cg, "method:Service.ts#go")).toEqual([
      "6 method:Service.ts#x AMBIGUOUS", "6 method:Service.ts#y AMBIGUOUS",
    ]);
  });

  it("does not attribute decorators to the method they decorate", async () => {
    const cg = await graph({
      "Service.ts": `function auth(): any {}
export class Service {
  @auth()
  go() { auth(); }
}
`,
    });
    const hops = await edges(cg, "method:Service.ts#auth", "incoming", ["calls"]);
    expect(hops.map((hop) => `${hop.evidence?.line} ${hop.from} ${hop.provenance}`)).toEqual([
      "4 method:Service.ts#go EXTRACTED",
    ]);
  });
});

describe("TypeScript interface members as nodes", () => {
  it("points a call through a port to the interface member, never to an implementation", async () => {
    const cg = await graph({
      "Port.ts": `type Callback = (x: number) => void;
export interface Port {
  save(x: number): void;
  save(x: string): void;
  onDone: () => void;
  onFail?: Callback | null;
  size: number;
}
`,
      "Impl.ts": `import type { Port } from "./Port.js";
export class Impl implements Port { save() {} onDone = () => {}; size = 0; }
`,
      "Caller.ts": `import type { Port } from "./Port.js";
import { Impl } from "./Impl.js";
export class Caller {
  constructor(private port: Port) {}
  go() {
    this.port.save(1);
    this.port.onDone();
    this.port.onFail?.(1);
  }
}
`,
    });
    expect(await contents(cg, "file:Port.ts#Port.ts")).toEqual(["2 contains class:Port.ts#Port"]);
    expect(await contents(cg, "class:Port.ts#Port")).toEqual([
      "3 method method:Port.ts#save", "5 method method:Port.ts#onDone", "6 method method:Port.ts#onFail",
    ]);
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual([
      "6 method:Port.ts#save EXTRACTED",
      "7 method:Port.ts#onDone EXTRACTED",
      "8 method:Port.ts#onFail EXTRACTED",
    ]);
  });

  it("never confirms members of a class node merged from several declarations in one file", async () => {
    const cg = await graph({
      "Merged.ts": `export interface Foo { a(): void }
export class Foo { b() {} }
export function one() { class Same { c() {} } new Same().c(); }
export function two() { class Same { d() {} } new Same().d(); }
`,
      "Caller.ts": `import { Foo } from "./Merged.js";
export class Caller { go(foo: Foo) {
  foo.a();
  foo.b();
} }
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual([
      "3 method:Merged.ts#a AMBIGUOUS", "4 method:Merged.ts#b AMBIGUOUS",
    ]);
    expect(await callsFrom(cg, "method:Merged.ts#one")).toEqual(["3 method:Merged.ts#c AMBIGUOUS"]);
  });

  it("confirms a member of an interface merged across files only when one node declares it", async () => {
    const cg = await graph({
      "One.d.ts": "interface Shared { both(): void; first(): void }\n",
      "Two.d.ts": "interface Shared { both(x: number): void }\n",
      "Caller.ts": `export class Caller { go(shared: Shared) {
  shared.both();
  shared.first();
} }
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual([
      "2 method:One.d.ts#both AMBIGUOUS", "2 method:Two.d.ts#both AMBIGUOUS", "3 method:One.d.ts#first EXTRACTED",
    ]);
  });
});

describe("TypeScript top-level functions as nodes", () => {
  it("publishes module-level functions under the file, not nested ones", async () => {
    const cg = await graph({
      "lib.ts": `export function over(x: string): void;
export function over(x: number): void;
export function over(x: unknown) { arrow(); }
export const arrow = () => {}, wrapped = (function () { arrow(); }) satisfies () => void;
export let later = async () => { const nested = () => arrow(); function inner() { arrow(); } nested(); inner(); };
export const value = 1, made = [1].map(() => 2);
export default function main() { over(1); }
if (value) { function blocked() {} } var old = () => {};
arrow();
`,
      "index.ts": "export { default as start, over as renamed } from './lib.js';\n",
      "use.ts": `import run, * as lib from "./lib.js";
import { renamed, start } from "./index.js";
export function use() {
  run();
  lib.wrapped();
  renamed(1);
  start();
}
`,
    });
    expect(await contents(cg, "file:lib.ts#lib.ts")).toEqual([
      "3 contains method:lib.ts#over",
      "4 contains method:lib.ts#arrow",
      "4 contains method:lib.ts#wrapped",
      "5 contains method:lib.ts#later",
      "7 contains method:lib.ts#main",
    ]);
    expect(await callsFrom(cg, "method:use.ts#use")).toEqual([
      "4 method:lib.ts#main EXTRACTED",
      "5 method:lib.ts#wrapped EXTRACTED",
      "6 method:lib.ts#over EXTRACTED",
      "7 method:lib.ts#main EXTRACTED",
    ]);
    const callers = await edges(cg, "method:lib.ts#arrow", "incoming", ["calls"]);
    expect(callers.map((hop) => `${hop.evidence?.line} ${hop.from} ${hop.provenance}`).sort()).toEqual([
      "3 method:lib.ts#over EXTRACTED", "4 method:lib.ts#wrapped EXTRACTED", "5 method:lib.ts#later EXTRACTED",
    ]);
  });

  it("collapses a function with a homonymous class method of the file", async () => {
    const cg = await graph({
      "both.ts": "export function run() {}\nexport class A { run() {} }\nexport function go() { run(); }\n",
    });
    expect(await callsFrom(cg, "method:both.ts#go")).toEqual(["3 method:both.ts#run AMBIGUOUS"]);
  });

  it("offers neither functions nor #private methods as candidates of an untyped receiver", async () => {
    const cg = await graph({
      "lib.ts": "export function send() {}\n",
      "Hidden.ts": "export class Hidden { #send() {} }\n",
      "Service.ts": "export class Service { send() {} }\n",
      "use.ts": `import { send } from "./lib.js";
import { Hidden } from "./Hidden.js";
import { Service } from "./Service.js";
export function use(x: any) { x.send(); }
`,
    });
    expect(await callsFrom(cg, "method:use.ts#use")).toEqual(["4 method:Service.ts#send AMBIGUOUS"]);
  });

  it("does not confirm calls to an unresolved import", async () => {
    const cg = await graph({
      "lib.ts": "export function other() {}\n",
      "use.ts": `import { missing } from "./lib.js";
import { external } from "not-installed";
export function use() { missing(); external(); }
`,
    });
    expect(await callsFrom(cg, "method:use.ts#use")).toEqual([]);
  });

  it("resolves a function to its own file when another file without imports declares the same name", async () => {
    const cg = await graph({
      "a.ts": "const helper = () => 1;\n",
      "b.ts": "const helper = () => 2;\nfunction run() { helper(); }\n",
    });
    expect(await callsFrom(cg, "method:b.ts#run")).toEqual(["2 method:b.ts#helper EXTRACTED"]);
  });
});
