# 16: spec 003 fatia 4 — marca de código de teste e filtro

**What to build:** nós `class` e `method` .NET ganham o campo opcional `testCode: boolean`. Um `.cs` é código de teste quando o `.csproj` mais próximo acima dele referencia xUnit, NUnit ou MSTest por `PackageReference` (sem avaliar MSBuild, `Directory.Build.props` ou imports), ou quando o método tem atributo de teste conhecido. O fingerprint do extrator passa a incluir os `.csproj`. `cg_query_graph` e `cg_get_neighbors` ganham filtro só produção / só teste / ambos (padrão: ambos, comportamento atual). Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 18, 19, 22 e 23, decisão "Extrator .NET → Teste".

**Blocked by:** —

**Status:** ready-for-agent

- [ ] Fixture: projeto de teste com referência a xUnit e métodos `[Fact]`/`[Theory]`, projeto de produção sem framework de teste; a marca vale para a classe e os métodos.
- [ ] Mudar uma `PackageReference` num `.csproj` marca o artefato como stale.
- [ ] "Quem chama X" com filtro só produção exclui o chamador de teste. Os testes do host cobrem o filtro novo no schema.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
