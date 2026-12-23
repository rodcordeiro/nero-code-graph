import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-hierarchy");

/** Outgoing edges of a node as `file:line kind target provenance`, sorted. */
async function outgoing(cg: CodeGraph, nodeId: string, relationFilter: EdgeKind[]): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter });
  if (!("hops" in payload)) throw new Error(`no hops for ${nodeId}: ${JSON.stringify(payload)}`);
  return payload.hops
    .map((hop) => `${hop.evidence?.file}:${hop.evidence?.line} ${hop.kind} ${hop.to} ${hop.provenance}`)
    .sort();
}

const basesOf = (cg: CodeGraph, nodeId: string) => outgoing(cg, nodeId, ["inherits", "implements"]);
const callsFrom = (cg: CodeGraph, nodeId: string) => outgoing(cg, nodeId, ["calls"]);
const unresolvedBases = async (cg: CodeGraph) => (await cg.status()).quality?.unresolvedBases;

const externalPackage = {
  "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
  "node_modules/pkg/index.d.ts": "export declare class Client { run(): void; }\nexport interface Options { a: string }\n",
};

describe("TypeScript type hierarchy", () => {
  it("confirms local bases of classes and interfaces, evidenced at the declaration, whatever the import form", async () => {
    const cg = await graph({
      "lib/Base.ts": "export abstract class Base<T> { value?: T }\n",
      "lib/ports.ts": "export interface Port<T> { get(): T }\nexport interface Audit {}\n",
      "lib/index.ts": "export * from './Base.js';\nexport { Port as Gate } from './ports.js';\n",
      "Impl.ts": `import { Base, type Gate } from "./lib/index.js";
import * as ports from "./lib/ports.js";

export class Impl
  extends Base<string>
  implements Gate<string>, ports.Audit {
  get() { return ""; }
}
export interface Wide extends Gate<string>, ports.Audit {}
export interface FromClass extends Base<string> {}
export class LikeBase implements Base<string> {}
export class Twice implements Gate<string>, Gate<number> { get(): any {} }
`,
    });
    expect(await basesOf(cg, "class:Impl.ts#Impl")).toEqual([
      "Impl.ts:4 implements class:lib/ports.ts#Audit EXTRACTED",
      "Impl.ts:4 implements class:lib/ports.ts#Port EXTRACTED",
      "Impl.ts:4 inherits class:lib/Base.ts#Base EXTRACTED",
    ]);
    expect(await basesOf(cg, "class:Impl.ts#Wide")).toEqual([
      "Impl.ts:9 inherits class:lib/ports.ts#Audit EXTRACTED",
      "Impl.ts:9 inherits class:lib/ports.ts#Port EXTRACTED",
    ]);
    expect(await basesOf(cg, "class:Impl.ts#FromClass")).toEqual(["Impl.ts:10 inherits class:lib/Base.ts#Base EXTRACTED"]);
    expect(await basesOf(cg, "class:Impl.ts#LikeBase")).toEqual(["Impl.ts:11 implements class:lib/Base.ts#Base EXTRACTED"]);
    // The same base with other type arguments is one relation.
    expect(await basesOf(cg, "class:Impl.ts#Twice")).toEqual(["Impl.ts:12 implements class:lib/ports.ts#Port EXTRACTED"]);
    expect(await unresolvedBases(cg)).toBe(0);
  });

  it("has no relation for external and dynamic bases, and counts each reference", async () => {
    const cg = await graph({
      ...externalPackage,
      "Base.ts": "export class Base { run() {} }\nexport class Twin { run() {} }\nexport class Client {}\n",
      "Impl.ts": `import { Client, type Options } from "pkg";
import { Missing } from "not-installed";
import { Base, Twin } from "./Base.js";
const mix = <T extends new (...args: any[]) => object>(base: T): T => base;
const Chosen = Math.random() > 0.5 ? Base : Twin;
interface Shape {}
const Shape = mix(Base);
export class External extends Client implements Options { a = ""; }
export class Unknown extends Missing {}
export class Mixed extends mix(Base) {}
export class Dynamic extends Chosen {}
export class Merged extends Shape {}
export class Failure extends Error {}
`,
    });
    for (const name of ["External", "Unknown", "Mixed", "Dynamic", "Merged", "Failure"]) {
      expect(await basesOf(cg, `class:Impl.ts#${name}`), name).toEqual([]);
    }
    expect(await unresolvedBases(cg)).toBe(7);
  });

  it("follows a type alias only to a single local class or interface", async () => {
    const cg = await graph({
      "Impl.ts": `class A { x = 1; }
class B { x = 1; }
type Same<T> = T;
type Both = A & B;
type Statics = typeof A;
type Part = Partial<A>;
export class Followed implements Same<A> { x = 1; }
export class Several implements Both { x = 1; }
export interface OfStatics extends Statics {}
export interface OfPart extends Part {}
`,
    });
    expect(await basesOf(cg, "class:Impl.ts#Followed")).toEqual(["Impl.ts:7 implements class:Impl.ts#A EXTRACTED"]);
    for (const name of ["Several", "OfStatics", "OfPart"]) {
      expect(await basesOf(cg, `class:Impl.ts#${name}`), name).toEqual([]);
    }
    expect(await unresolvedBases(cg)).toBe(3);
  });

  it("never confirms a relation from or to a collapsed class id", async () => {
    const cg = await graph({
      "Port.ts": "export interface Port { a(): void }\nexport interface Port { b(): void }\nexport interface Solo {}\n",
      "Impl.ts": `import type { Port, Solo } from "./Port.js";
export class Impl implements Port { a() {} b() {} }
export function one() { class Local implements Solo {} return Local; }
export function two() { class Local {} return Local; }
`,
    });
    expect(await basesOf(cg, "class:Impl.ts#Impl")).toEqual(["Impl.ts:2 implements class:Port.ts#Port AMBIGUOUS"]);
    expect(await basesOf(cg, "class:Impl.ts#Local")).toEqual(["Impl.ts:3 implements class:Port.ts#Solo AMBIGUOUS"]);
    expect(await unresolvedBases(cg)).toBe(0);
  });
});

describe("TypeScript super calls", () => {
  it("terminates without an edge when classes extend each other", async () => {
    const cg = await graph({
      "Cycle.ts": "class A extends B { run() { super.stop(); } }\nclass B extends A { stop() {} }\n",
    });
    expect(await basesOf(cg, "class:Cycle.ts#A")).toEqual(["Cycle.ts:1 inherits class:Cycle.ts#B EXTRACTED"]);
    expect(await callsFrom(cg, "method:Cycle.ts#run")).toEqual([]);
  });

  it("confirms the member the local hierarchy provides, from anonymous classes too", async () => {
    const cg = await graph({
      "Root.ts": "export class Root { run() {} static make() {} }\n",
      "Middle.ts": "import { Root } from './Root.js';\nexport class Middle extends Root { own() {} }\n",
      "Leaf.ts": `import { Middle } from "./Middle.js";
export class Leaf extends Middle {
  run() { super.run(); [1].forEach(() => super.own()); }
  static make() { super.make(); }
  build() {
    return class extends Middle { run() { super.run(); } };
  }
}
`,
    });
    expect(await callsFrom(cg, "method:Leaf.ts#run")).toEqual([
      "Leaf.ts:3 calls method:Middle.ts#own EXTRACTED",
      "Leaf.ts:3 calls method:Root.ts#run EXTRACTED",
    ]);
    expect(await callsFrom(cg, "method:Leaf.ts#make")).toEqual(["Leaf.ts:4 calls method:Root.ts#make EXTRACTED"]);
    expect(await callsFrom(cg, "method:Leaf.ts#build")).toEqual(["Leaf.ts:6 calls method:Root.ts#run EXTRACTED"]);
  });

  it("has no edge, not even to an imported homonym, when the hierarchy leaves the local types", async () => {
    const cg = await graph({
      ...externalPackage,
      "Base.ts": "export class Base { run() {} }\n",
      "Impl.ts": `import { Client } from "pkg";
import { Missing } from "not-installed";
import { Base } from "./Base.js";
const mix = <T extends new (...args: any[]) => object>(base: T): T => base;
export class External extends Client { external() { super.run(); } }
export class Unknown extends Missing { unknown() { super.run(); } }
export class Mixed extends mix(Base) { mixed() { super.run(); } }
export class Below extends Mixed { below() { super.run(); } }
export class Literal extends Base { literal() { return { run() { super.run(); } }; } }
`,
    });
    for (const name of ["external", "unknown", "mixed", "below", "literal"]) {
      expect(await callsFrom(cg, `method:Impl.ts#${name}`), name).toEqual([]);
    }
  });
});
