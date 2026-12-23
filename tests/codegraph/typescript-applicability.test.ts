import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-applicability");

/** Outgoing `calls` of a method as `line target provenance`, sorted. */
async function callsFrom(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: ["calls"] });
  if (!("hops" in payload)) throw new Error(`no hops for ${nodeId}: ${JSON.stringify(payload)}`);
  return payload.hops.map((hop) => `${hop.evidence?.line} ${hop.to} ${hop.provenance}`).sort();
}

const unresolved = async (cg: CodeGraph) => (await cg.status()).quality?.unresolvedCalls;
const none = { untypedReceiver: 0, externalType: 0, noLocalCandidate: 0, discardedIncompatible: 0 };

describe("TypeScript applicability filter on unresolved receivers via CodeGraph", () => {
  it("keeps only candidates whose required, optional, default and rest parameters fit the arguments", async () => {
    const cg = await graph({
      "Pair.ts": "export class Pair { save(a: number, b: number) {} }\n",
      "Optional.ts": "export class Optional { save(a: number, b?: number) {} }\n",
      "Default.ts": "export class Default { save(a = 1, b = 2) {} }\n",
      "Rest.ts": "export class Rest { save(a: number, ...rest: number[]) {} }\n",
      "Void.ts": "export class Void { save(a: number | void) {} }\n",
      "This.ts": "export class This { save(this: This, a: number) {} }\n",
      "Caller.ts": `import "./Pair.js"; import "./Optional.js"; import "./Default.js"; import "./Rest.js"; import "./This.js"; import "./Void.js";
export class Caller {
  none(x: any) { x.save(); }
  one(x: any) { x.save(1); }
  two(x: any) { x.save(1, 2); }
  three(x: any) { x.save(1, 2, 3); }
  spread(x: any, all: number[]) { x.save(...all); }
}
`,
    });
    const to = (line: number, ...names: string[]) => names.map((name) => `${line} method:${name}.ts#save AMBIGUOUS`);
    expect(await callsFrom(cg, "method:Caller.ts#none")).toEqual(to(3, "Default", "Void"));
    expect(await callsFrom(cg, "method:Caller.ts#one")).toEqual(to(4, "Default", "Optional", "Rest", "This", "Void"));
    expect(await callsFrom(cg, "method:Caller.ts#two")).toEqual(to(5, "Default", "Optional", "Pair", "Rest"));
    expect(await callsFrom(cg, "method:Caller.ts#three")).toEqual(to(6, "Rest"));
    expect(await callsFrom(cg, "method:Caller.ts#spread")).toEqual(to(7, "Default", "Optional", "Pair", "Rest", "This", "Void"));
    expect(await unresolved(cg)).toEqual(none);
  });

  it("accepts a collapsed id when any signature a caller can see fits, never the overload implementation", async () => {
    const cg = await graph({
      "Overloaded.ts": `export class Overloaded {
  send(a: number): void;
  send(a: number, b: number, c: number): void;
  send(...all: number[]): void {}
}
`,
      "Homonyms.ts": `export class One { send(a: number) {} }
export class Two { send(a: number, b: number) {} }
`,
      // Neither the free function nor the `#private` homonym is reachable through a receiver.
      "Hidden.ts": `export function send(a: number, b: number) {}
export class Hidden { send(a: number) {} #send(a: number, b: number) {} }
`,
      "Caller.ts": `import "./Overloaded.js"; import "./Homonyms.js"; import "./Hidden.js";
export class Caller {
  one(x: any) { x.send(1); }
  two(x: any) { x.send(1, 2); }
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#one")).toEqual([
      "3 method:Hidden.ts#send AMBIGUOUS", "3 method:Homonyms.ts#send AMBIGUOUS", "3 method:Overloaded.ts#send AMBIGUOUS",
    ]);
    expect(await callsFrom(cg, "method:Caller.ts#two")).toEqual(["4 method:Homonyms.ts#send AMBIGUOUS"]);
  });

  it("reads the signature of function properties and interface members, and keeps a member without one", async () => {
    const cg = await graph({
      "Arrow.ts": "export class Arrow { run = (a: number) => {}; }\n",
      "Port.ts": "type Handler = (a: number) => void;\nexport interface Port { run?: Handler }\n",
      "Accessor.ts": "export class Accessor { get run(): any { return null; } }\n",
      "Caller.ts": `import "./Arrow.js"; import "./Port.js"; import "./Accessor.js";
export class Caller {
  none(x: any) { x.run(); }
  one(x: any) { x.run(1); }
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#none")).toEqual(["3 method:Accessor.ts#run AMBIGUOUS"]);
    expect(await callsFrom(cg, "method:Caller.ts#one")).toEqual([
      "4 method:Accessor.ts#run AMBIGUOUS", "4 method:Arrow.ts#run AMBIGUOUS", "4 method:Port.ts#run AMBIGUOUS",
    ]);
  });

  it("drops non-generic candidates of a call with explicit type arguments, even with a spread", async () => {
    const cg = await graph({
      "Plain.ts": "export class Plain { get(...keys: string[]) {} }\n",
      "Typed.ts": "export class Typed { get<T>(...keys: string[]): T { return null as T; } }\n",
      "Caller.ts": `import "./Plain.js"; import "./Typed.js";
export class Caller {
  explicit(x: any) { x.get<number>("k"); }
  spread(x: any, keys: string[]) { x.get<number>(...keys); }
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#explicit")).toEqual(["3 method:Typed.ts#get AMBIGUOUS"]);
    expect(await callsFrom(cg, "method:Caller.ts#spread")).toEqual(["4 method:Typed.ts#get AMBIGUOUS"]);
  });
});

describe("TypeScript unresolved calls by reason in status().quality", () => {
  it("counts each call site without an edge once, by reason", async () => {
    const cg = await graph({
      "Repo.ts": "export class Repo { save(a: number, b: number) {} load() {} }\n",
      "Caller.ts": `import { Repo } from "./Repo.js";
export class Caller {
  go(repo: any, typed: Repo, callback: () => void, literal: { ping(): void }, opaque: unknown) {
    repo.save(1);
    repo.load();
    console.log([1].map(String));
    parseInt("1");
    repo.touch();
    helper.touch();
    this.make().touch();
    typed.missing();
    inherited();
    callback();
    literal.ping();
    opaque.touch();
  }
  make(): any { return null; }
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual([
      "10 method:Caller.ts#make EXTRACTED", "5 method:Repo.ts#load AMBIGUOUS",
    ]);
    expect(await unresolved(cg)).toEqual({
      // `repo.save(1)`: the only homonym needs two arguments.
      discardedIncompatible: 1,
      // `console.log`, `[1].map`, `parseInt`.
      externalType: 3,
      // `touch()` on `any`, on an undeclared name, on an `any` result and on `unknown`.
      untypedReceiver: 4,
      // `typed.missing`, `inherited`, and callables that are not nodes: `callback`, `literal.ping`.
      noLocalCandidate: 4,
    });
  });

  it("counts types and functions of a package that is not installed as externalType", async () => {
    const cg = await graph({
      "Caller.ts": `import { Client, connect } from "missing";
import * as sdk from "missing-sdk";
export class Caller {
  constructor(private client: Client) {}
  go(optional: Client | undefined, raw: any) {
    this.client.send();
    optional?.send();
    const created = new Client();
    created.send();
    new sdk.Client().send();
    sdk.api.send();
    (raw as Client).send();
    connect();
  }
}
`,
    });
    expect(await unresolved(cg)).toEqual({ ...none, externalType: 7 });
  });

  it("counts super calls of an external base as externalType, installed or not", async () => {
    const cg = await graph({
      "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
      "node_modules/pkg/index.d.ts": "export declare class Base { start(): void; }\n",
      "Homonym.ts": "export class Homonym { start(a: number) {} }\n",
      "Caller.ts": `import "./Homonym.js";
import { Base } from "pkg";
import { Gone } from "missing";
export class Installed extends Base { first() { super.start(); } }
export class Missing extends Gone { second() { super.start(); super["start"](); } }
`,
    });
    expect(await unresolved(cg)).toEqual({ ...none, externalType: 3 });
  });

  it("ignores calls without a containing method and calls that name no member", async () => {
    const cg = await graph({
      "Caller.ts": `helper.touch();
export class Caller {
  field = helper.touch();
  constructor() { helper.touch(); }
  go() { (() => 1)(); import("./Other.js"); }
}
`,
    });
    expect(await unresolved(cg)).toEqual(none);
  });
});

describe("TypeScript optional and element calls", () => {
  it("treats x?.m(), x.m?.(), x.m!() and x['m']() as x.m(), and never guesses a computed key", async () => {
    const cg = await graph({
      "tsconfig.json": '{ "compilerOptions": { "strict": true } }',
      "A.ts": "export class A { run() {} }\n",
      "Caller.ts": `import { A } from "./A.js";
export class Caller {
  typed(a?: A) {
    a?.run();
    a.run?.();
    a.run!();
    a["run"]();
    a?.["run"]();
  }
  untyped(x: any) {
    x?.run();
    x["run"]();
    x["run"](1);
  }
  computed(a: A, x: any, key: "run") {
    a[key]();
    x[key]();
  }
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#typed")).toEqual(
      [4, 5, 6, 7, 8].map((line) => `${line} method:A.ts#run EXTRACTED`),
    );
    expect(await callsFrom(cg, "method:Caller.ts#untyped")).toEqual(
      [11, 12].map((line) => `${line} method:A.ts#run AMBIGUOUS`),
    );
    expect(await callsFrom(cg, "method:Caller.ts#computed")).toEqual([]);
    expect(await unresolved(cg)).toEqual({ ...none, discardedIncompatible: 1, untypedReceiver: 2 });
  });
});
