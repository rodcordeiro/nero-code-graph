# 20: spec 004 fatia 2 — nós property e reads/writes por receptor tipado

**What to build:** cada propriedade declarada num tipo local (automática, com corpo, `init`; campos fora) vira nó `property` contido pela classe, com `declaredType` quando literal. Acessos com receptor tipado (`this`/implícito, variável e parâmetro tipados, receptor por criação, cadeia `a.B.C` de tipos locais) viram `reads`/`writes` método→propriedade, uma aresta por ponto de acesso, evidência na linha: `EXTRACTED` com alvo local único; `AMBIGUOUS` (no máximo um candidato) sem tipo; nada para tipo externo com homônimo local. Propriedade herdada de base local resolve para o nó da base. Lado esquerdo de atribuição = escrita; o resto = leitura. O bloco de qualidade ganha `unresolvedPropertyAccesses` por motivo (`untypedReceiver`, `externalType`, `noLocalCandidate`), com contagem e até 10 ids. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 1, 2, 5–9, 29, 30 e decisões "Extrator .NET → Propriedades/Acessos".

**Blocked by:** 19.

**Status:** ready-for-agent

- [ ] Fixture: entidade com propriedade automática, com corpo e `init`; herdeira lendo a propriedade da base; receptor sem tipo (`dynamic`/`var` externo); propriedade de tipo externo com homônimo local (sem aresta); cadeia `a.B.C` local.
- [ ] Indicadores no status.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
