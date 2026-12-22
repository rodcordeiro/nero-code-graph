---
name: code-graph
description: >-
  Code graph estático do repositório em .nero-code-graph/graph.json, sem MCP. Use para
  quem chama/importa X, impacto de uma mudança, caminho A→B, membros e hierarquia de uma
  classe, quem lê/grava tabela, coluna ou propriedade, métodos por atributo (endpoints,
  jobs) e candidatos a código morto.
---

# code-graph

O grafo é um arquivo JSON (**GraphDocument**) gerado pelo nero-code-graph a partir de uma análise sintática do checkout: nós `file` / `class` / `method` / `property` / `table` / `column` e arestas dirigidas (`calls`, `imports`, `reads`, `writes`...) com **proveniência** e **evidência** `arquivo:linha`. Aqui ele é lido direto do disco; esta skill não gera nem atualiza o grafo.

Formato completo (tipos de nó e aresta, ids, atributos, `stats`): [schema.md](schema.md).

## Passos

### 1. Localizar e datar o grafo

Rode da raiz do repositório o `scripts/cg.mjs` desta skill (Node ≥ 18, sem dependências; os exemplos supõem a skill em `.agents/skills/code-graph/`). Ele sobe diretórios até achar `.nero-code-graph/graph.json`; `--graph <arquivo>` aponta outro:

```sh
node .agents/skills/code-graph/scripts/cg.mjs status
```

Sem Node, use as receitas de [manual-queries.md](manual-queries.md).

Classifique o grafo:

- **fresco**: `commitMatchesHead: true` e `git status` sem mudanças em arquivos de código;
- **defasado**: commit diferente ou arquivos alterados depois de `builtAt`. Continua útil como mapa, mas todo salto que entrar na resposta é conferido no arquivo;
- **v1** (`schemaVersion: 1`): sem nós de dados; perguntas de tabela/coluna/propriedade caem para leitura de código.

Para regenerar, o humano roda o nero-code-graph (`cg_generate_graph`) no checkout.

**Concluído quando** o estado (fresco / defasado / v1) está dito ao usuário junto com `gitCommit` e `builtAt`.

### 2. Achar os ids

Toda consulta parte de um id exato:

| Nó | Id |
| --- | --- |
| arquivo | `file:src/orders/Order.cs#Order.cs` |
| classe / interface / record | `class:src/orders/Order.cs#Order` |
| método | `method:src/orders/Order.cs#Close` (sem a classe) |
| propriedade | `property:src/orders/Order.cs#Order.Total` |
| tabela / coluna | `table:ORDERS`, `column:ORDERS.TOTAL` (maiúsculas, sem owner) |

```sh
node .agents/skills/code-graph/scripts/cg.mjs find PlaceOrder --kind method
```

Caminhos são relativos à raiz, com `/`. Métodos homônimos no mesmo arquivo (sobrecargas, duas classes no mesmo arquivo) colapsam num id só: trate o resultado como a união deles.

**Concluído quando** cada símbolo da pergunta tem um id que `node <id>` encontra.

### 3. Consultar

| Pergunta | Comando |
| --- | --- |
| Quem chama o método X? | `neighbors <id> --dir in --rel calls,dispatches` |
| O que X chama? | `neighbors <id> --dir out --rel calls,dispatches` |
| Quem usa / importa o arquivo X? | `neighbors <file-id> --dir in --rel imports` |
| Impacto transitivo de mudar X | `impact <id> --depth 3` |
| X alcança Y? Por onde? | `path <x> <y>` |
| Métodos e propriedades da classe | `neighbors <class-id> --dir out --rel method,contains` |
| Herança e interfaces | `neighbors <class-id> --rel inherits,implements` |
| Implementações de um método de interface | `neighbors <id> --dir out --rel dispatches` |
| Quem lê / grava a tabela, coluna ou propriedade | `impact <id> --rel reads,writes --depth 1` |
| Onde a entidade / propriedade é persistida | `neighbors <id> --dir out --rel maps_to` |
| Só produção ou só teste | acrescente `--tests production` ou `--tests test` |
| Só estrutura confirmada | acrescente `--prov EXTRACTED` |

`calls` liga método a método: a classe não agrega as chamadas dos seus métodos. Para "quem chama a classe X", liste os métodos (`--rel method`) e consulte cada um. Métodos por atributo (`[HttpGet]`, `[Task]`, `[Authorize]`) e candidatos a código morto saem do JSON; receitas em [manual-queries.md](manual-queries.md).

**Concluído quando** cada símbolo da pergunta foi consultado em todas as direções e relações que ela pede, com `impact` (e não só `neighbors`) quando a pergunta é de impacto.

### 4. Pesar a proveniência e responder

| Proveniência | Leitura |
| --- | --- |
| `EXTRACTED` | prova estática: cite como fato |
| `INFERRED` | ligação provável (interface → implementação, request → handler, SQL do Dapper): cite como candidata |
| `AMBIGUOUS` | homônimo plausível sem tipo resolvido: abra o arquivo na evidência e confirme antes de citar |

O grafo cobre a estrutura estática **local**. Leia o código quando a resposta depende de despacho em tempo de execução, escolha do container de DI, reflexão, extension methods, SQL montado em tempo de execução ou chamadores em outros repositórios. Resultado vazio pede o mesmo cuidado: confira `stats.unresolvedCalls` e `stats.methodsWithoutCalls` (no [schema.md](schema.md)) e faça um grep pelo nome antes de afirmar "ninguém chama".

**Concluído quando** cada afirmação da resposta traz `arquivo:linha` e proveniência, os saltos `INFERRED`/`AMBIGUOUS` estão marcados como candidatos, e o estado do grafo do passo 1 aparece na resposta.
