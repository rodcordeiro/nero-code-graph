# 09: spec 002 fatia 7 — request → handler (`dispatches`)

**What to build:** numa chamada cujo argumento tem tipo estático R resolvido (`new R(...)`, parâmetro, campo ou variável tipada), o chamador ganha `dispatches` para o `Handle` de cada handler local de R, qualquer que seja o receptor da entrega (base externa, `var` de service locator, receptor tipado). Handler de R = tipo local cuja lista de bases tem R como primeiro argumento genérico e que declara `Handle`. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), histórias 16–22 e decisões "Request → handler"; [ADR-0002](../ADRs/0002-ligacoes-candidatas-entre-abstracoes.md).

**Blocked by:** None (fatias 2 e 3 já entregues).

**Status:** ready-for-agent

- [ ] `INFERRED` com um handler local, `AMBIGUOUS` com mais de um, nenhuma aresta sem handler ou com R não resolvido. Evidência na linha da chamada.
- [ ] `shortestPath` do método do controller e do `ExecuteAsync` da task (receptor `var` vindo de `GetRequiredService`) até o `Handle` existe.
- [ ] A chamada ao método de entrega continua com as regras atuais.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
