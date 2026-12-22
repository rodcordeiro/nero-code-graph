# 15: spec 003 fatia 3 — pontos de entrada por atributo configurável

**What to build:** a classificação de métodos sem chamada (`stats.methodsWithoutCalls`, fatia 9 da 002) passa a usar uma lista configurável de atributos de ponto de entrada. Padrão: os atributos de teste atuais mais os atributos HTTP do ASP.NET Core (`HttpGet`, `HttpPost`, `HttpPut`, `HttpPatch`, `HttpDelete`, `HttpHead`, `HttpOptions`, `Route`) e `Task`. Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), história 17 e decisão "Pontos de entrada".

**Blocked by:** 14 (leitura de atributos no nó).

**Status:** done

- [x] Uma action `[HttpGet]` e um método `[Task]` sem chamador caem em `entrypoint`, não em `unexplained`.
- [x] A lista pode ser estendida pela opção do extrator (e pela env/config do host, se já houver mecanismo; registre a decisão no ticket como hipótese se não houver).
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas de implementação

- `DEFAULT_ENTRYPOINT_ATTRIBUTES` (exportado de `src/extractors/dotnet-ast-extractor.ts`) substitui o antigo `TEST_ATTRIBUTES`: os atributos de teste, mais os HTTP do ASP.NET Core e `Task`.
- Nova opção `DotnetAstExtractorOptions.entrypointAttributes?: string[]`, que **soma** aos padrões (não os substitui). Os nomes são normalizados como os atributos do nó: `global::`, namespace e sufixo `Attribute` são opcionais.
- Testes: dois casos novos em `tests/codegraph/dotnet-methods-without-calls.test.ts`, no seam `CodeGraph`. O helper `useDotnetGraph` ganhou um segundo parâmetro opcional com as opções do extrator.
- **Hipótese (env/config do host):** o host não tem hoje mecanismo para passar opções por extrator. `resolve-extractor.ts` só lê `NCG_EXTRACTOR`/fixture. Por isso a lista não foi exposta por env nesta fatia; o host continua com os padrões. Se for preciso, o próximo passo seria algo como `NCG_DOTNET_ENTRYPOINT_ATTRIBUTES` (separado por vírgula) em `mapLanguageToExtractor`.
- **Hipótese (`Route`/`Task`):** basta o atributo estar no próprio método. `[Route]` ou `[ApiController]` só na classe não marca as actions. Um `[Task]` de outra biblioteca com o mesmo nome também conta como ponto de entrada (falso negativo de código morto aceito).
- Versão do extrator não foi alterada.
