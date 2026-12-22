---
status: accepted
data: 2026-12-22
---

# Ponto de fronteira e conjunto de grafos

A [spec 005](../specs/005.mensageria-e-fronteira-entre-repositorios.md) liga fluxos que atravessam vários checkouts por fila e por tabela. Cada GraphDocument continua descrevendo um checkout só (Q9, Q11). O grafo publica os **pontos de fronteira** que o código usa, e o host casa esses pontos entre os grafos de um **conjunto de grafos** no momento da consulta.

Contrato:

- **Tipo de nó `channel`** (fila ou tópico) e relações **`publishes`** / **`consumes`** (método → `channel`), sempre `INFERRED`, com evidência na linha da chamada. Entram no `schemaVersion` 2 como **tipos aditivos**, sem v3. É uma exceção explícita à regra de conjunto fechado do [ADR-0006](0006-schema-v2-nos-de-dados.md): o v2 saiu hoje, sem consumidor externo conhecido, e a troca de versão do extrator (`dotnet-ast` 0.6.0) já deixa os artefatos existentes stale.
- **Id e nome de fronteira de fila:** `channel:destino/nome`, ou `channel:nome` quando o código não informa o destino (vhost), em minúsculas. O atributo `boundaryName` é o id sem o prefixo `channel:`. O `channel` não tem arquivo dono; a `location` aponta para a primeira evidência. `makeNodeId` aplica a normalização e `parseNodeId` aceita o id sem `#`.
- **Nome de fronteira de tabela:** `NOME` em maiúsculas, igual ao id sem o prefixo `table:`. O owner continua atributo à parte (`owner`), fora do id e do `boundaryName`.
- **Casamento entre grafos:** `INFERRED` quando o nome completo é igual dos dois lados, inclusive owner ou destino quando os dois lados os têm; `AMBIGUOUS` quando falta owner ou destino num dos lados. Owners ou destinos explícitos e diferentes não casam. O casamento é calculado na consulta: nunca vira `GraphEdge`, nunca é persistido em artefato e nunca vai para `links:` (Q13).
- **Hop de resposta `crosses_boundary`:** existe só em `QueryHop` (`HopKind`), com `boundaryName` e a proveniência do casamento. Não é `EdgeKind`, então também não é valor de `relationFilter`.
- **Conjunto de grafos:** env `NCG_GRAPH_SET` = caminho de um JSON `[{ "repoKey": "...", "root": "..." }]`. Cada `root` passa pela allowlist (`NCG_ALLOWED_ROOTS`) e pela resolução de caminho que já existem. Cada checkout mantém o próprio artefato, a própria freshness e o próprio bound root; nada é copiado entre checkouts. Sem a env, o host continua com um checkout só.
- **Ids na resposta do conjunto:** `repoKey::nodeId` (`qualifyNodeId` / `splitQualifiedNodeId`). Um `repoKey` nunca contém `::`. Dentro de cada GraphDocument os ids continuam sem qualificação.

## Opções consideradas

- **`schemaVersion` 3 para `channel`:** respeita a regra de conjunto fechado, mas abre uma terceira versão viva no mesmo dia em que a v2 saiu, sem consumidor externo que a exija. O stale por versão do extrator já força o rebuild.
- **Fila com destino obrigatório no id:** evita colapsar filas homônimas de vhosts diferentes, mas a maior parte dos produtores não informa o destino em código; o nó sumiria em vez de casar `AMBIGUOUS`.
- **Tabela com owner no nome de fronteira:** separa schemas, mas o mesmo objeto citado com e sem owner deixaria de casar, que é o caso comum no Dapper (mesma razão do id sem owner no ADR-0006).
- **Aresta persistida entre checkouts ou um artefato unificado:** responde mais rápido, mas copia estrutura entre checkouts, cria um artefato sem bound root e fica stale sempre que qualquer lado muda.
- **Conjunto declarado em parâmetro de tool:** dispensa configuração, mas deixa o agente escolher raízes a cada chamada; com o arquivo, o operador declara o conjunto e a allowlist continua o único ponto de controle.

## Consequências

- **Freshness:** `dotnet-ast` sobe para 0.6.0 e todo artefato .NET anterior sai stale. TypeScript e PHP não mudam: não emitem `channel`.
- **Consumidor v2:** quem já lê v2 recebe um tipo de nó e duas relações a mais. A política do ADR-0006 vale aqui: ignorar tipos e relações desconhecidos, nunca falhar.
- **Host MCP:** `relationFilter` aceita `publishes` e `consumes`; `crosses_boundary` é recusado.
- **Manifest:** pode listar os nomes de fronteira do grafo (fatia 6), sem nodes, edges ou `links:` (Q13).
- **Hipótese a confirmar no nero-core:** nenhum consumidor faz `switch` exaustivo nos tipos de nó do v2.
- **Hipótese de fronteira de produto:** o Nero Knowledge guarda identidade e dono de cada integração; o code-graph só expõe nomes de fronteira. Se o nero-core tiver um registro de integrações, o formato de nome deve seguir o deste ADR.
- **Hipótese de segurança:** consultar vários checkouts na mesma sessão não amplia o acesso, porque cada raiz passa pela allowlist. A validar na revisão de segurança do pack.
- **Reversível com custo baixo:** remover `channel` e as relações exige baixar a versão do extrator e regenerar os artefatos .NET; ids de `file`/`class`/`method`/`property`/`table`/`column` não mudam.
