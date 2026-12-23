import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-certainty");

/** Outgoing edges of a method as `line target provenance`, sorted. */
async function edgesFrom(cg: CodeGraph, symbol: string, kind: EdgeKind = "calls"): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId: `method:${symbol}`, direction: "outgoing", relationFilter: [kind] });
  if (!("hops" in payload)) throw new Error(`no hops for ${symbol}: ${JSON.stringify(payload)}`);
  return payload.hops.map((hop) => `${hop.evidence?.line} ${hop.to.replace("method:", "")} ${hop.provenance}`).sort();
}

describe("TypeScript certainty: a mapped type declares nothing of its own", () => {
  const a = "export class A { m(): Promise<string> { return Promise.resolve(''); } }\n";

  it("marks calls through a mapped type AMBIGUOUS, wherever the mapped type hides", async () => {
    const cg = await graph({
      "A.ts": a,
      "Caller.ts": `import { A } from "./A.js";
type Remote<T> = { [K in keyof T]: () => Promise<string> };
interface Named extends Pick<A, "m"> {}
const fake: Remote<A> = { m: async () => "" };
export function remote() { fake.m(); }
export function pick(x: Pick<A, "m">) { x.m(); }
export function partial(x?: Partial<A>) { x?.m?.(); }
export function readonly(x: Readonly<A>) { x["m"](); }
export function mixed(x: Omit<A, "z"> & { z: number }) { x.m(); }
export function inherited(x: Named) { x.m(); }
export function generic<T extends Pick<A, "m">>(x: T) { x.m(); }
`,
    });
    const found = await Promise.all(["remote", "pick", "partial", "readonly", "mixed", "inherited", "generic"]
      .map((name) => edgesFrom(cg, `Caller.ts#${name}`)));
    expect(found).toEqual([5, 6, 7, 8, 9, 10, 11].map((line) => [`${line} A.ts#m AMBIGUOUS`]));
  });

  it("does the same for a method group", async () => {
    const cg = await graph({
      "A.ts": a,
      "Caller.ts": `import { A } from "./A.js";
export function mapped(on: any, x: Pick<A, "m">) { on(x.m); }
export function direct(on: any, x: A) { on(x.m); }
`,
    });
    expect(await edgesFrom(cg, "Caller.ts#mapped", "dispatches")).toEqual(["2 A.ts#m AMBIGUOUS"]);
    expect(await edgesFrom(cg, "Caller.ts#direct", "dispatches")).toEqual(["3 A.ts#m INFERRED"]);
  });

  it("keeps members of instantiated generic classes, own or inherited, EXTRACTED", async () => {
    const cg = await graph({
      "Repo.ts": `export class Base<T> { find(): T | undefined { return undefined; } }
export class Repo<T> extends Base<T> { save(x: T) {} }
`,
      "Caller.ts": `import { Repo } from "./Repo.js";
export function go(repo: Repo<string>) {
  repo.save("");
  repo.find();
}
export function bounded<T extends Repo<string>>(repo: T) { repo.find(); }
export function beside(repo: Repo<string> & Pick<Date, "getTime">) { repo.find(); }
`,
    });
    expect(await edgesFrom(cg, "Caller.ts#go")).toEqual(["3 Repo.ts#save EXTRACTED", "4 Repo.ts#find EXTRACTED"]);
    expect(await edgesFrom(cg, "Caller.ts#bounded")).toEqual(["6 Repo.ts#find EXTRACTED"]);
    // The mapped half of the intersection does not provide `find`.
    expect(await edgesFrom(cg, "Caller.ts#beside")).toEqual(["7 Repo.ts#find EXTRACTED"]);
  });
});

describe("TypeScript certainty: a reassigned target may run other code", () => {
  it("marks calls and method groups of a reassigned `let` AMBIGUOUS, in every form of assignment", async () => {
    const cg = await graph({
      "lib.ts": `const other = () => {};
export let plain = () => {};
export let nested = () => {};
export let short = () => {};
export let listed = () => {};
export let looped = () => {};
export let kept = () => {};
export function swap(source: any) {
  (plain) = other;
  ({ a: { nested = other }, short } = source);
  [listed] = [other];
  for (looped of [other]) {}
  const kept = source; source.kept = kept;
}
`,
      "Caller.ts": `import { plain, nested, short, listed, looped, kept } from "./lib.js";
export function go() {
  plain();
  nested();
  short();
  listed();
  looped();
  kept();
}
export function register(on: any) { on(plain); on(kept); }
`,
    });
    expect(await edgesFrom(cg, "Caller.ts#go")).toEqual([
      "3 lib.ts#plain AMBIGUOUS",
      "4 lib.ts#nested AMBIGUOUS",
      "5 lib.ts#short AMBIGUOUS",
      "6 lib.ts#listed AMBIGUOUS",
      "7 lib.ts#looped AMBIGUOUS",
      "8 lib.ts#kept EXTRACTED",
    ]);
    expect(await edgesFrom(cg, "Caller.ts#register", "dispatches")).toEqual([
      "10 lib.ts#kept INFERRED",
      "10 lib.ts#plain AMBIGUOUS",
    ]);
  });

  it("marks a function property AMBIGUOUS when any file reassigns it, and only that one", async () => {
    const cg = await graph({
      "A.ts": `export class A<T> {
  own = (x?: T) => {};
  outside = () => {};
  kept = () => {};
  constructor(other?: () => void) { if (other) this.own = other; this.bound = this.bound.bind(this); }
  bound() {}
}
`,
      "Caller.ts": `import { A } from "./A.js";
export function go(a: A<string>) {
  a.own();
  a.outside();
  a.kept();
  a.bound();
}
`,
      "Z.ts": `import { A } from "./A.js";
export function patch(a: A<number>) { a["outside"] = () => {}; const { kept } = a; }
`,
    });
    expect(await edgesFrom(cg, "Caller.ts#go")).toEqual([
      "3 A.ts#own AMBIGUOUS",
      "4 A.ts#outside AMBIGUOUS",
      "5 A.ts#kept EXTRACTED",
      // Rebinding a declared method in the constructor is an idiom, not a replacement.
      "6 A.ts#bound EXTRACTED",
    ]);
  });
});

describe("TypeScript certainty: a barrel with conflicting `export *`", () => {
  const modules = {
    "a.ts": "export function f() {}\nexport function only() {}\n",
    "b.ts": "export function f() {}\n",
    "barrel.ts": "export * from './a.js';\nexport * from './b.js';\n",
  };

  it("gives every module that exports the name, never one of them as certain", async () => {
    const cg = await graph({
      ...modules,
      "outer.ts": "export { f as renamed } from './barrel.js';\n",
      "Caller.ts": `import { f as g, only } from "./barrel.js";
import { renamed } from "./outer.js";
import * as all from "./barrel.js";
export function named() { g(); }
export function chained() { renamed(); }
export function namespaced() { all.f(); }
export function register(on: any) { on(g); }
export function single() { only(); all.only(); }
`,
    });
    const both = (line: number) => [`${line} a.ts#f AMBIGUOUS`, `${line} b.ts#f AMBIGUOUS`];
    expect(await edgesFrom(cg, "Caller.ts#named")).toEqual(both(4));
    expect(await edgesFrom(cg, "Caller.ts#chained")).toEqual(both(5));
    expect(await edgesFrom(cg, "Caller.ts#namespaced")).toEqual(both(6));
    expect(await edgesFrom(cg, "Caller.ts#register", "dispatches")).toEqual(both(7));
    expect(await edgesFrom(cg, "Caller.ts#single")).toEqual(["8 a.ts#only EXTRACTED"]);
  });

  it("keeps the call EXTRACTED when the barrel picks one or both paths lead to the same function", async () => {
    const cg = await graph({
      ...modules,
      "picked.ts": "export * from './a.js';\nexport * from './b.js';\nexport { f } from './b.js';\n",
      "again.ts": "export * from './a.js';\nexport * from './diamond.js';\n",
      "diamond.ts": "export * from './a.js';\nexport * from './again.js';\n",
      "Caller.ts": `import { f as picked } from "./picked.js";
import { f as same } from "./diamond.js";
export function go() {
  picked();
  same();
}
`,
    });
    expect(await edgesFrom(cg, "Caller.ts#go")).toEqual(["4 b.ts#f EXTRACTED", "5 a.ts#f EXTRACTED"]);
  });
});
