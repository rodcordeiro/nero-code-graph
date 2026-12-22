---
status: accepted
data: 2026-12-22
---

# Ligações candidatas entre abstrações, no schema v1

O caminho de execução que atravessa uma abstração é publicado como uma relação própria, `dispatches`, ao lado de `inherits` e `implements`, sem mudar o `schemaVersion` 1. Os casos são três: método de interface → implementação, chamador → handler do request e registrador → method group. Uma ligação `dispatches` é no máximo `INFERRED` e nunca `EXTRACTED`, porque quem escolhe o alvo real é código que o grafo não vê: o container de DI, o mediador ou a API externa que recebe o callback. Assim, quem filtra `EXTRACTED` mantém a garantia de estrutura confirmada, e quem não filtra consegue seguir `shortestPath` da entrada até o adaptador concreto.

## Opções consideradas

- **Ler o registro de DI** para escolher a implementação: depende de convenções de cada framework e de código executado na inicialização, e a extração sintática não consegue provar isso ([ADR-0001](0001-extracao-sintatica-sem-roslyn.md)).
- **Emitir `calls` `INFERRED`** em vez de criar uma relação nova: mistura "invoca" com "entrega para" e impede filtrar só o dispatch.
- **Criar nós para tipos externos e passar para o schema v2:** permitiria representar bases como `BaseController`, mas muda o formato do id e quebra referências já citadas em notas. Ficou como decisão à parte.

## Consequências

- **`dispatches` é a exceção de direção:** vai do ponto de entrega ao código executado, para que o BFS dirigido atravesse a abstração sem mudar o algoritmo. `inherits` e `implements` vão do herdeiro ou implementador para a base.
- **Validadores precisam aceitar os novos valores:** quem valida `EdgeKind` como conjunto fechado tem de ser atualizado. O único conhecido é o `relationFilter` do host MCP. Se aparecer outro consumidor que não tolere valores novos, a saída é o schema v2.
