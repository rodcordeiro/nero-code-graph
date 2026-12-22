# 30: spec 005 fatia 4 — conjunto de grafos no host, listagem e consulta de ponto de fronteira

**What to build:** host MCP lê `NCG_GRAPH_SET` (ADR 0007); sem ela, nada muda. Cada checkout do conjunto passa pela allowlist e resolução de caminho existentes (fora → recusado com erro claro) e tem seu próprio `CodeGraph`/GraphStore/artefato. Tools novas (nomes a decidir no padrão `cg_*`, registrar): listar os grafos do conjunto (`repoKey`, existe, freshness/stale, fingerprint, versão do extrator) e consultar um ponto de fronteira por `boundaryName` em todos os grafos (hops `publishes`/`consumes`/`reads`/`writes` de cada grafo, ids qualificados `repoKey::nodeId`, envelope por grafo). Strict freshness: recusa se algum grafo envolvido estiver stale, salvo `allowStale`. Nenhuma resposta traz caminho absoluto. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 12–14, 16, 18–22, decisão "CodeGraph e host MCP".

**Blocked by:** 27.

**Status:** ready-for-agent

- [ ] Seam: testes do host carregando 2–3 checkouts temporários com `repoKey` diferentes (fontes C# com tabelas via Dapper bastam; canais entram quando o 28 estiver na base).
- [ ] Checkout fora da allowlist recusado; tools atuais sem conjunto iguais; nenhuma resposta com caminho absoluto; stale + strict recusa.
- [ ] `npm test` e typecheck verdes.
