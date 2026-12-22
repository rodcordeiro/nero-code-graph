import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-test-code");

const csproj = (packages: string[]) => `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
${packages.map((p) => `    <PackageReference Include="${p}" Version="1.0.0" />`).join("\n")}
  </ItemGroup>
</Project>`;

const fixture = {
  "src/App/App.csproj": csproj(["Microsoft.Extensions.Hosting"]),
  "src/App/Servico.cs": `namespace App;
public class Servico {
  public void Executar() {}
}`,
  "src/App/Consumidor.cs": `namespace App;
public class Consumidor {
  public void Usar() { new Servico().Executar(); }
}`,
  "tests/App.Tests/App.Tests.csproj": csproj(["Microsoft.NET.Test.Sdk", "xunit"]),
  "tests/App.Tests/ServicoTests.cs": `namespace App.Tests;
using App;
using Xunit;
public class ServicoTests {
  [Fact]
  public void Executa() { new Servico().Executar(); }
  [Theory]
  public void ExecutaVarios(int n) { new Servico().Executar(); }
}`,
  "tests/App.Tests/Apoio.cs": `namespace App.Tests;
public class Apoio {
  public void Preparar() {}
}`,
  "src/App/Smoke.cs": `namespace App;
public class Smoke {
  [Test]
  public void Roda() {}
}`,
};

async function testCode(cg: CodeGraph, id: string): Promise<boolean | undefined> {
  const result = await cg.getNode(id);
  if (!("node" in result.payload)) throw new Error(`missing ${id}`);
  return result.payload.node.testCode;
}

describe("dotnet-ast test code marking (spec 003, slice 4)", () => {
  it("marks classes and methods of a test project or with a test attribute, never production code", async () => {
    const cg = await graph(fixture);
    const marks = Object.fromEntries(await Promise.all([
      "class:tests/App.Tests/ServicoTests.cs#ServicoTests",
      "method:tests/App.Tests/ServicoTests.cs#Executa",
      "method:tests/App.Tests/ServicoTests.cs#ExecutaVarios",
      "class:tests/App.Tests/Apoio.cs#Apoio",
      "method:tests/App.Tests/Apoio.cs#Preparar",
      "class:src/App/Smoke.cs#Smoke",
      "method:src/App/Smoke.cs#Roda",
      "class:src/App/Servico.cs#Servico",
      "method:src/App/Servico.cs#Executar",
    ].map(async (id) => [id, (await testCode(cg, id)) ?? false])));

    expect(marks).toEqual({
      "class:tests/App.Tests/ServicoTests.cs#ServicoTests": true,
      "method:tests/App.Tests/ServicoTests.cs#Executa": true,
      "method:tests/App.Tests/ServicoTests.cs#ExecutaVarios": true,
      // No test attribute, but the nearest project references xUnit.
      "class:tests/App.Tests/Apoio.cs#Apoio": true,
      "method:tests/App.Tests/Apoio.cs#Preparar": true,
      // Production project, but the method carries a known test attribute.
      "class:src/App/Smoke.cs#Smoke": true,
      "method:src/App/Smoke.cs#Roda": true,
      "class:src/App/Servico.cs#Servico": false,
      "method:src/App/Servico.cs#Executar": false,
    });
  });

  it("filters who-calls and keyword queries to production only or test only", async () => {
    const cg = await graph(fixture);
    const executar = "method:src/App/Servico.cs#Executar";
    const callers = async (testCodeFilter?: "production" | "test" | "both") => {
      const result = await cg.getNeighbors({ nodeId: executar, direction: "incoming", relationFilter: ["calls"], testCodeFilter });
      if (!("hops" in result.payload)) throw new Error("missing hops");
      return result.payload.hops.map((hop) => hop.from).sort();
    };
    const testCallers = ["method:tests/App.Tests/ServicoTests.cs#Executa", "method:tests/App.Tests/ServicoTests.cs#ExecutaVarios"];

    expect(await callers()).toEqual(["method:src/App/Consumidor.cs#Usar", ...testCallers]);
    expect(await callers("both")).toEqual(await callers());
    expect(await callers("production")).toEqual(["method:src/App/Consumidor.cs#Usar"]);
    expect(await callers("test")).toEqual([]);

    const query = await cg.queryGraph("Executa", { testCodeFilter: "test" });
    if (!("hops" in query.payload)) throw new Error("missing hops");
    expect([...query.payload.matchedNodeIds].sort()).toEqual(testCallers);
    expect(query.payload.hops.map((hop) => `${hop.kind} ${hop.from} -> ${hop.to}`).sort()).toEqual([
      "method class:tests/App.Tests/ServicoTests.cs#ServicoTests -> method:tests/App.Tests/ServicoTests.cs#Executa",
      "method class:tests/App.Tests/ServicoTests.cs#ServicoTests -> method:tests/App.Tests/ServicoTests.cs#ExecutaVarios",
    ]);

    // Empty question + filter: every test class/method.
    const all = await cg.queryGraph("", { testCodeFilter: "test" });
    if (!("hops" in all.payload)) throw new Error("missing hops");
    expect([...all.payload.matchedNodeIds].sort()).toEqual([
      "class:src/App/Smoke.cs#Smoke", "class:tests/App.Tests/Apoio.cs#Apoio",
      "class:tests/App.Tests/ServicoTests.cs#ServicoTests", "method:src/App/Smoke.cs#Roda",
      "method:tests/App.Tests/Apoio.cs#Preparar", ...testCallers,
    ]);
  });

  it("marks the artifact stale when a .csproj PackageReference changes", async () => {
    const root = mkdtempSync(join(tmpdir(), "ncg-dotnet-test-code-"));
    try {
      for (const [name, source] of Object.entries(fixture)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), source);
      }
      const cg = new CodeGraph({ extractor: new DotnetAstExtractor({ boundRoot: root }), store: new MemoryGraphStore() });
      await cg.rebuild({ repoKey: "dotnet-test-code", rootLabel: "fixture" });
      expect((await cg.status()).stale).toBe(false);

      const project = join(root, "src/App/App.csproj");
      writeFileSync(project, csproj(["Microsoft.Extensions.Hosting", "NUnit"]));
      const later = new Date(Date.now() + 60_000);
      utimesSync(project, later, later);
      expect((await cg.status()).stale).toBe(true);

      await cg.rebuild({ repoKey: "dotnet-test-code", rootLabel: "fixture" });
      expect(await testCode(cg, "method:src/App/Servico.cs#Executar")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
