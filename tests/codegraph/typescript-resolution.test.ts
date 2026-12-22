import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { GraphDocument } from "../../src/contracts/types.js";
import { TypescriptAstExtractor } from "../../src/extractors/typescript-ast-extractor.js";

/** Both scenarios share one checkout: building the TypeScript program dominates the cost. */
const files = {
  "Service.ts": `export class Service {
  send(): void;
  send(x: number): void;
  send(x?: number): void {}
}
export abstract class Port {
  abstract run(): void;
  abstract run(x: number): void;
}
`,
  "Caller.ts": `import { Service } from "./Service";
export class Caller {
  go(service: Service) {
    service.send(1);
  }
}
`,
  "Pair.ts": `export class A { ping(): void {} }
export class B { ping(): void {} }
`,
  "PairCaller.ts": `import { A } from "./Pair";
export class PairCaller {
  go(a: A) { a.ping(); }
}
`,
};

describe("TypeScript overloads via CodeGraph", () => {
  let root: string;
  let cg: CodeGraph;
  let doc: GraphDocument;
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "ncg-ts-resolution-"));
    for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
    const store = new MemoryGraphStore();
    cg = new CodeGraph({ extractor: new TypescriptAstExtractor({ boundRoot: root }), store });
    await cg.rebuild({ repoKey: "ts-resolution", rootLabel: "fixture" });
    doc = (await store.read())!;
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("publishes one node per overloaded method, no duplicate ids, and confirms typed calls to it", async () => {
    const ids = doc.nodes.map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    const send = doc.nodes.filter((node) => node.id === "method:Service.ts#send");
    expect(send).toEqual([expect.objectContaining({ location: { file: "Service.ts", line: 4 } })]);
    expect(doc.edges.filter((edge) => edge.kind === "method" && edge.to === "method:Service.ts#send"))
      .toEqual([expect.objectContaining({ from: "class:Service.ts#Service", evidence: { file: "Service.ts", line: 4 } })]);

    const run = doc.nodes.filter((node) => node.id === "method:Service.ts#run");
    expect(run).toEqual([expect.objectContaining({ location: { file: "Service.ts", line: 7 } })]);

    const calls = await cg.getNeighbors({ nodeId: "method:Service.ts#send", direction: "incoming", relationFilter: ["calls"] });
    expect(calls.payload).toEqual({ hops: [expect.objectContaining({
      from: "method:Caller.ts#go", provenance: "EXTRACTED", evidence: { file: "Caller.ts", line: 4 },
    })] });
  });

  it("keeps homonyms of different classes in one file collapsed and ambiguous", async () => {
    expect(doc.edges.filter((edge) => edge.kind === "method" && edge.to === "method:Pair.ts#ping").map((edge) => edge.from).sort())
      .toEqual(["class:Pair.ts#A", "class:Pair.ts#B"]);
    const calls = await cg.getNeighbors({ nodeId: "method:PairCaller.ts#go", direction: "outgoing", relationFilter: ["calls"] });
    expect(calls.payload).toEqual({ hops: [expect.objectContaining({ to: "method:Pair.ts#ping", provenance: "AMBIGUOUS" })] });
  });
});
