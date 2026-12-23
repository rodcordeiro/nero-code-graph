import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-method-group");

/** Outgoing edges of a method as `line target provenance`, sorted. */
async function edgesFrom(cg: CodeGraph, nodeId: string, kind: EdgeKind = "dispatches"): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: [kind] });
  if (!("hops" in payload)) throw new Error(`no hops for ${nodeId}: ${JSON.stringify(payload)}`);
  return payload.hops.map((hop) => `${hop.evidence?.line} ${hop.to} ${hop.provenance}`).sort();
}

describe("TypeScript method group as callback", () => {
  it("links the registering method to each method or function passed as an argument, on the expression line", async () => {
    const cg = await graph({
      "lib.ts": `export function parse(): void {}
export const format = () => "";
export class Notifier { warn(): void {} static clean(): void {} }
`,
      "Caller.ts": `import { Notifier, format, parse as read } from "./lib.js";
export class Caller {
  constructor(private notifier: Notifier, private emitter: any) {}
  register() {
    [1].map(this.own);
    this.emitter.on("x",
      this.#hidden);
    this.emitter.on("x", this.notifier.warn);
    this.emitter.on("x", Notifier.clean);
    this.emitter.on("x", read);
    this.emitter.on("x", (format as any)!);
    new Promise(this.arrow);
  }
  own() {}
  #hidden() {}
  arrow = () => {};
}
export function boot() { [1].forEach(format); [2].forEach(format); }
`,
    });
    expect(await edgesFrom(cg, "method:Caller.ts#register")).toEqual([
      "10 method:lib.ts#parse INFERRED",
      "11 method:lib.ts#format INFERRED",
      "12 method:Caller.ts#arrow INFERRED",
      "5 method:Caller.ts#own INFERRED",
      "7 method:Caller.ts#hidden INFERRED",
      "8 method:lib.ts#warn INFERRED",
      "9 method:lib.ts#clean INFERRED",
    ]);
    expect(await edgesFrom(cg, "method:Caller.ts#boot")).toEqual(["18 method:lib.ts#format INFERRED"]);
    expect((await cg.status()).quality?.dispatchLinks).toBe(8);
  });

  it("links `m.bind(...)` once, wherever its result goes, and never as a call to m", async () => {
    const cg = await graph({
      "Caller.ts": `export class Caller {
  register(emitter: any) {
    emitter.on("x", this.own.bind(this));
    const later = this.own.bind(this);
    emitter.onDone = this.own.bind(this);
  }
  own() {}
}
`,
    });
    expect(await edgesFrom(cg, "method:Caller.ts#register")).toEqual([
      "3 method:Caller.ts#own INFERRED",
      "4 method:Caller.ts#own INFERRED",
      "5 method:Caller.ts#own INFERRED",
    ]);
    expect(await edgesFrom(cg, "method:Caller.ts#register", "calls")).toEqual([]);
    expect((await cg.status()).quality?.dispatchLinks).toBe(3);
  });

  it("links the assignment to a callback property: member, object literal handed over and JSX attribute", async () => {
    const cg = await graph({
      "Caller.tsx": `function top() {}
export class Caller {
  register(target: any) {
    target.onclick = this.own;
    target.onclick ??= top;
    target.listen({
      onOpen: this.own,
      nested: { top },
    });
    target.options = { onClose: this.own };
    return <button onClick={this.own} />;
  }
  own() {}
}
`,
    });
    expect(await edgesFrom(cg, "method:Caller.tsx#register")).toEqual([
      "10 method:Caller.tsx#own INFERRED",
      "11 method:Caller.tsx#own INFERRED",
      "4 method:Caller.tsx#own INFERRED",
      "5 method:Caller.tsx#top INFERRED",
      "7 method:Caller.tsx#own INFERRED",
      "8 method:Caller.tsx#top INFERRED",
    ]);
  });

  it("ignores homonymous locals and parameters, plain values, accessor reads and unresolved receivers", async () => {
    const cg = await graph({
      "Caller.ts": `function top() {}
export class Caller {
  count = 1;
  ignored(own: () => void, emitter: any, x: any) {
    const top = 1;
    let local: unknown = this.own;
    local = this.own;
    emitter.on(own, top, { own }, { top });
    emitter.on(this.count, this.current, x.own, missing);
    emitter.on(this.own.name, typeof this.own);
    emitter[this.own.length] = 1;
    const table = { own: this.own };
    return this.own;
  }
  own() {}
  get current() { return () => {}; }
}
`,
    });
    expect(await edgesFrom(cg, "method:Caller.ts#ignored")).toEqual([]);
  });

  it("keeps the calls of an inline arrow on the containing method, without a link", async () => {
    const cg = await graph({
      "Caller.ts": "export class Caller {\n  go() { [1].forEach(() => this.own()); }\n  own() {}\n}\n",
    });
    expect(await edgesFrom(cg, "method:Caller.ts#go")).toEqual([]);
    expect(await edgesFrom(cg, "method:Caller.ts#go", "calls")).toEqual(["2 method:Caller.ts#own EXTRACTED"]);
  });

  it("marks several declared targets and collapsed ids AMBIGUOUS; an overloaded method is one target", async () => {
    const cg = await graph({
      "A.ts": "export class A { run() {} }\n",
      "B.ts": "export class B { run() {} }\n",
      "Twins.ts": "export class One { twin() {} }\nexport class Two { twin() {} }\n",
      "Caller.ts": `import { A } from "./A.js";
import { B } from "./B.js";
import { One } from "./Twins.js";
export class Caller {
  union(either: A | B) { [1].forEach(either.run); }
  collapsed(one: One) { [1].forEach(one.twin); }
  overloaded() { [1].forEach(this.format); }
  format(x: string): void;
  format(x: number): void;
  format(x: unknown) {}
}
`,
    });
    expect(await edgesFrom(cg, "method:Caller.ts#union")).toEqual([
      "5 method:A.ts#run AMBIGUOUS",
      "5 method:B.ts#run AMBIGUOUS",
    ]);
    expect(await edgesFrom(cg, "method:Caller.ts#collapsed")).toEqual(["6 method:Twins.ts#twin AMBIGUOUS"]);
    expect(await edgesFrom(cg, "method:Caller.ts#overloaded")).toEqual(["7 method:Caller.ts#format INFERRED"]);
  });

  it("links `super.m` only to a member the local base classes provide", async () => {
    const cg = await graph({
      "Base.ts": "export class Base { run() {} }\n",
      "Caller.ts": `import { Base } from "./Base.js";
const mix = <T extends new (...args: any[]) => object>(base: T): T => base;
export class Local extends Base { local() { [1].map(super.run); } }
export class Mixed extends mix(Base) { mixed() { [1].map(super.run); } }
`,
    });
    expect(await edgesFrom(cg, "method:Caller.ts#local")).toEqual(["3 method:Base.ts#run INFERRED"]);
    expect(await edgesFrom(cg, "method:Caller.ts#mixed")).toEqual([]);
  });
});
