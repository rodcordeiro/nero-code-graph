# 15: spec 003 fatia 3 — pontos de entrada por atributo configurável

**What to build:** a classificação de métodos sem chamada (`stats.methodsWithoutCalls`, fatia 9 da 002) passa a usar uma lista configurável de atributos de ponto de entrada. Padrão: os atributos de teste atuais mais os atributos HTTP do ASP.NET Core (`HttpGet`, `HttpPost`, `HttpPut`, `HttpPatch`, `HttpDelete`, `HttpHead`, `HttpOptions`, `Route`) e `Task`. Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), história 17 e decisão "Pontos de entrada".

**Blocked by:** 14 (leitura de atributos no nó).

**Status:** ready-for-agent

- [ ] Uma action `[HttpGet]` e um método `[Task]` sem chamador caem em `entrypoint`, não em `unexplained`.
- [ ] A lista pode ser estendida pela opção do extrator (e pela env/config do host, se já houver mecanismo; registre a decisão no ticket como hipótese se não houver).
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
