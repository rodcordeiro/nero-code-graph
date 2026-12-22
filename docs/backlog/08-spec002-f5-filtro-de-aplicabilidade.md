# 08: spec 002 fatia 5 — filtro de aplicabilidade nos candidatos `AMBIGUOUS` + `unresolvedCalls`

**What to build:** receptores não resolvidos deixam de emitir candidatos com aridade incompatível (opcionais e `params` contam) e candidatos não genéricos para chamadas com argumentos genéricos explícitos. Sem candidato restante, não há aresta, e a chamada conta em `unresolvedCalls.discardedIncompatible`. `unresolvedCalls` também conta `untypedReceiver`, `externalType`, `noLocalCandidate`. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), histórias 42–44 e 48.

**Blocked by:** 06 (campos de `stats` e bloco de qualidade).

**Status:** ready-for-agent

- [ ] Homônimo com aridade incompatível não aparece entre os candidatos; opcional e `params` mantêm candidatos válidos.
- [ ] `x.M<T>()` com receptor não resolvido não tem candidato não genérico.
- [ ] `status().quality` mostra `unresolvedCalls` por motivo.
- [ ] Os testes atuais de resolução passam sem mudar expectativas, salvo as que a fatia torna mais precisas (justificar no commit).
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
