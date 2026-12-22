# 16: spec 003 fatia 4 — marca de código de teste e filtro

**What to build:** nós `class` e `method` .NET ganham o campo opcional `testCode: boolean`. Um `.cs` é código de teste quando o `.csproj` mais próximo acima dele referencia xUnit, NUnit ou MSTest por `PackageReference` (sem avaliar MSBuild, `Directory.Build.props` ou imports), ou quando o método tem atributo de teste conhecido. O fingerprint do extrator passa a incluir os `.csproj`. `cg_query_graph` e `cg_get_neighbors` ganham filtro só produção / só teste / ambos (padrão: ambos, comportamento atual). Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 18, 19, 22 e 23, decisão "Extrator .NET → Teste".

**Blocked by:** —

**Status:** done

- [x] Fixture: projeto de teste com referência a xUnit e métodos `[Fact]`/`[Theory]`, projeto de produção sem framework de teste; a marca vale para a classe e os métodos.
- [x] Mudar uma `PackageReference` num `.csproj` marca o artefato como stale.
- [x] "Quem chama X" com filtro só produção exclui o chamador de teste. Os testes do host cobrem o filtro novo no schema.
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas de implementação

- Campo `testCode` emitido só quando `true` (ausente = produção ou não medido). Arquivos (`file`) não recebem a marca, como diz o contrato (classe e método).
- Filtro `testCodeFilter: "production" | "test" | "both"` (padrão `both`) em `CodeGraph.getNeighbors`/`queryGraph` e nos schemas de `cg_get_neighbors`/`cg_query_graph`. Um hop só passa quando as duas pontas passam; no `queryGraph` o filtro também restringe `matchedNodeIds` e entra no escopo do cursor.
- **Hipótese:** nós sem marca (inclusive `file` e nós de outros extratores) contam como produção. Com `test`, hops `contains` arquivo→classe de teste ficam de fora.
- **Hipótese:** o atributo de teste num método marca o arquivo inteiro (todas as classes e métodos dele), conforme "um arquivo é código de teste quando ... ou quando o método tem atributo de teste".
- **Hipótese:** vários `.csproj` no mesmo diretório: basta um referenciar framework de teste. Pacotes reconhecidos: id `xunit*`, `nunit*`, `mstest*` (prefixo seguido de `.` ou fim), sem diferenciar maiúsculas; comentários XML ignorados.
- Fingerprint passou a incluir `.csproj` (path + mtime). Versão do extrator não subiu (fica para o ticket 18).
- O helper `useDotnetGraph` agora cria subpastas, para fixtures com projetos.
