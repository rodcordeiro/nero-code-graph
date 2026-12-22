# 06: spec 002 fatia 1 — `rebuild` preserva o `stats` + bloco de qualidade + `unresolvedBases`

**What to build:** o `rebuild` deixa de descartar o `stats` produzido pelo extrator (recalcula só `nodeCount`/`edgeCount`), e `status()` ganha o bloco de qualidade opcional, exposto por `cg_graph_status`. Inclui o `unresolvedBases` que ficou de fora da fatia 2. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), seções "Contrato", "CodeGraph e host MCP" e histórias 45–47.

**Blocked by:** None.

**Status:** ready-for-agent

- [x] `GraphDocument.stats` ganha **todos** os campos opcionais da spec de uma vez (`unresolvedBases`, `unresolvedCalls` por motivo, `dispatchLinks`, `methodsWithoutCalls` por motivo com contagem + até 10 ids), para os tickets 08, 10 e 11 só os preencherem.
- [x] `rebuild` mantém os campos recebidos do extrator.
- [x] `status()` traz `quality` quando há documento: percentual de `calls` `AMBIGUOUS`, métodos de interface sem `dispatches` de saída (derivados das arestas) e os campos de `stats` repassados. Envelope e campos atuais não mudam.
- [x] `dotnet-ast` preenche `unresolvedBases` (referências da lista de bases que não resolvem para tipo local).
- [x] Testes no seam `CodeGraph` (o `stats` sobrevive ao rebuild e aparece no status; a base externa entra em `unresolvedBases`) e no host (`cg_graph_status` expõe o bloco).
- [x] Não subir a versão do extrator (fica para o ticket 12). `npm test` e typecheck verdes.
