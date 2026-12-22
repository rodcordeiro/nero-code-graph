# 12: spec 002 fatia 10 — documentação, versão e fechamento da spec

**What to build:** documentar tudo o que as fatias 1, 4, 5, 7, 8 e 9 entregaram e publicar a versão. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), seção "Documentação" e "Decisões de teste" (validação).

**Blocked by:** 06, 07, 08, 09, 10, 11.

**Status:** ready-for-agent

- [ ] `dotnet-ast` sobe de 0.2.0 para 0.3.0 (uma versão para a entrega inteira), testes que fixam a versão atualizados, e um teste de freshness mostra um documento 0.2.0 como stale.
- [ ] Garantias do grafo (`.agents/references/contracts.md`): relações e formas novas, casos sem aresta, significado de cada indicador, efeito para quem filtra `EXTRACTED`.
- [ ] Os critérios dos motivos de `unresolvedCalls` foram fixados no commit `111f8b2` sem definição na spec: registrar nas garantias e na spec 002 como **hipótese**. `externalType` = tipo ou `new T()` fora do checkout ou `base.M` com base externa; `untypedReceiver` = receptor sem tipo ou membro sobre outra expressão; `noLocalCandidate` = tipo local que não declara o método, ou `base.M` com todos os candidatos descartados; `discardedIncompatible` = todos os homônimos descartados pelo filtro. Avisar que chamadas a APIs externas inflam `externalType`.
- [ ] Registrar também os desvios aceitos dos tickets 09 e 10: `var x = new T { }` com tipo inferido; handler que repassa o próprio request não ganha `dispatches` para si; method group em argumento de construtor conta; method group sobre receptor sem tipo não gera ligação.
- [ ] `CONTEXT.md`, `tools.md` da skill, `tech-debt.md` e README atualizados.
- [ ] A spec 002 passa a `status: implementado`, com a tabela de entregas completa; `docs/specs/README.md` atualizado; ticket 12 removido (os demais saem conforme são integrados).
- [ ] Validação manual nos checkouts reais registrada como pendente se não houver acesso (não inventar números).
