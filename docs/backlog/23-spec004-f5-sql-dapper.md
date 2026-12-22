# 23: spec 004 fatia 5 — SQL do Dapper: reads/writes em tabela e coluna

**What to build:** reconhecer o SQL pelo argumento de comando da família `Query*`/`Execute*`/`CommandDefinition` e de wrappers locais (lista configurável por opção do extrator). Texto válido: literal, verbatim, raw ou constante/campo `const`/`static readonly` local resolvido até literal (conta para o método que o usa). Parser tolerante só de identificadores: `SELECT`/`FROM`/`JOIN` → `reads`; `INSERT`/`UPDATE`/`DELETE`/`MERGE` → `writes`; colunas da lista do `INSERT`, do `SET`, do `SELECT` e do `WHERE` (qualificadas por alias resolvem para a tabela); comentários e strings dentro do SQL ignorados; owner guardado como atributo; `VW_*`/view marcada como `objectType: view`. Arestas de SQL sempre `INFERRED`. SQL concatenado, interpolado ou por `StringBuilder` não gera aresta e conta em `unparsedSql` (`dynamic`, `unsupportedStatement`, `parseError`, cada um com contagem e até 10 ids). Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 13–20, 29–31 e decisão "SQL do Dapper".

**Blocked by:** 19.

**Status:** ready-for-agent

- [ ] Fixture: constante `INSERT` com lista de colunas; `UPDATE` com `SET` e `WHERE`; `SELECT` com `JOIN`; view `VW_*`; owner presente e ausente casando o mesmo nó; concatenado, interpolado e `StringBuilder` (sem aresta, contados); `MERGE`; comentário com nome de tabela (sem aresta).
- [ ] Filtrar `EXTRACTED` não devolve aresta de SQL.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
