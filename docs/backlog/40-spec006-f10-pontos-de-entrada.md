# 40: spec 006 fatia 10 — pontos de entrada e métodos sem chamada

**What to build:** `stats.methodsWithoutCalls` com os motivos e a prioridade de `.agents/references/contracts.md`. Ponto de entrada: decorators de rota, mensageria, agendamento e eventos listados na spec; funções de topo `main` e `bootstrap`; membro que sobrescreve base não resolvida. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 39–41, decisão "Pontos de entrada".

**Blocked by:** 37, 38, 39.

**Status:** ready-for-agent

- [ ] Cada família de decorator, `bootstrap` e override de base externa contam como `entrypoint`.
- [ ] Callbacks de `it`/`test`/`describe` não aparecem no indicador.
- [ ] `npm test` e typecheck verdes.
