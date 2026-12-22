# 01: dotnet-ast — chamada direta sobre `new T(...)` resolve como receptor tipado

**What to build:** uma chamada feita diretamente sobre um objeto recém-criado (`new T(...).M()`) passa a gerar `calls` para `T.M`, com a mesma proveniência e as mesmas regras de aplicabilidade de uma variável `T x`. Hoje, `var x = new T(); x.M()` já resolve, mas a forma direta não gera aresta nenhuma. Por isso, um teste que instancia o serviço aparece sem chamar o método.

Origem: item 1 da triagem de confiabilidade (2026-11-12), critério "resolver `new T()`". É a fatia 3 da spec [dotnet-abstracoes-e-chamadas-indiretas](../specs/dotnet-abstracoes-e-chamadas-indiretas.md), que traz o detalhamento: histórias 23–28 e as decisões de "Receptor por criação de objeto".

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] `new T().M()`, `new T { }.M()`, `(new T()).M()` e `new T<U>().M()` geram `calls` para o método de `T` local, com evidência na linha da chamada.
- [ ] `new(...)` com tipo implícito não gera aresta confirmada.
- [ ] `new Externo().M()` não gera aresta para um homônimo local de `M`.
- [ ] Cadeias além do primeiro membro (`new T().P.M()`) seguem as regras atuais de cadeias.
- [ ] O teste atual que proíbe confirmar `M` local a partir de `new Other().M()` continua passando. O novo comportamento aponta para `Other.M`.
- [ ] A versão de `dotnet-ast` é incrementada, e o freshness marca os artefatos antigos.
- [ ] Testado pelo seam público `CodeGraph` com o extrator real; `npm test` e typecheck verdes.
