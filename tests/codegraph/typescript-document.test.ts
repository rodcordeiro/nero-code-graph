import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { EdgeKind, GraphDocument } from "../../src/contracts/types.js";
import { TypescriptAstExtractor } from "../../src/extractors/typescript-ast-extractor.js";

/** The probe of spec 006 ("Problema"): one method, nine common calls that typescript-ast 0.1.1 missed. */
const probe = {
  "tsconfig.json": `{ "compilerOptions": { "module": "ESNext", "moduleResolution": "Bundler", "paths": { "@lib/*": ["./lib/*"] } } }`,
  "lib/Mailer.ts": "export class Mailer { send() {} }\n",
  "lib/Clock.ts": "export class Clock { now() { return 0; } }\n",
  "lib/index.ts": "export * from './Mailer';\n",
  "Repo.ts": "export interface Repo { save(): void }\n",
  "SqlRepo.ts": "import type { Repo } from './Repo';\nexport class SqlRepo implements Repo { save() {} }\n",
  "Base.ts": "export class Base { audit() {} }\n",
  "Service.ts": `import { Mailer } from "./lib";
import { Clock } from "@lib/Clock";
import type { Repo } from "./Repo";
import { Base } from "./Base";
function format() { return ""; }
const log = () => {};
export class Service extends Base {
  constructor(private repo: Repo, private mailer: Mailer, private clock: Clock) { super(); }
  run() {
    this.own();
    this.repo.save();
    this.mailer.send();
    this.clock.now();
    super.audit();
    format(); log();
    const text = \`at \${this.label()}\`;
    [1].forEach(this.each);
    new Local().ping();
  }
  own() {}
  label() { return ""; }
  each() {}
}
class Local { ping() {} }
`,
};

/** Shapes that could leave an edge without its node: files that are not sources, externals, collapsed ids. */
const shapes = {
  "data.json": "{}",
  "plain.js": "export const plain = 1;\n",
  "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
  "node_modules/pkg/index.d.ts": "export declare class Client { send(): void }\nexport interface Port { run(): void }\n",
  "Shapes.ts": `import data from "./data.json";
import { plain } from "./plain.js";
import { Client, Port } from "pkg";
import { Gone } from "missing";
import * as service from "./Service";
export * from "./data.json";
export default class extends Client { send() { super.send(); } }
export class Far extends Gone implements Port { run() { this.lost(); plain(data); } }
export interface Merged { run(): void }
export class Merged extends service.Service { run() { super.run(); super.audit(); } }
export const factory = () => class Anonymous extends Merged { run() { super.run(); } };
namespace Inner { export class Deep { run() { hidden(this.run); } } export function hidden(f: unknown) {} }
export class Create {}
export class Handler implements Gone<Create> { handle(c: Create) { new Client().send(); } }
export function main(bus: any) { bus.send(new Create()); bus.handle(1); Inner.hidden(main); }
`,
};

describe("typescript-ast document", () => {
  let root: string;
  let cg: CodeGraph;
  let doc: GraphDocument;
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "ncg-ts-document-"));
    for (const [name, source] of Object.entries({ ...probe, ...shapes })) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), source);
    }
    const store = new MemoryGraphStore();
    cg = new CodeGraph({ extractor: new TypescriptAstExtractor({ boundRoot: root }), store });
    await cg.rebuild({ repoKey: "ts-document", rootLabel: "fixture" });
    doc = (await store.read())!;
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("gives every call of the spec 006 probe its edge", async () => {
    const outgoing = async (relation: EdgeKind) => {
      const { payload } = await cg.getNeighbors({
        nodeId: "method:Service.ts#run", direction: "outgoing", relationFilter: [relation],
      });
      if (!("hops" in payload)) throw new Error(JSON.stringify(payload));
      return payload.hops.map((hop) => `${hop.evidence?.line} ${hop.to.replace("method:", "")} ${hop.provenance}`).sort();
    };
    expect(await outgoing("calls")).toEqual([
      "10 Service.ts#own EXTRACTED",
      "11 Repo.ts#save EXTRACTED",
      "12 lib/Mailer.ts#send EXTRACTED",
      "13 lib/Clock.ts#now EXTRACTED",
      "14 Base.ts#audit EXTRACTED",
      "15 Service.ts#format EXTRACTED",
      "15 Service.ts#log EXTRACTED",
      "16 Service.ts#label EXTRACTED",
      "18 Service.ts#ping EXTRACTED",
    ]);
    expect(await outgoing("dispatches")).toEqual(["17 Service.ts#each INFERRED"]);
  });

  it("never repeats a node id nor points an edge to a node that does not exist", () => {
    const ids = doc.nodes.map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    const kinds = new Set(doc.edges.map((edge) => edge.kind));
    expect([...kinds].sort()).toEqual(["calls", "contains", "dispatches", "implements", "imports", "inherits", "method"]);
    const known = new Set(ids);
    expect(doc.edges.filter((edge) => !known.has(edge.from) || !known.has(edge.to))).toEqual([]);
  });
});
