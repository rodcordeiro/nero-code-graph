# 17: spec 003 fatia 5 — métodos de produção sem caminho de teste

**What to build:** no rebuild, um BFS a partir de todos os métodos de teste sobre `calls` e `dispatches`, limitado pela profundidade máxima configurada, produz `productionMethodsWithoutTestPath` no `stats`/bloco de qualidade: contagem, profundidade usada e até 10 ids. Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 20 e 21, decisão "Custo".

**Blocked by:** 16 (marca de código de teste).

**Status:** ready-for-agent

- [ ] Fixture: método de produção alcançado só por teste (fora da lista) e método de produção não alcançado (na lista); métodos de teste nunca aparecem na lista.
- [ ] O indicador aparece no status com a profundidade usada.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
