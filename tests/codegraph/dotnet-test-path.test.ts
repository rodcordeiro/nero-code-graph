import { describe, expect, it } from "vitest";
import { DEFAULT_TEST_PATH_MAX_DEPTH } from "../../src/extractors/dotnet-ast-extractor.js";
import { useDotnetGraph } from "./helpers/dotnet-graph.js";

const graph = useDotnetGraph("dotnet-test-path");
const shallowGraph = useDotnetGraph("dotnet-test-path-shallow", { testPathMaxDepth: 1 });

const fixture = {
  "src/App/App.csproj": `<Project Sdk="Microsoft.NET.Sdk"></Project>`,
  "src/App/Servico.cs": `namespace App;
public class Servico {
  private readonly IRepositorio _repo = new Repositorio();
  public void Executar() { _repo.Gravar(); }
}`,
  "src/App/IRepositorio.cs": `namespace App;
public interface IRepositorio { void Gravar(); }`,
  "src/App/Repositorio.cs": `namespace App;
public class Repositorio : IRepositorio {
  public void Gravar() {}
}`,
  "src/App/Consumidor.cs": `namespace App;
public class Consumidor {
  public void Usar() { new Servico().Executar(); }
}`,
  "tests/App.Tests/App.Tests.csproj": `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup><PackageReference Include="xunit" Version="2.0.0" /></ItemGroup>
</Project>`,
  "tests/App.Tests/ServicoTests.cs": `namespace App.Tests;
using App;
using Xunit;
public class ServicoTests {
  [Fact]
  public void Executa() { new Servico().Executar(); }
  public void NuncaChamado() {}
}`,
};

describe("dotnet-ast production methods without test path (spec 003, slice 5)", () => {
  it("lists production methods no test method reaches over calls/dispatches, never test methods", async () => {
    const cg = await graph(fixture);
    const status = await cg.status();

    expect(status.quality?.productionMethodsWithoutTestPath).toEqual({
      count: 1,
      depth: DEFAULT_TEST_PATH_MAX_DEPTH,
      // Executar (call), IRepositorio.Gravar (call) and Repositorio.Gravar (dispatch) are reached.
      sampleIds: ["method:src/App/Consumidor.cs#Usar"],
    });
  });

  it("stops at the configured maximum depth and reports the depth used", async () => {
    const cg = await shallowGraph(fixture);
    const status = await cg.status();

    expect(status.quality?.productionMethodsWithoutTestPath).toEqual({
      count: 3,
      depth: 1,
      sampleIds: [
        "method:src/App/Consumidor.cs#Usar",
        "method:src/App/IRepositorio.cs#Gravar",
        "method:src/App/Repositorio.cs#Gravar",
      ],
    });
  });
});
