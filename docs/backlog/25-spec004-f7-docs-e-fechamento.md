# 25: spec 004 fatia 7 — documentação e fechamento

**What to build:** garantias do grafo (`.agents/references/contracts.md` e skill `nero-code-graph`): relações novas e proveniência de cada uma, o que o parser de SQL entende e não entende, efeito para quem filtra `EXTRACTED`, indicadores `unparsedSql` e `unresolvedPropertyAccesses`. Glossário (`CONTEXT.md`): **Property**, **Data node**, **Table**, **Column**, **reads**, **writes**, **maps_to**, **Unparsed SQL**. Notas da versão (README) do `schemaVersion` 2 / `dotnet-ast` 0.5.0. Spec 004 com status "implementado (validação no Cupom e no ConsumerLegado pendente)", tabela de entregas, hipóteses e desvios dos tickets 19–24; `docs/specs/README.md` atualizado (próxima: 005; decisão transversal do v2 resolvida pelo ADR 0006). Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), seção "Documentação" e história 34.

**Blocked by:** 19, 20, 21, 22, 23, 24.

**Status:** ready-for-agent

- [ ] Docs atualizadas; validação manual registrada como pendente (`tech-debt.md`).
- [ ] Ids de `file`/`class`/`method` inalterados (suíte de resolução existente passa sem mudar ids).
- [ ] `npm test` e typecheck verdes.
