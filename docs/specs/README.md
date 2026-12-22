# Specs — ordem de implantação

O prefixo `NNN.` dá a ordem de implantação recomendada: a menor spec pendente é a próxima a atacar (hoje, a 005). Uma spec nova entra com o próximo número livre. Para mudar a prioridade, renomeie os arquivos e atualize os links, que são relativos ao nome do arquivo.

| # | Spec | Status | Depende de | Por que nesta posição |
| --- | --- | --- | --- | --- |
| 001 | [dotnet-chamadas-herdadas](001.dotnet-chamadas-herdadas.md) | implementado | — | Base da resolução por hierarquia; histórico. |
| 002 | [dotnet-abstracoes-e-chamadas-indiretas](002.dotnet-abstracoes-e-chamadas-indiretas.md) | implementado (`dotnet-ast` 0.3.0; validação nos checkouts reais pendente) | — | Base das demais: indicadores de qualidade (fatia 1), pontos de entrada (fatia 9) e method group (fatia 8) já estão disponíveis. Resta só a validação manual no Cupom e no ConsumerLegado. |
| 003 | [dotnet-atributos-e-imports-por-uso](003.dotnet-atributos-e-imports-por-uso.md) | implementado (`dotnet-ast` 0.4.0; validação no GrupoSonda.Cupom pendente) | 002 fatia 1 (indicadores) e fatia 9 (pontos de entrada) | Entregue: `imports` .NET por uso de tipo ([ADR-0005](../ADRs/0005-imports-dotnet-por-uso-de-tipo.md)), atributos e código de teste no nó, com filtros e indicadores. Resta só a validação manual no Cupom. |
| 004 | [dotnet-dados-propriedades-e-persistencia](004.dotnet-dados-propriedades-e-persistencia.md) | implementado (`dotnet-ast` 0.5.0, `schemaVersion` 2; validação no Cupom e no ConsumerLegado pendente) | [ADR-0006](../ADRs/0006-schema-v2-nos-de-dados.md); 002 fatia 1 (indicadores) | Entregue: nós `property`/`table`/`column`, `reads`/`writes`/`maps_to` (acesso tipado, SQL do Dapper, EF Core, alias de SQL), indicadores e `shortestPath` com `direction: "both"` para a linhagem. Resta só a validação manual. |
| 005 | [mensageria-e-fronteira-entre-repositorios](005.mensageria-e-fronteira-entre-repositorios.md) | pendente (fatia 1 — ADR e contrato — feita) | 004 (nós de tabela, já em v2); 002 fatia 8; [ADR-0007](../ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md) | Usa as tabelas da 004 como ponto de fronteira. O `channel` entra no v2 como tipo aditivo (ADR-0007). |
| 006 | [typescript-paridade-dotnet](006.typescript-paridade-dotnet.md) | pendente (sobrecarga como nó único entregue em `typescript-ast` 0.2.0) | contrato da 002 (já existe); 002 fatia 1 só para os indicadores | Nenhum checkout TypeScript real a pressiona hoje. Não toca o extrator .NET e pode correr em paralelo. |

## Decisões transversais pendentes

- ~~**ADR do `schemaVersion` 2**~~ — resolvida pelo [ADR-0006](../ADRs/0006-schema-v2-nos-de-dados.md) (ids de propriedade, tabela e coluna; v2 nos três extratores; política de consumidor v1 como hipótese a confirmar no nero-core). O id do nó `channel` da 005 ficou fora e vai no ADR de fronteira abaixo.
- ~~**ADR de ponto de fronteira e conjunto de grafos**~~ (005) — resolvida pelo [ADR-0007](../ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md) (`channel` aditivo no v2, nome de fronteira, casamento na consulta, `NCG_GRAPH_SET`, ids `repoKey::nodeId`). O limite com o Nero Knowledge segue como hipótese a confirmar no nero-core.
