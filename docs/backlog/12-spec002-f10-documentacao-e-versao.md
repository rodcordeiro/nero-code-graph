# 12: spec 002 fatia 10 — documentação, versão e fechamento da spec

**What to build:** documentar tudo o que as fatias 1, 4, 5, 7, 8 e 9 entregaram e publicar a versão. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), seção "Documentação" e "Decisões de teste" (validação).

**Blocked by:** 06, 07, 08, 09, 10, 11.

**Status:** ready-for-agent

- [ ] `dotnet-ast` sobe de 0.2.0 para 0.3.0 (uma versão para a entrega inteira), testes que fixam a versão atualizados, e um teste de freshness mostra um documento 0.2.0 como stale.
- [ ] Garantias do grafo (`.agents/references/contracts.md`): relações e formas novas, casos sem aresta, significado de cada indicador, efeito para quem filtra `EXTRACTED`.
- [ ] `CONTEXT.md`, `tools.md` da skill, `tech-debt.md` e README atualizados.
- [ ] A spec 002 passa a `status: implementado`, com a tabela de entregas completa; `docs/specs/README.md` atualizado; ticket 12 removido (os demais saem conforme são integrados).
- [ ] Validação manual nos checkouts reais registrada como pendente se não houver acesso (não inventar números).
