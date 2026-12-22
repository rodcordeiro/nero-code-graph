# 17: spec 003 fatia 5 — métodos de produção sem caminho de teste

**What to build:** no rebuild, um BFS a partir de todos os métodos de teste sobre `calls` e `dispatches`, limitado pela profundidade máxima configurada, produz `productionMethodsWithoutTestPath` no `stats`/bloco de qualidade: contagem, profundidade usada e até 10 ids. Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 20 e 21, decisão "Custo".

**Blocked by:** 16 (marca de código de teste).

**Status:** done

- [x] Fixture: método de produção alcançado só por teste (fora da lista) e método de produção não alcançado (na lista); métodos de teste nunca aparecem na lista.
- [x] O indicador aparece no status com a profundidade usada.
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas de implementação

- `stats.productionMethodsWithoutTestPath` = `{ count, depth, sampleIds }` (até 10 ids, ordenados), calculado no rebuild do extrator `dotnet-ast` e repassado sem mudança ao bloco `quality` do `status()`.
- BFS multi-origem a partir de todos os métodos com `testCode`, seguindo só `calls` e `dispatches` (direção from→to). Métodos de teste nunca entram na lista.
- **Hipótese:** não existia "profundidade máxima configurada" no código (`shortestPath` não tem limite). Foi criada a opção do extrator `testPathMaxDepth` com padrão `DEFAULT_TEST_PATH_MAX_DEPTH = 10`. Não exposta no host MCP nem na CLI (só via opções do extrator); revisar o padrão na validação manual do GrupoSonda.Cupom.
- **Hipótese:** "método de produção" = nó `method` sem a marca `testCode` (mesma regra do filtro do ticket 16).
- Limite conhecido: ids de método são por arquivo + nome, então homônimos no mesmo arquivo colapsam num nó (comportamento existente).
- Versão do extrator não subiu (ticket 18). Teste: `tests/codegraph/dotnet-test-path.test.ts`.
