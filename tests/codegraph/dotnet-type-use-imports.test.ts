import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import type { QueryHop } from "../../src/contracts/types.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-type-use");

async function imports(cg: CodeGraph, file: string): Promise<QueryHop[]> {
  const result = await cg.getNeighbors({ nodeId: `file:${file}#${file}`, direction: "outgoing", relationFilter: ["imports"] });
  if (!("hops" in result.payload)) throw new Error(JSON.stringify(result.payload));
  return result.payload.hops;
}

/** One local type per use position of spec 003, story 2: each is used only in that position. */
const positions = ["PParam", "PReturn", "PProp", "PField", "PLocal", "PBase", "PGeneric", "PNew",
  "PStatic", "PTypeof", "PNameof", "PCast", "PIs", "PAs", "PForeach", "PCatch", "PDefault"];

const fixture: Record<string, string> = {
  ...Object.fromEntries(positions.map(name => [`${name}.cs`, `namespace Shop.Domain; public class ${name} { }`])),
  "PAttrAttribute.cs": "namespace Shop.Domain; public class PAttrAttribute : System.Attribute { }",
  "DupA.cs": "namespace Shop.Domain; public class Dup { }",
  "DupB.cs": "namespace Shop.Other; public class Dup { }",
  "Idle.cs": "namespace Shop.Unused; public class Idle { }",
  "Consumer.cs": `namespace Shop.App;
using System.Text;
using Shop.Domain;
using Shop.Other;
using Shop.Unused;
public class Consumer : PBase {
  private PField _field;
  private System.Collections.Generic.List<PGeneric> _items;
  public PProp Prop { get; set; }
  public PReturn Give(PParam first) => null;
  [PAttr]
  public void Run(object obj, PParam again) {
    PLocal local = null;
    var created = new PNew();
    PStatic.Make();
    var t = typeof(PTypeof);
    var n = nameof(PNameof);
    var c = (PCast)obj;
    if (obj is PIs) { }
    var a = obj as PAs;
    foreach (PForeach item in new object[0]) { }
    try { } catch (PCatch) { }
    var z = default(PDefault);
    var b = new StringBuilder();
    Dup d = null;
    Helper h = new Helper();
  }
}
class Helper { }`,
  "Aliased.cs": `namespace Shop.App;
using Ord = Shop.Domain.PNew;
public class Aliased { public void M(PNew p) { } }`,
  "Multi.cs": `namespace Shop.Multi.A { public class MultiA { private Shop.Domain.PNew _p; } }
namespace Shop.Multi.B { }`,
};

describe("dotnet imports by type use (spec 003, slice 1)", () => {
  it("links a file only to the files declaring the local types it uses", async () => {
    const cg = await graph(fixture);
    const hops = await imports(cg, "Consumer.cs");
    const certain = hops.filter(h => h.provenance === "EXTRACTED").map(h => h.to).sort();
    expect(certain).toEqual([...positions, "PAttrAttribute"].map(name => `file:${name}.cs#${name}.cs`).sort());
    // Homonym in two imported namespaces: both candidates, AMBIGUOUS.
    expect(hops.filter(h => h.provenance === "AMBIGUOUS").map(h => h.to).sort())
      .toEqual(["file:DupA.cs#DupA.cs", "file:DupB.cs#DupB.cs"]);
    // Unused `using`, external type and own-file type produce nothing; no namespace expansion.
    expect(hops).toHaveLength(positions.length + 3);
    expect(hops.some(h => h.to === "file:Idle.cs#Idle.cs" || h.to === "file:Consumer.cs#Consumer.cs")).toBe(false);
    // Several occurrences: one edge per file pair, evidence on the first use.
    expect(hops.find(h => h.to === "file:PParam.cs#PParam.cs")?.evidence).toEqual({ file: "Consumer.cs", line: 10 });
    // An alias, or several namespaces, block resolution in the whole file.
    expect(await imports(cg, "Aliased.cs")).toEqual([]);
    expect(await imports(cg, "Multi.cs")).toEqual([]);
  });

  it("reports skipped namespace imports and unresolved type uses by reason in status().quality", async () => {
    const quality = (await (await graph(fixture)).status()).quality;
    // Old expansion: 19 Shop.Domain files × 18 peers, Consumer ↔ Aliased (same namespace),
    // Consumer → 19 Shop.Domain + DupB + Idle (the alias target is a type, not a namespace).
    expect(quality?.namespaceImportsSkipped).toBe(19 * 18 + 2 + 21);
    // External: System.Attribute, System.Collections.Generic.List<>, StringBuilder (`object` is a keyword).
    // Blocked: the alias in Aliased.cs; conservatively, the two namespaces of Multi.cs.
    expect(quality?.unresolvedTypeUses).toEqual({ externalType: 3, ambiguous: 1, blockedByAlias: 1, blockedConservatively: 1 });
  });
});
