# Specs — ordem de implantação

O prefixo `NNN.` dá a ordem de implantação recomendada: a menor spec pendente é a próxima a atacar. Uma spec nova entra com o próximo número livre. Para mudar a prioridade, renomeie os arquivos e atualize os links, que são relativos ao nome do arquivo.

| # | Spec | Status | Depende de | Por que nesta posição |
| --- | --- | --- | --- | --- |
| 001 | [dotnet-chamadas-herdadas](001.dotnet-chamadas-herdadas.md) | implementado | — | Base da resolução por hierarquia; histórico. |
| 002 | [dotnet-abstracoes-e-chamadas-indiretas](002.dotnet-abstracoes-e-chamadas-indiretas.md) | pendente (fatias 2, 3 e 6 entregues em `dotnet-ast` 0.2.0) | — | Já está em andamento. A fatia 1 (`stats` preservado + bloco de qualidade) é pré-requisito dos indicadores das specs 003, 004, 005 e 006, e a fatia 8 (method group) liga consumo a processamento na 005. Próximo passo: **fatia 1**. |
| 003 | [dotnet-atributos-e-imports-por-uso](003.dotnet-atributos-e-imports-por-uso.md) | pendente | 002 fatia 1 (indicadores) e fatia 9 (pontos de entrada) | Maior ganho por esforço: os `imports` por namespace são cerca de 85% das arestas do Cupom e não respondem "quem usa X". Continua no `schemaVersion` 1, então entra antes da troca de schema. |
| 004 | [dotnet-dados-propriedades-e-persistencia](004.dotnet-dados-propriedades-e-persistencia.md) | pendente | ADR do `schemaVersion` 2; 002 fatia 1 (indicadores) | Alto valor (linhagem de dado na Casadinha BIN), mas é a mudança estrutural do contrato (v2) e precisa de ADR antes da primeira fatia. |
| 005 | [mensageria-e-fronteira-entre-repositorios](005.mensageria-e-fronteira-entre-repositorios.md) | pendente | 004 (nós de tabela, mesma troca para v2); 002 fatia 8; ADR de fronteira | Usa as tabelas da 004 como ponto de fronteira, e a sua fatia 2 (`channel`) sai junto com a troca de schema. |
| 006 | [typescript-paridade-dotnet](006.typescript-paridade-dotnet.md) | pendente (sobrecarga como nó único entregue em `typescript-ast` 0.2.0) | contrato da 002 (já existe); 002 fatia 1 só para os indicadores | Nenhum checkout TypeScript real a pressiona hoje. Não toca o extrator .NET e pode correr em paralelo. |

## Decisões transversais pendentes

- **ADR do `schemaVersion` 2** (004, coordenado com a 005): formato de id de propriedade, tabela, coluna e `channel`; política para consumidores v1; versão emitida pelos extratores TypeScript e PHP.
- **ADR de ponto de fronteira e conjunto de grafos** (005): formato do nome de fronteira e limite com o Nero Knowledge. Hipótese a confirmar no nero-core.
