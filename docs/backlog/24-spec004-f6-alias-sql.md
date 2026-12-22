# 24: spec 004 fatia 6 — alias de coluna do SQL para propriedade

**What to build:** quando o tipo do `Query<T>` resolve para um tipo local, cada coluna projetada com alias (`v.CASADINHA_BIN CasadinhaBin`, também `AS`) gera `maps_to` `INFERRED` da coluna para a propriedade de mesmo nome de `T` (comparação sem diferenciar maiúsculas; registrar a regra). Sem tipo resolvido ou sem propriedade homônima, nenhuma aresta. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), história 21.

**Blocked by:** 20, 23.

**Status:** ready-for-agent

- [ ] Fixture: `SELECT` sobre view com alias projetado num DTO local; alias sem propriedade correspondente (sem aresta); `Query<T>` com `T` externo (sem aresta).
- [ ] `shortestPath` da coluna da view até a coluna da tabela de destino passa pelo DTO, por um método que copia o valor e pela entidade mapeada por EF (cenário de linhagem da spec, com fixture pequena).
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
