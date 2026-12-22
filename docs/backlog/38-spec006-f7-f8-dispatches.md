# 38: spec 006 fatias 7 e 8 — interface → implementação e comando → handler

**What to build:** `dispatches` `INFERRED` do membro de interface para o membro compatível de cada classe que a implementa explicitamente, direta ou indiretamente, ou por base local (compatível = `checker.isTypeAssignableTo`; sem resposta conclusiva, mesmo nome e aridade obrigatória ≤ a da interface). Uma aresta por par, evidência na classe implementadora ([ADR-0004](../ADRs/0004-evidencia-de-dispatches-por-implementador.md)). Comando → `execute`/`handle` do handler reconhecido pelo primeiro argumento genérico de uma base ou por decorator de registro (`@CommandHandler(Cmd)`); `AMBIGUOUS` com mais de um handler. Preencher `dispatchLinks` e `interfaceMethodsWithoutImplementation`. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 30–33, decisão "`dispatches`". O padrão NestJS CQRS segue como hipótese.

**Blocked by:** 36.

**Status:** ready-for-agent

- [ ] Implementação com menos parâmetros e por propriedade arrow contam; estrutural sem `implements` não conta.
- [ ] Handler por genérico e por decorator; dois handlers → `AMBIGUOUS`; comando externo → sem aresta.
- [ ] `shortestPath` do controller ao repositório concreto passa por serviço, porta e `dispatches`.
- [ ] `npm test` e typecheck verdes.
