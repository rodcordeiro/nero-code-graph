---
status: accepted
data: 2026-12-22
---

# Funções de topo viram nós `method`, sem novo tipo de nó

Em linguagens com funções livres (TypeScript, e no futuro PHP), uma função de topo, ou uma `const` de topo inicializada com função, vira um nó `method` contido diretamente pelo nó do arquivo (aresta `contains`). Não cria um tipo de nó `function`. O contrato v1 só tem `file`, `class` e `method`, e um tipo novo obrigaria todo consumidor e todo filtro a aprendê-lo, além de quebrar a garantia de que o schema 1 é fechado em tipos de nó. Sem nó, um checkout de estilo funcional fica sem grafo de chamadas.

## Opções consideradas

- **Tipo de nó `function`:** semântica mais precisa, mas é uma mudança de contrato que pede o schema v2 ou uma expansão coordenada com os consumidores.
- **Ignorar funções:** mantém o contrato, mas deixa sem chamador e sem chamada boa parte do código TypeScript real (utilitários, handlers de rota, bootstrap).

## Consequências

- **`contains` ganha um segundo uso:** agora liga arquivo → classe e também arquivo → método de topo. Quem espera que `contains` termine sempre num `class` precisa considerar o caso novo.
- **Identificação de uma função de topo:** é um nó `method` sem aresta `method` de entrada vinda de uma classe.
- **O id não muda de formato** (`method:caminho#nome`). Uma função de topo e um método de classe homônimos no mesmo arquivo colapsam no mesmo id e caem na regra de colisão: nunca `EXTRACTED`.
