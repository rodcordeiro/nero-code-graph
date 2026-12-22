# 23: spec 004 fatia 5 — SQL do Dapper: reads/writes em tabela e coluna

**What to build:** reconhecer o SQL pelo argumento de comando da família `Query*`/`Execute*`/`CommandDefinition` e de wrappers locais (lista configurável por opção do extrator). Texto válido: literal, verbatim, raw ou constante/campo `const`/`static readonly` local resolvido até literal (conta para o método que o usa). Parser tolerante só de identificadores: `SELECT`/`FROM`/`JOIN` → `reads`; `INSERT`/`UPDATE`/`DELETE`/`MERGE` → `writes`; colunas da lista do `INSERT`, do `SET`, do `SELECT` e do `WHERE` (qualificadas por alias resolvem para a tabela); comentários e strings dentro do SQL ignorados; owner guardado como atributo; `VW_*`/view marcada como `objectType: view`. Arestas de SQL sempre `INFERRED`. SQL concatenado, interpolado ou por `StringBuilder` não gera aresta e conta em `unparsedSql` (`dynamic`, `unsupportedStatement`, `parseError`, cada um com contagem e até 10 ids). Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 13–20, 29–31 e decisão "SQL do Dapper".

**Blocked by:** 19.

**Status:** done

- [x] Fixture: constante `INSERT` com lista de colunas; `UPDATE` com `SET` e `WHERE`; `SELECT` com `JOIN`; view `VW_*`; owner presente e ausente casando o mesmo nó; concatenado, interpolado e `StringBuilder` (sem aresta, contados); `MERGE`; comentário com nome de tabela (sem aresta).
- [x] Filtrar `EXTRACTED` não devolve aresta de SQL.
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas de implementação

- Parser e varredura em `src/extractors/dotnet/dapper-sql.ts` (`extractDapperSql`), testados só pelo seam `CodeGraph` em `tests/codegraph/dotnet-dapper-sql.test.ts`. Opção nova do extrator: `dapperCommandMethods` (wrappers locais). Contrato: `UnparsedSqlReason` e `GraphStats.unparsedSql` (sempre presente no `dotnet-ast`, os três motivos com contagem e até 10 ids de métodos). Versão não alterada.
- Evidência das arestas: linha da chamada no método (não a linha da constante).
- Coluna de SQL ganha `contains` tabela → coluna `INFERRED` (vem de texto, não de estrutura provada).
- **Desvio:** concatenação só de literais (`"SELECT ..." + "FROM ..."`, inclusive em `const`) é tratada como texto estático (resolve até literal); concatenação com qualquer não literal é `dynamic`.
- **Desvio:** variável local `var/string x = "<literal>"` sem reatribuição posterior também resolve; com `+=`, `=` ou `Append` depois, conta como `dynamic`.
- **Hipótese:** argumento de comando que não é texto reconhecível (parâmetro `string sql`, token, objeto) não conta em `unparsedSql`, para não poluir com `ExecuteAsync(token)` de workers e mediators que caem no prefixo `Execute*`.
- **Hipótese:** `objectType` só é preenchido como `view` pelo prefixo `VW_`; sem o prefixo fica ausente (o SQL não prova que é tabela).
- **Hipótese:** coluna sem qualificador só é atribuída quando o statement cita uma única tabela (ou ao alvo em `INSERT (...)`/`SET`); com várias tabelas, fica sem aresta. Nomes de CTE (`WITH x AS`) aparecem como tabela lida.
- **Hipótese:** owners diferentes com o mesmo nome colapsam (ADR-0006); o primeiro owner visto fica no nó.
