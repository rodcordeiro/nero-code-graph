# 31: spec 005 fatia 5 — shortestPath no conjunto com crosses_boundary

**What to build:** `cg_shortest_path` ganha parâmetro opcional para atravessar o conjunto (sem ele, igual a hoje). BFS sobre a união lógica dos grafos: nós de fronteira (`channel`, `table`) com o mesmo `boundaryName` viram ponto de passagem, emitido como hop `crosses_boundary` com o nome de fronteira, os dois `repoKey` e a proveniência do casamento (ADR 0007). Ids qualificados, envelope por grafo, strict freshness como no 30. Respeita `direction`/`relationFilter` do ticket 26 da 004. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 15–17 e decisão "Algoritmo".

**Blocked by:** 28, 29, 30.

**Status:** ready-for-agent

- [ ] Fixture de conjunto: repo A publica em `x_in`; repo B consome `x_in` e grava `T`; repo C lê `T`; caminho do publicador em A até o leitor em C com dois hops `crosses_boundary`.
- [ ] Tabela com owner num lado e sem no outro → hop `AMBIGUOUS`.
- [ ] Sem o parâmetro de conjunto, resultado igual ao atual. Nenhuma resposta com caminho absoluto.
- [ ] `npm test` e typecheck verdes.
