# 25: spec 004 fatia 7 — documentação e fechamento

**What to build:** garantias do grafo (`.agents/references/contracts.md` e skill `nero-code-graph`): relações novas e proveniência de cada uma, o que o parser de SQL entende e não entende, efeito para quem filtra `EXTRACTED`, indicadores `unparsedSql` e `unresolvedPropertyAccesses`. Glossário (`CONTEXT.md`): **Property**, **Data node**, **Table**, **Column**, **reads**, **writes**, **maps_to**, **Unparsed SQL**. Notas da versão (README) do `schemaVersion` 2 / `dotnet-ast` 0.5.0. Spec 004 com status "implementado (validação no Cupom e no ConsumerLegado pendente)", tabela de entregas, hipóteses e desvios dos tickets 19–24; `docs/specs/README.md` atualizado (próxima: 005; decisão transversal do v2 resolvida pelo ADR 0006). Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), seção "Documentação" e história 34.

**Blocked by:** 19, 20, 21, 22, 23, 24.

**Status:** done

- [x] Docs atualizadas; validação manual registrada como pendente (`tech-debt.md`).
- [x] Ids de `file`/`class`/`method` inalterados (suíte de resolução existente passa sem mudar ids).
- [x] `npm test` e typecheck verdes.

## Notas da entrega

- Garantias: seção "Dados" em `.agents/references/contracts.md` (nós, relações e proveniência, acessos, o que o parser de SQL entende e não entende, EF Core, efeito de filtrar `EXTRACTED`, linhagem com `direction: "both"`) e linhas `unresolvedPropertyAccesses`/`unparsedSql` no bloco de qualidade. O desvio do ticket 26 já estava documentado em `contracts.md`/`tools.md`/spec; foi integrado, não duplicado.
- Skill: `tools.md` (seção de dados, `relationFilter` com `reads`/`writes`/`maps_to`, indicadores, versão atual 0.5.0 / v2) e `SKILL.md`.
- Glossário (`CONTEXT.md`): Property, Data node, Table, Column, reads, writes, maps_to, Unparsed SQL (+ Unresolved property access); Quality block passa a citar 0.5.0.
- README: notas do `schemaVersion` 2 / `dotnet-ast` 0.5.0 e escopo de nós/arestas.
- Spec 004 implementada (validação pendente) com tabela de entregas e hipóteses/desvios dos tickets 19–24 e 26; `docs/specs/README.md` aponta a 005 e marca a decisão do v2 como resolvida pelo ADR-0006. O "Por que" da 005 deixou de dizer que o `channel` sai junto com a troca de schema (o v2 saiu sem ele; decisão pendente no ADR de fronteira).
- Ids: a suíte de resolução existente passa sem mudar ids (o diff de `tests/` contra `main` só troca `schemaVersion` 1 → 2 em fixtures sintéticas e acrescenta testes).
- Sem mudança de código nem de versão.
