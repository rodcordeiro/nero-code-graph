# 20: spec 004 fatia 2 — nós property e reads/writes por receptor tipado

**What to build:** cada propriedade declarada num tipo local (automática, com corpo, `init`; campos fora) vira nó `property` contido pela classe, com `declaredType` quando literal. Acessos com receptor tipado (`this`/implícito, variável e parâmetro tipados, receptor por criação, cadeia `a.B.C` de tipos locais) viram `reads`/`writes` método→propriedade, uma aresta por ponto de acesso, evidência na linha: `EXTRACTED` com alvo local único; `AMBIGUOUS` (no máximo um candidato) sem tipo; nada para tipo externo com homônimo local. Propriedade herdada de base local resolve para o nó da base. Lado esquerdo de atribuição = escrita; o resto = leitura. O bloco de qualidade ganha `unresolvedPropertyAccesses` por motivo (`untypedReceiver`, `externalType`, `noLocalCandidate`), com contagem e até 10 ids. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 1, 2, 5–9, 29, 30 e decisões "Extrator .NET → Propriedades/Acessos".

**Blocked by:** 19.

**Status:** done

- [x] Fixture: entidade com propriedade automática, com corpo e `init`; herdeira lendo a propriedade da base; receptor sem tipo (`dynamic`/`var` externo); propriedade de tipo externo com homônimo local (sem aresta); cadeia `a.B.C` local.
- [x] Indicadores no status.
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

**Notas da entrega:**
- Teste: `tests/codegraph/dotnet-properties.test.ts` (seam `CodeGraph`, 3 casos). Código num bloco próprio do extrator (`extractProperties`/`indexProperties`/`emitPropertyAccesses`), chamado uma vez por método dentro do laço de chamadas para reaproveitar `bindingType` (this/implícito, locais e parâmetros tipados, `var` por criação, campos).
- Contrato: `GraphNode.declaredType` (só `property`, tipo como escrito, sem espaços); `GraphStats.unresolvedPropertyAccesses` (`SampledCount` por motivo; ids de exemplo = métodos que acessam). Versão não mudou (0.5.0).
- Receptor por criação: `new T(...).B` e `new T { }.B`; resultado de chamada ou indexador é receptor sem tipo.
- Campo no meio da cadeia é seguido pelo tipo declarado, sem aresta.
- **Hipótese:** `untypedReceiver` e `externalType` só contam quando existe propriedade local com o nome acessado (sem homônimo o membro não é propriedade do checkout — evita contar todo `str.Length`). `noLocalCandidate` conta quando o tipo local não tem propriedade, campo nem método com o nome.
- **Hipótese:** cabeça maiúscula sem binding que não resolve para tipo local é namespace ou tipo externo estático; não conta.
- **Hipótese:** método com id colapsado (sobrecarga) continua emitindo `EXTRACTED` — o alvo de propriedade é único; diferente de `calls`, onde a colisão afeta o alvo.
- Desvios/limites: acessos dentro de acessores de propriedade (get/set com corpo) não são atribuídos (não são nós `method`); propriedades posicionais de `record` não viram nó; implementação explícita de propriedade de interface fica fora; `+=`/`??=`, inicializador (membro à esquerda é ignorado) e lambda tipada ficam para o ticket 21. Cast `(T)x` com propriedade homônima de tipo pode gerar leitura falsa (heurística textual).
