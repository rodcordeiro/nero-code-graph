# 34: spec 006 fatias 2 e 3 — nós completos e funções de topo

**What to build:** nós `method` para `#privados` (id sem o `#`), `get`/`set`, propriedades com arrow ou function expression, membros de interface (método ou propriedade de tipo função, sob o nó `class` da interface) e funções de topo / `const`/`let` de topo com função (contidos pelo arquivo por `contains`, [ADR-0003](../ADRs/0003-funcoes-de-topo-como-metodos.md)). Classe abstrata e `export default` com nome viram nós. Declaration merging no mesmo arquivo = um nó, tratado como id colapsado. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 1–9 e 17, decisão "Nós".

**Blocked by:** 33.

**Status:** ready-for-agent

- [ ] Cada forma acima tem nó e recebe chamadas; chamada por porta aponta para o membro da interface, nunca para uma implementação.
- [ ] Nenhum id repetido; `#x` e `x` no mesmo arquivo colapsam e saem `AMBIGUOUS`; par `get`/`set` conta como uma declaração.
- [ ] Ids existentes não mudam.
- [ ] `npm test` e typecheck verdes.
