# 37: spec 006 fatia 6 — aplicabilidade e chamadas não resolvidas

**What to build:** candidatos `AMBIGUOUS` passam por aridade (opcionais, valor padrão, rest) e por argumentos de tipo explícitos (descartam candidato não genérico). `stats.unresolvedCalls` preenchido por motivo, com os critérios de `.agents/references/contracts.md`. Argumento com spread não permite descartar por aridade. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 24, 25 e 37–39, decisão "Filtro de aplicabilidade".

**Blocked by:** 34.

**Status:** ready-for-agent

- [ ] Aridade incompatível: sem aresta, conta em `discardedIncompatible`; opcionais, padrão, rest e spread mantêm o candidato.
- [ ] Os quatro motivos cobertos por fixture e visíveis em `status().quality`.
- [ ] `npm test` e typecheck verdes.
