# 18: spec 003 fatia 6 — documentação, versão e fechamento

**What to build:** `dotnet-ast` sobe a versão menor (0.4.0), com a mudança de imports marcada como mudança de comportamento nas notas da versão; artefatos da versão anterior aparecem stale. Atualizar as garantias do grafo (novo significado de `imports` no .NET, o que conta como uso, formato dos atributos, critério de código de teste), o glossário (**Type use**, **Attribute**, **Test code**, **Production method without test path**), a spec 003 e `docs/specs/README.md` (status implementado, validação no Cupom pendente). Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 24–26 e seção "Documentação".

**Blocked by:** 13, 14, 15, 16, 17.

**Status:** ready-for-agent

- [ ] Um teste de freshness mostra um documento da versão anterior stale até o rebuild.
- [ ] Os ids de nó não mudam (a suíte de resolução existente passa sem alterar ids).
- [ ] Docs atualizadas; a validação manual no GrupoSonda.Cupom fica registrada como pendente na spec.
- [ ] `npm test` e typecheck verdes.
