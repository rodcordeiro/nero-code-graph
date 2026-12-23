---
status: accepted
data: 2026-12-22
---

# `dispatches` interface → implementação: uma aresta por par, com evidência no implementador

A ligação `dispatches` de um método de interface para a sua implementação ([ADR-0002](0002-ligacoes-candidatas-entre-abstracoes.md)) é publicada **uma vez por par** (método de interface, método implementador). A evidência é o arquivo e a linha da **declaração da classe implementadora**, onde a lista de bases cita a interface, direta ou indiretamente. Não é a linha do método implementador. Assim a evidência mostra o que torna a ligação plausível (a classe declara que implementa a porta), e não só que existe um método de mesmo nome.

## Opções consideradas

- **Evidência na declaração do método implementador.** Fica errada quando a implementação é herdada: em `SqlRepository : RepositoryBase, IRepository`, o método `RepositoryBase.Remover` não cita `IRepository`, e quem o liga à porta é a lista de bases de `SqlRepository`.
- **Uma aresta por classe implementadora.** Quando várias classes herdam a mesma implementação da base, isso repetiria `from`/`to` com evidências diferentes. Para um agente, cada repetição parece uma aresta duplicada, o mesmo sintoma investigado no GrupoSonda.Legado ([backlog 03](../backlog/03-legado-arestas-repetidas.md)). Quem precisa saber quais classes compartilham a implementação já tem `inherits`/`implements`.

## Consequências

- **`dispatches` difere de `calls`:** `calls` tem uma aresta por ponto de chamada (mesmo `from`/`to`, linhas diferentes), e `dispatches` tem uma por par. A exceção é o method group, que tem uma aresta por ponto de referência, não por par. A regra está nas garantias de proveniência (`.agents/references/contracts.md`).
- **Com implementação herdada por várias classes, a evidência é a do primeiro implementador** na ordem de varredura (arquivos ordenados por caminho). Para listar os outros, siga `inherits` a partir da base.
- **Reversível:** trocar a regra exige só subir a versão do extrator e regenerar os artefatos.
