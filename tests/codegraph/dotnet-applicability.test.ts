import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Exercise the real extractor through the public CodeGraph seam. */
async function graph(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-applicability-"));
  roots.push(root);
  for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
  const cg = new CodeGraph({
    extractor: new DotnetAstExtractor({ boundRoot: root }),
    store: new MemoryGraphStore(),
  });
  await cg.rebuild({ repoKey: "dotnet-applicability", rootLabel: "fixture" });
  return cg;
}

/** Outgoing `calls` targets of a method, sorted. */
async function callees(cg: CodeGraph, nodeId: string): Promise<string[]> {
  const result = await cg.getNeighbors({ nodeId, direction: "outgoing", relationFilter: ["calls"] });
  if (!("hops" in result.payload)) throw new Error("missing hops");
  return result.payload.hops.map(hop => hop.to).sort();
}

/** `status().quality.unresolvedCalls`. */
async function unresolved(cg: CodeGraph) {
  const status = await cg.status();
  return status.quality?.unresolvedCalls;
}

describe("C# applicability filter on unresolved receivers via CodeGraph", () => {
  it("drops homonyms with incompatible arity, keeping optional and params candidates", async () => {
    const cg = await graph({
      "NoArgs.cs": "namespace Demo; public class NoArgs { public void Save() {} }",
      "TwoArgs.cs": "namespace Demo; public class TwoArgs { public void Save(int a, int b) {} }",
      "Optional.cs": "namespace Demo; public class Optional { public void Save(int a, string label = \"x\") {} }",
      "Variadic.cs": "namespace Demo; public class Variadic { public void Save(params int[] values) {} }",
      "Caller.cs": `namespace Demo;
public class Caller {
  public void Run(dynamic repo) {
    repo.Save(1);
  }
}`,
    });
    expect(await callees(cg, "method:Caller.cs#Run")).toEqual([
      "method:Optional.cs#Save",
      "method:Variadic.cs#Save",
    ]);
  });

  it("drops non-generic homonyms for a call with explicit generic arguments", async () => {
    const cg = await graph({
      "Plain.cs": "namespace Demo; public class Plain { public object Get() { return null; } }",
      "Typed.cs": "namespace Demo; public class Typed { public T Get<T>() { return default; } }",
      "Caller.cs": `namespace Demo;
public class Caller {
  public void Run(dynamic store) {
    store.Get<int>();
  }
}`,
    });
    expect(await callees(cg, "method:Caller.cs#Run")).toEqual(["method:Typed.cs#Get"]);
  });

  it("drops homonyms whose parameter types cannot accept the literal arguments", async () => {
    const cg = await graph({
      "Text.cs": "namespace Demo; public class Text { public void Write(string value) {} }",
      "Flag.cs": "namespace Demo; public class Flag { public void Write(bool value) {} }",
      "Caller.cs": `namespace Demo;
public class Caller {
  public void Run(dynamic sink) {
    sink.Write(true);
  }
}`,
    });
    expect(await callees(cg, "method:Caller.cs#Run")).toEqual(["method:Flag.cs#Write"]);
  });

  it("counts an extension method's receiver as its first argument", async () => {
    const cg = await graph({
      "Extensions.cs": "namespace Demo; public static class Extensions { public static void Publish(this object item, int retries) {} }",
      "Caller.cs": `namespace Demo;
public class Caller {
  public void Run(dynamic item) {
    item.Publish(3);
  }
}`,
    });
    expect(await callees(cg, "method:Caller.cs#Run")).toEqual(["method:Extensions.cs#Publish"]);
  });

  it("emits no edge when every homonym is incompatible and counts unresolved calls by reason in status().quality", async () => {
    const cg = await graph({
      "Repo.cs": "namespace Demo; public class Repo { public void Save(int a, int b) {} public void Load() {} }",
      "Caller.cs": `namespace Demo;
public class Caller {
  public void Run(dynamic repo, Repo typed) {
    repo.Save(1);
    repo.Load();
    System.Console.WriteLine(1);
    helper.Touch();
    typed.Missing();
    Inherited();
    new External().Go();
    Make().Load();
  }
  public Repo Make() { return null; }
}`,
    });
    expect(await callees(cg, "method:Caller.cs#Run")).toEqual([
      "method:Caller.cs#Make",
      "method:Repo.cs#Load",
    ]);
    expect(await unresolved(cg)).toEqual({
      // `repo.Save(1)`: the only homonym needs two arguments.
      discardedIncompatible: 1,
      // `System.Console.WriteLine`, `new External()`.
      externalType: 2,
      // `helper.Touch()`, `Make().Load()` (member of a call result).
      untypedReceiver: 2,
      // `typed.Missing()`, `Inherited()`.
      noLocalCandidate: 2,
    });
  });

  it("counts a receiver ending in `::` (alias-qualified) as untypedReceiver", async () => {
    const cg = await graph({
      "Caller.cs": `namespace Demo;
using Lib = Other.Library;
public class Caller {
  public void Run() {
    Lib::Execute();
    Lib::Tool.Execute();
    global::Demo.Helper.Execute();
  }
}`,
    });
    expect(await callees(cg, "method:Caller.cs#Run")).toEqual([]);
    expect(await unresolved(cg)).toEqual({
      untypedReceiver: 3, externalType: 0, noLocalCandidate: 0, discardedIncompatible: 0,
    });
  });

  it("counts nothing when every call site resolves", async () => {
    const cg = await graph({
      "Caller.cs": "namespace Demo; public class Caller { public void Run() { Stop(); } public void Stop() {} }",
    });
    expect(await unresolved(cg)).toEqual({
      untypedReceiver: 0, externalType: 0, noLocalCandidate: 0, discardedIncompatible: 0,
    });
  });
});
