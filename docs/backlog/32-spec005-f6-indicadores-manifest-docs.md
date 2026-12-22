# 32: spec 005 fatia 6 — indicadores do conjunto, Manifest e documentação

**What to build:** no conjunto (resposta da listagem ou tool dedicada, registrar): filas com publicação sem consumo e com consumo sem publicação, e tabelas gravadas sem leitura no conjunto, como informação. Manifest do Knowledge Repo ganha a lista opcional de nomes de fronteira do grafo, sem nodes/edges/`links:` (Q13). Docs: garantias (`.agents/references/contracts.md`, skill `nero-code-graph`), roteamento Nero vs code-graph (`.agents/references/routing.md`), glossário (`CONTEXT.md`: **Boundary point**, **Boundary name**, **Channel**, **publishes**, **consumes**, **Graph set**, **crosses_boundary**), notas da versão (README, `dotnet-ast` 0.6.0), spec 005 implementada (validação no trio Cupom/ConsumerLegado/Legado pendente, em `tech-debt.md`), `docs/specs/README.md` (próxima: 006; ADR de fronteira resolvido). Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 23, 24, 26, 27 e "Documentação".

**Blocked by:** 31.

**Status:** ready-for-agent

- [ ] Fila só com produtor aparece no indicador (estender teste do conjunto).
- [ ] Manifest com nomes de fronteira e sem arestas (estender o teste do knowledge mirror).
- [ ] Docs atualizadas. `npm test` e typecheck verdes.
