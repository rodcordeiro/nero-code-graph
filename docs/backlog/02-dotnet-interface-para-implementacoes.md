# 02: dotnet-ast — método de interface liga às implementações locais como candidatas

**What to build:** quem segue um caminho que chega a um método de interface (uma porta) consegue continuar até as implementações locais (os adaptadores) por ligações `dispatches` `INFERRED`, uma por implementação. A chamada continua apontando para a interface, e o grafo não afirma qual implementação o container de DI escolhe ([ADR-0002](../ADRs/0002-ligacoes-candidatas-entre-abstracoes.md)). Hoje, `shortestPath` do handler até o repositório concreto retorna `path_not_found`.

Origem: item 1 da triagem de confiabilidade (2026-11-12), critério "implementações candidatas usam `INFERRED`". É a fatia 6 da spec [dotnet-abstracoes-e-chamadas-indiretas](../specs/dotnet-abstracoes-e-chamadas-indiretas.md), que traz o detalhamento: histórias 10–15 e as decisões de "Interface → implementação".

**Blocked by:** fatia 2 da mesma spec (lista de bases completa + `inherits`/`implements` + `relationFilter`). Essa fatia ainda não tem ticket, e o reconhecimento de quem implementa uma interface depende dela.

**Status:** ready-for-agent

- [ ] Para cada método de interface local, há uma aresta `dispatches` `INFERRED` para cada método compatível (mesmo nome e aridade) das classes que implementam a interface, direta ou indiretamente.
- [ ] Um método herdado de uma base local conta como implementação, e a implementação explícita (`IFoo.M`) também.
- [ ] Duas implementações locais geram duas candidatas.
- [ ] Homônimos de classes que não implementam a interface não recebem ligação.
- [ ] `shortestPath` do chamador da porta até o método do adaptador concreto passa por `dispatches`.
- [ ] Quem filtra só `EXTRACTED` não recebe `dispatches`.
- [ ] O `relationFilter` do host MCP aceita `dispatches`.
- [ ] A versão de `dotnet-ast` é incrementada; testado pelo seam público `CodeGraph`; `npm test` e typecheck verdes.
