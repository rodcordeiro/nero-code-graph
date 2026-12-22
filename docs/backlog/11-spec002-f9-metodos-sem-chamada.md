# 11: spec 002 fatia 9 — métodos sem chamada classificados por motivo

**What to build:** o extrator classifica os métodos sem `calls` nem `dispatches` de entrada em `entrypoint` (`Main`, atributo de teste conhecido, `override` de base não resolvida), `interfaceMemberWithoutCallers`, `implementationWithoutInbound` e `unexplained`, cada um com contagem e até 10 ids em `stats.methodsWithoutCalls`. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), histórias 50–52 e decisões "Métodos sem chamada".

**Blocked by:** 06, 09, 10 (o que já tem `dispatches` não pode contar como sem chamada).

**Status:** ready-for-agent

- [ ] Uma fixture com `Main`, `[Fact]`, override de base externa, membro de interface sem chamador, implementação sem entrada e um método realmente sem uso classifica cada um no motivo esperado; `unexplained` contém só o método sem uso.
- [ ] O bloco de qualidade do status expõe a classificação.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
