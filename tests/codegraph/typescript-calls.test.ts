import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-calls");

/** Outgoing `calls` of a method as `line target provenance`, sorted. */
async function callsFrom(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: ["calls"] });
  if (!("hops" in payload)) throw new Error(`no hops for ${nodeId}: ${JSON.stringify(payload)}`);
  return payload.hops.map((hop) => `${hop.evidence?.line} ${hop.to} ${hop.provenance}`).sort();
}

const service = "export class Service { send(): void {} }\n";

describe("TypeScript calls: the checker decides the target", () => {
  it("confirms calls of every resolved form, whatever the import and the position", async () => {
    const cg = await graph({
      "lib/Service.ts": `export class Service {
  send(): string { return ""; }
  self(): Service { return this; }
  async load(): Promise<Service> { return this; }
}
`,
      "lib/index.ts": "export * from './Service.js';\n",
      "lib/renamed.ts": "export { Service as Renamed } from './index.js';\n",
      "Caller.ts": `import { Service } from "./lib/index.js";
import { Renamed } from "./lib/renamed.js";
class Local { ping(): void {} }
export class Caller {
  constructor(private service: Service, private renamed: Renamed) {}
  async go() {
    this.own();
    this.service.send();
    this.renamed.send();
    const text = \`sent \${this.service.send()}\`;
    this.service.self().send();
    (await this.service.load()).send();
    new Local().ping();
    if (this.service?.send()) [1].forEach(() => this.own());
  }
  own() {}
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual([
      "10 method:lib/Service.ts#send EXTRACTED",
      "11 method:lib/Service.ts#self EXTRACTED",
      "11 method:lib/Service.ts#send EXTRACTED",
      "12 method:lib/Service.ts#load EXTRACTED",
      "12 method:lib/Service.ts#send EXTRACTED",
      "13 method:Caller.ts#ping EXTRACTED",
      "14 method:Caller.ts#own EXTRACTED",
      "14 method:lib/Service.ts#send EXTRACTED",
      "7 method:Caller.ts#own EXTRACTED",
      "8 method:lib/Service.ts#send EXTRACTED",
      "9 method:lib/Service.ts#send EXTRACTED",
    ]);
  });

  it("keeps any and unknown receivers to import-reachable AMBIGUOUS candidates", async () => {
    const cg = await graph({
      "Service.ts": service,
      "Unreachable.ts": "export class Unreachable { send(): void {} }\n",
      "Caller.ts": `import { Service } from "./Service.js";
export class Caller {
  viaAny(x: any) { x.send(); }
  viaUnknown(x: unknown) { x.send(); }
  bare() { send(); }
  send() {}
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#viaAny")).toEqual(["3 method:Service.ts#send AMBIGUOUS"]);
    expect(await callsFrom(cg, "method:Caller.ts#viaUnknown")).toEqual(["4 method:Service.ts#send AMBIGUOUS"]);
    // An undeclared `send()` has no receiver: it cannot reach a member.
    expect(await callsFrom(cg, "method:Caller.ts#bare")).toEqual([]);
  });

  it("emits nothing for a target the checker resolves to a declaration that is not a local node", async () => {
    const cg = await graph({
      "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
      "node_modules/pkg/index.d.ts": "export declare class Client { send(): void; }\n",
      "Service.ts": "export class Service { send(): void {} map(): void {} }\n",
      "Caller.ts": `import { Client } from "pkg";
import { Service } from "./Service.js";
export class Caller {
  go(client: Client, local: { send(): void }, by: Record<"send", () => void>) {
    client.send();
    [1].map(String);
    local.send();
    by.send();
  }
}
`,
    });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual([]);
  });

  it("never confirms a union or intersection with more than one declaration, nor a collapsed id", async () => {
    const cg = await graph({
      "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
      "node_modules/pkg/index.d.ts": "export declare class Client { send(): void; }\n",
      "A.ts": "export class A { send(): void {} }\n",
      "B.ts": "export class B { send(): void {} }\n",
      "Pair.ts": "export class First { ping(): void {} }\nexport class Second { ping(): void {} }\n",
      "Caller.ts": `import { Client } from "pkg";
import { A } from "./A.js";
import { B } from "./B.js";
import { First } from "./Pair.js";
export class Caller {
  union(x: A | B) { x.send(); }
  intersection(x: A & B) { x.send(); }
  partlyExternal(x: A | Client) { x.send(); }
  optional(x?: A) { x?.send(); }
  collapsedTarget(x: First) { x.ping(); }
}
class Other { twin(a: A) { a.send(); } }
class Another { twin(a: A) { a.send(); } }
`,
    });
    const both = (line: number) => [`${line} method:A.ts#send AMBIGUOUS`, `${line} method:B.ts#send AMBIGUOUS`];
    expect(await callsFrom(cg, "method:Caller.ts#union")).toEqual(both(6));
    expect(await callsFrom(cg, "method:Caller.ts#intersection")).toEqual(both(7));
    expect(await callsFrom(cg, "method:Caller.ts#partlyExternal")).toEqual(["8 method:A.ts#send AMBIGUOUS"]);
    expect(await callsFrom(cg, "method:Caller.ts#optional")).toEqual(["9 method:A.ts#send EXTRACTED"]);
    expect(await callsFrom(cg, "method:Caller.ts#collapsedTarget")).toEqual(["10 method:Pair.ts#ping AMBIGUOUS"]);
    expect(await callsFrom(cg, "method:Caller.ts#twin")).toEqual([
      "12 method:A.ts#send AMBIGUOUS", "13 method:A.ts#send AMBIGUOUS",
    ]);
  });

  it("does not repeat an identical edge for two calls on the same line", async () => {
    const cg = await graph({
      "Caller.ts": "export class Caller {\n  go() { this.own(); this.own(); }\n  own() {}\n}\n",
    });
    expect(await callsFrom(cg, "method:Caller.ts#go")).toEqual(["2 method:Caller.ts#own EXTRACTED"]);
  });
});

describe("TypeScript calls: attribution to the containing method", () => {
  it("keeps the outer method across nested classes, functions and object literals", async () => {
    const cg = await graph({
      "Service.ts": service,
      "Caller.ts": `import { Service } from "./Service.js";
export class Caller {
  outer(service: Service) {
    class Inner { run() { service.send(); } }
    service.send();
    function nested() { service.send(); }
    const literal = { m() { service.send(); } };
    return () => service.send();
  }
}
`,
    });
    const send = (line: number) => `${line} method:Service.ts#send EXTRACTED`;
    expect(await callsFrom(cg, "method:Caller.ts#outer")).toEqual([5, 6, 7, 8].map(send));
    expect(await callsFrom(cg, "method:Caller.ts#run")).toEqual([send(4)]);
    expect((await cg.getNode("method:Caller.ts#m")).payload).toEqual({ error: "node_not_found" });
  });

  it("leaves constructors, non-function field initializers and static blocks without a caller", async () => {
    const cg = await graph({
      "Service.ts": "export class Service { send(): number { return 1; } }\n",
      "Caller.ts": `import { Service } from "./Service.js";
export class Caller {
  field = new Service().send();
  static { new Service().send(); }
  constructor(service: Service) { service.send(); }
  outer(service: Service) {
    class Inner {
      field = service.send();
      static { new Service().send(); }
      constructor() { service.send(); }
    }
  }
}
`,
    });
    const { payload } = await cg.getNeighbors({
      nodeId: "method:Service.ts#send", direction: "incoming", relationFilter: ["calls"],
    });
    expect(payload).toEqual({ hops: [] });
  });
});
