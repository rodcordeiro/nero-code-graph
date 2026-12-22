# 18: spec 003 fatia 6 — documentação, versão e fechamento

**What to build:** `dotnet-ast` sobe a versão menor (0.4.0), com a mudança de imports marcada como mudança de comportamento nas notas da versão; artefatos da versão anterior aparecem stale. Atualizar as garantias do grafo (novo significado de `imports` no .NET, o que conta como uso, formato dos atributos, critério de código de teste), o glossário (**Type use**, **Attribute**, **Test code**, **Production method without test path**), a spec 003 e `docs/specs/README.md` (status implementado, validação no Cupom pendente). Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 24–26 e seção "Documentação".

**Blocked by:** 13, 14, 15, 16, 17.

**Status:** done

- [x] Um teste de freshness mostra um documento da versão anterior stale até o rebuild.
- [x] Os ids de nó não mudam (a suíte de resolução existente passa sem alterar ids).
- [x] Docs atualizadas; a validação manual no GrupoSonda.Cupom fica registrada como pendente na spec.
- [x] `npm test` e typecheck verdes.

## Notas de implementação

- `dotnet-ast` 0.3.0 → 0.4.0. Notas da versão no README, com a mudança de `imports` marcada como mudança de comportamento.
- **ADR novo:** [0005](../ADRs/0005-imports-dotnet-por-uso-de-tipo.md) registra a troca de significado de `imports` no .NET, porque reverte o "fora do escopo" da spec 002 e muda a semântica de uma aresta para consumidores.
- Freshness: o `it.each` de `tests/codegraph/freshness.test.ts` ganhou o caso `dotnet-ast` 0.3.0 → 0.4.0 (documento anterior stale até o rebuild), e o teste V5, que usa o extrator real, fixa `extractorVersion` 0.4.0. Nenhum teste novo.
- Ids de nó: a suíte de resolução passou sem alterar ids.
- Garantias em `.agents/references/contracts.md` (seção "Imports por uso, atributos e código de teste" + campos novos do bloco `quality`), `tools.md`/`SKILL.md` da skill, glossário em `CONTEXT.md` (**Type use**, **Attribute**, **Test code**, **Production method without test path**), `tech-debt.md`, spec 003 (entregas, hipóteses e pendências) e `docs/specs/README.md` (próxima: 004).
- As hipóteses e o desvio aceito dos tickets 13–17 foram levados para a spec e para as garantias, marcados como hipótese.
- **Desvio:** o ticket fica no backlog marcado como `done` (a spec 002 removeu o ticket de fechamento). A remoção dos tickets 13–18 fica para a integração da branch.
