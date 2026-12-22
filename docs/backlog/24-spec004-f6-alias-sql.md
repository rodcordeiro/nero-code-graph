# 24: spec 004 fatia 6 — alias de coluna do SQL para propriedade

**What to build:** quando o tipo do `Query<T>` resolve para um tipo local, cada coluna projetada com alias (`v.CASADINHA_BIN CasadinhaBin`, também `AS`) gera `maps_to` `INFERRED` da coluna para a propriedade de mesmo nome de `T` (comparação sem diferenciar maiúsculas; registrar a regra). Sem tipo resolvido ou sem propriedade homônima, nenhuma aresta. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), história 21.

**Blocked by:** 20, 23.

**Status:** done

- [x] Fixture: `SELECT` sobre view com alias projetado num DTO local; alias sem propriedade correspondente (sem aresta); `Query<T>` com `T` externo (sem aresta).
- [x] `shortestPath` da coluna da view até a coluna da tabela de destino passa pelo DTO, por um método que copia o valor e pela entidade mapeada por EF (cenário de linhagem da spec, com fixture pequena).
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas de implementação

- Alias lido pelo parser de `src/extractors/dotnet/dapper-sql.ts` (projeções do `SELECT`); o tipo vem do argumento genérico de `Query*<T>`/`Execute*<T>` ou, para `new CommandDefinition(...)`, do `X<T>(` que o envolve. O extrator .NET passa um resolvedor (`ProjectedProperties`, `projectedPropertiesOf`) que devolve as propriedades do tipo local único `T` e das bases locais (declaração mais próxima vence). Aresta `maps_to` coluna → propriedade, `INFERRED`, evidência na linha da chamada. Teste: `tests/codegraph/dotnet-dapper-sql.test.ts` (3 casos novos). Versão não alterada.
- **Regra registrada:** alias e nome da propriedade comparados sem diferenciar maiúsculas (`codloja` → `CodLoja`), como o Dapper faz no mapeamento padrão.
- **Hipótese:** só item do `SELECT` que é uma coluna sozinha (`v.COL Alias`, `v.COL AS Alias`, no nível de topo do statement) gera candidato; expressão, função, `CASE`, item após `TOP n` e subconsulta não geram.
- **Hipótese:** coluna projetada sem alias (`SELECT NOME`) não gera `maps_to`, embora o Dapper também a mapeie pelo nome — fora do escopo da história 21.
- **Hipótese:** multi-mapping (`Query<A, B, R>`), tipo genérico (`Query<List<T>>`), tipo ambíguo ou externo e tipo bloqueado não geram aresta.
- **Desvio (linhagem):** o ticket 22 (EF `maps_to`) não estava em `feat/spec-004-dados` na entrega; o cenário usa o caminho Dapper: coluna da view → DTO → `Copiar` (lê o DTO, grava a entidade) → `Inserir` → coluna do `INSERT`. Com o 22, o passo entidade → coluna pode usar o `maps_to` do EF.
- **Achado (para a spec):** o `shortestPath` é BFS dirigido e nada sai de um nó `property` (`reads`/`writes` vão do método para a propriedade). Um caminho único coluna → coluna, como pede a história 28, não existe com as direções atuais; o teste verifica a linhagem em segmentos que se encontram nos mesmos nós (`coluna → DTO`, `Copiar → DTO`, `Copiar → entidade`, `Copiar → coluna`). Fechar a história 28 pede uma decisão: aresta inversa, `shortestPath` não dirigido opcional ou aceitar a linhagem em segmentos.
