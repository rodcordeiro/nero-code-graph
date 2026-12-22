---
status: accepted
data: 2026-12-22
---

# `schemaVersion` 2: nós de dados (`property`, `table`, `column`)

O contrato passa a `schemaVersion` 2 para acomodar a [spec 004](../specs/004.dotnet-dados-propriedades-e-persistencia.md). Entram três tipos de nó (`property`, `table`, `column`) e três relações (`reads`, `writes`, `maps_to`); `contains` passa a ligar também classe → propriedade e tabela → coluna. Até aqui os consumidores tratam o conjunto de tipos de nó como fechado em `file`, `class` e `method` ([ADR-0003](0003-funcoes-de-topo-como-metodos.md)), então um tipo novo é mudança estrutural e não campo aditivo.

Formato dos ids:

- **`property`:** `property:caminho#Classe.Propriedade`, estável entre rebuilds enquanto classe e nome não mudam. O método continua `method:caminho#Nome`, sem a classe: a assimetria é aceita, porque mudar o id de método quebraria referências já citadas (Q10). Propriedades homônimas de classes diferentes no mesmo arquivo não colapsam.
- **`table`:** `table:NOME`; **`column`:** `column:TABELA.COLUNA`. Não têm arquivo dono: o nome é normalizado em maiúsculas e sem o owner. `owner` e `objectType` (`table` | `view`) são atributos opcionais do nó; a `location` aponta para a primeira evidência. `makeNodeId` aplica a normalização e `parseNodeId` aceita os ids sem `#`.

Os três extratores emitem v2 (`GRAPH_SCHEMA_VERSION` = 2); TypeScript e PHP continuam sem nós de dados. O `CodeGraph` lê documentos v1 e v2, e um documento armazenado com `schemaVersion` diferente do atual sai `stale` até o rebuild, independentemente da versão do extrator.

## Opções consideradas

- **v2 só no .NET, `CodeGraph` aceitando v1 e v2 por extrator:** evita rebuild de artefatos TS/PHP, mas obriga cada consumidor a decidir o conjunto de tipos pela combinação extrator + versão, e deixa duas versões vivas sem prazo.
- **Manter `schemaVersion` 1 e tratar os tipos novos como aditivos:** quebra a garantia de conjunto fechado para quem faz `switch` no tipo de nó.
- **Id de propriedade seguindo o método (`property:caminho#Nome`):** simétrico, mas herda a regra de colisão do método justamente nos DTOs e entidades, onde nomes como `Id` e `Nome` se repetem.
- **Id de tabela com owner (`table:OWNER.NOME`):** separa owners, mas a mesma tabela citada com e sem owner viraria dois nós, e a maior parte do SQL do Dapper não escreve o owner.

## Consequências

- **Freshness:** a regra de stale ganha a comparação de `schemaVersion` com a versão atual. Todo artefato v1 (dos três extratores) aparece stale até o `cg_generate_graph`. `dotnet-ast` sobe para 0.5.0; TypeScript (0.2.0) e PHP (0.1.1) **não** mudam de versão, porque a troca de schema já invalida os artefatos v1 e o documento deles não muda.
- **Envelope:** `QueryEnvelope.schemaVersion` passa a informar a versão do documento que respondeu (1 enquanto não houver rebuild com `allowStale`), não a constante.
- **Host MCP:** `relationFilter` aceita `reads`, `writes` e `maps_to`. Não existe hoje filtro por tipo de nó no host; quando existir, aceita os tipos novos.
- **Manifest do Knowledge Repo** continua com o próprio `schemaVersion` 1: ele não carrega nós nem arestas (Q13).
- **Hipótese:** owners diferentes com o mesmo nome de tabela colapsam num nó só. A confirmar com o uso na Casadinha BIN.
- **Hipótese a confirmar no nero-core:** os consumidores atuais leem só `file`, `class` e `method`. A política para consumidor v1 diante de um documento v2 é ignorar tipos de nó e relações desconhecidos ou reconstruir com a versão nova; nenhum consumidor deve falhar por um tipo desconhecido.
- **Fora desta decisão:** o nó `channel` da [spec 005](../specs/005.mensageria-e-fronteira-entre-repositorios.md) e o seu id, que pedem ADR próprio.
- **Reversível com custo:** voltar a v1 exige baixar a constante, remover os tipos novos e regenerar os artefatos; ids de `file`/`class`/`method` não mudam em nenhum sentido.
