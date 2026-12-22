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

const service = `namespace Demo;
public class Service {
  public string Token() => "";
  public int Total() => 0;
  public string Nome(string x) => x;
}`;

/** Build the graph through the public CodeGraph seam with the real C# extractor. */
async function build(caller: string) {
  const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-interpolated-"));
  roots.push(root);
  writeFileSync(join(root, "Service.cs"), service);
  writeFileSync(join(root, "Caller.cs"), caller);
  const store = new MemoryGraphStore();
  const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store });
  await cg.rebuild({ repoKey: "dotnet-interpolated", rootLabel: "fixture" });
  return { cg, store };
}

/** Outgoing `calls` of Caller.Run as `Target@line`, sorted. */
async function callsFromRun(caller: string): Promise<string[]> {
  const { cg } = await build(caller);
  const result = await cg.getNeighbors({ nodeId: "method:Caller.cs#Run", direction: "outgoing", relationFilter: ["calls"] });
  if (!("hops" in result.payload)) throw new Error("missing hops");
  return result.payload.hops
    .map(hop => `${hop.to.replace("method:Service.cs#", "")}@${hop.evidence?.line}`)
    .sort();
}

/** Wrap a method body (lines start at 4) in a caller class holding a Service field. */
function caller(body: string): string {
  return `namespace Demo;
public class Caller {
  private readonly Service _svc = new Service();
  public void Run() {
${body}
  }
}`;
}

describe("C# calls inside interpolated strings via CodeGraph", () => {
  it("emits calls for holes of a regular interpolated string", async () => {
    expect(await callsFromRun(caller(`    var h = $"Bearer {_svc.Token()}";`))).toEqual(["Token@5"]);
  });

  it("emits calls for holes of verbatim interpolated strings in both prefix orders", async () => {
    expect(await callsFromRun(caller(`    var a = $@"C:\\dir\\{_svc.Token()}";
    var b = @$"diga ""oi"" {_svc.Total()}";`))).toEqual(["Token@5", "Total@6"]);
  });

  it("emits calls for holes of raw interpolated strings with one or more $, on the real line of a multiline string", async () => {
    expect(await callsFromRun(caller(`    var a = $"""
      "quoted" {_svc.Token()}
      """;
    var b = $$"""
      { "json": {not.Code()} }
      {{_svc.Total()}}
      """;
    var c = $@"linha
{_svc.Nome("x")}";`))).toEqual(["Nome@13", "Token@6", "Total@10"]);
  });

  it("reads holes with format, alignment, ternary and nested strings", async () => {
    expect(await callsFromRun(caller(`    var a = $"{_svc.Total():N2} {_svc.Total(),10} {_svc.Total(),-5:Total()}";
    var b = $"{_svc.Nome($"{_svc.Token()}}")} {(_svc.Total() > 0 ? "a:b" : '}')}";
    var c = $"{global::Demo.Helper.Other()}";`))).toEqual(["Nome@6", "Token@6", "Total@5", "Total@6"]);
  });

  it("keeps escaped braces, literal text and plain strings free of calls", async () => {
    expect(await callsFromRun(caller(`    var a = $"{{_svc.Token()}} Total() texto _svc.Nome(x)";
    var b = "_svc.Token() {_svc.Total()}";
    var c = @"_svc.Token() {_svc.Total()}";
    var d = """_svc.Token() {_svc.Total()}""";
    var e = $$"""{_svc.Token()}""";`))).toEqual([]);
  });

  it("keeps the literal text of interpolated strings out of the GraphDocument", async () => {
    const { store } = await build(caller(`    var a = $"secret-should-not-appear {_svc.Token():secret-format}";`));
    const blob = JSON.stringify(await store.read());
    expect(blob).not.toContain("secret-should-not-appear");
    expect(blob).not.toContain("secret-format");
  });
});
