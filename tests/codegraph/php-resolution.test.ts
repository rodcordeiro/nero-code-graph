import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import { PhpAstExtractor } from "../../src/extractors/php-ast-extractor.js";
import { useExtractorGraph } from "./helpers/extractor-graph.js";

const graph = useExtractorGraph("php-resolution", (boundRoot) => new PhpAstExtractor({ boundRoot }));

/** Outgoing `calls` of `Caller.php#Handle` as `target provenance`, sorted. */
async function calls(cg: CodeGraph): Promise<string[]> {
  const { payload } = await cg.getNeighbors({
    nodeId: "method:Caller.php#Handle", relationFilter: ["calls"], direction: "outgoing",
  });
  if (!("hops" in payload)) throw new Error(JSON.stringify(payload));
  return payload.hops.map((hop) => `${hop.to} ${hop.provenance}`).sort();
}

const a = { "A.php": "<?php class A { public function Run() {} }" };
const b = { "B.php": "<?php class B { public function Run() {} }" };
const requires = "require_once __DIR__ . '/A.php'; require_once __DIR__ . '/B.php';";
const caller = (type: string) => ({
  "Caller.php": `<?php ${requires}
class Caller {
  private ${type}$service;
  public function Handle() { $this->service->Run(); }
}`,
});

/** C# and TypeScript answer the same questions in `language-parity.test.ts`. */
describe("PHP receiver resolution through CodeGraph", () => {
  it("resolves a typed injected property without a false caller to a homonym", async () => {
    expect(await calls(await graph({ ...a, ...b, ...caller("A ") }))).toEqual(["method:A.php#Run EXTRACTED"]);
  });

  it("keeps every homonym of an untyped receiver AMBIGUOUS, even when there is only one", async () => {
    expect(await calls(await graph({ ...a, ...b, ...caller("") }))).toEqual([
      "method:A.php#Run AMBIGUOUS", "method:B.php#Run AMBIGUOUS",
    ]);
    expect(await calls(await graph({ ...a, ...caller("") }))).toEqual(["method:A.php#Run AMBIGUOUS"]);
  });

  it("does not confirm callers whose declarations collapse to the same v1 ID", async () => {
    const twin = (name: string) =>
      `class ${name} { private A $service; public function Handle() { $this->service->Run(); } }`;
    const cg = await graph({ ...a, "Caller.php": `<?php ${requires}\n${twin("First")}\n${twin("Second")}` });
    expect(await calls(cg)).toEqual(["method:A.php#Run AMBIGUOUS", "method:A.php#Run AMBIGUOUS"]);
  });

  it.each(["", "namespace Domain;"])("does not confirm a qualified static receiver by an unrelated simple class name (%s)", async (namespace) => {
    const cg = await graph({
      "Service.php": `<?php ${namespace} class Service { public static function Run() {} }`,
      "Caller.php": `<?php require_once __DIR__ . '/Service.php';
class Caller { public function Handle() { External\\Service::Run(); } }`,
    });
    expect(await calls(cg)).toEqual(["method:Service.php#Run AMBIGUOUS"]);
  });
});
