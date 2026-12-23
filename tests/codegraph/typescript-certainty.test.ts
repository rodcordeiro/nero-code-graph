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
`,
    });
    expect(await edgesFrom(cg, "Caller.ts#go")).toEqual(["3 Repo.ts#save EXTRACTED", "4 Repo.ts#find EXTRACTED"]);
    expect(await edgesFrom(cg, "Caller.ts#bounded")).toEqual(["6 Repo.ts#find EXTRACTED"]);
  });
});
