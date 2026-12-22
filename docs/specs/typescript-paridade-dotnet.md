---
status: pendente
triage: ready-for-agent
board: "#14, iteração next"
revisado-em: 2026-12-22
relacionadas:
  - docs/specs/dotnet-chamadas-herdadas.md (implementado)
  - docs/specs/dotnet-abstracoes-e-chamadas-indiretas.md (pendente)
adrs:
  - docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md
  - docs/ADRs/0003-funcoes-de-topo-como-metodos.md
---

# Especificação — paridade de qualidade do grafo TypeScript com o .NET

> **Status: pendente.** Ainda não foi publicada como issue. Ao publicar, use a label `ready-for-agent` e coloque a issue no board #14, iteração **next**.
>
> **Objetivo:** um grafo `typescript-ast` deve dar ao agente as mesmas garantias de um grafo `dotnet-ast`. Isso vale para o que já está entregue (resolução de receptor, chamadas locais, `base`/`super`, colisões, proveniência) e para o que a spec .NET pendente acrescenta (hierarquia, `dispatches`, chamadas indiretas, bloco de qualidade). O contrato compartilhado (relações novas, bloco de qualidade, preservação do `stats`) é um só: quem entregar primeiro adiciona, nos termos da spec .NET.

## Problema

Quem consulta o grafo de um checkout TypeScript recebe um grafo muito mais pobre e menos confiável que o de um checkout C# equivalente, e nada no status avisa disso.

Uma sonda feita em 2026-12-22 contra o extrator real (`typescript-ast` 0.1.1) usou um método com nove chamadas de formas comuns. O resultado foi **zero** arestas `calls`:

| Forma no código | .NET hoje | TypeScript hoje |
| --- | --- | --- |
| `this.m()` / chamada a método da própria classe | `EXTRACTED` | **sem aresta**: só alvos em outros arquivos importados são candidatos |
| Receptor injetado tipado por interface | `EXTRACTED` para o membro da interface | **sem aresta**: interfaces não viram nós |
| Import por barrel (`export * from`) | n/a (namespace) | **sem aresta**: o candidato é o arquivo do barrel, que não declara o método |
| Import por alias do tsconfig (`@lib/*`) | n/a | **sem aresta nem import**: o tsconfig não é lido e specifiers não relativos são ignorados |
| `super.m()` | `EXTRACTED` na hierarquia local (`base.M`) | **sem aresta** |
| Função de topo e `const f = () => {}` | n/a | **não viram nós** |
| Chamada em template literal | sem aresta (spec pendente) | **sem aresta**, por causa da regra de candidatos, não do parser |
| Method group como callback | sem aresta (spec pendente) | **sem aresta** |
| `new T().m()` | sem aresta (spec pendente) | **sem aresta** |

Também apareceram defeitos de estrutura:

- um método sobrecarregado (assinaturas + implementação) vira **vários nós com o mesmo id**. O .NET elimina duplicatas idênticas antes de publicar;
- métodos `#privados`, getters/setters e propriedades inicializadas com arrow function não viram nós;
- um `export ... from` não gera aresta `imports`;
- uma classe declarada dentro de um método zera o método corrente, e as chamadas seguintes do método externo se perdem.

Na prática, num projeto NestJS ou num backend em camadas, o caminho controller → serviço → porta → repositório não existe no grafo. O agente conclui, errado, que os métodos não têm chamadores.

## Solução

O extrator TypeScript passa a entregar a mesma cobertura e a mesma política de proveniência do .NET, usando o type checker do TypeScript, que já está no extrator, como fonte de verdade da resolução:

- toda unidade chamável de primeiro nível vira nó: métodos (inclusive `#privados`, acessores e propriedades arrow), membros de interface e funções de topo;
- uma chamada é `EXTRACTED` quando o checker resolve para uma única declaração local com id único, qualquer que seja a forma do import (relativo, barrel, alias do tsconfig) ou a posição da chamada (mesma classe, template literal, `new T().m()`);
- sem resolução, os candidatos continuam limitados ao que é alcançável por import e passam pelo filtro de aplicabilidade. O resultado é `AMBIGUOUS` ou nenhuma aresta;
- a hierarquia (`extends`/`implements`), o `super.m()` e as ligações `dispatches` (interface → implementação, comando → handler, callback) seguem as mesmas regras do .NET;
- o status traz o mesmo bloco de qualidade, com pontos de entrada próprios do ecossistema TypeScript;
- uma suíte de paridade compara fixtures equivalentes nas duas linguagens e prova que as garantias são as mesmas.

## Histórias de usuário

### Nós completos e ids íntegros

1. Como agente, quero que cada método de classe vire um nó, inclusive `#privados`, `static`, `async`, getters e setters, para não perder código chamável.
2. Como agente, quero que uma propriedade de classe inicializada com arrow function ou function expression vire um nó de método, para cobrir handlers e callbacks declarados assim.
3. Como agente, quero que membros de interface (métodos e propriedades de tipo função) virem nós de método sob a interface, para que uma chamada por porta tenha um alvo.
4. Como agente, quero que funções de topo e `const` inicializadas com função virem nós de método, para enxergar código funcional, utilitários e handlers de rota.
5. Como agente, quero que um método sobrecarregado vire um único nó, ancorado na implementação, para o artefato nunca ter ids duplicados.
6. Como agente, quero que classes abstratas e classes exportadas por default (com nome) virem nós, para a hierarquia ficar completa.
7. Como agente, quero que funções aninhadas, lambdas e callbacks dentro de um método não virem nós, e que as chamadas deles sejam atribuídas ao método que os contém, como no .NET.
8. Como agente, quero que uma classe declarada dentro de um método não corte a atribuição das chamadas do método externo, para não perder arestas.
9. Como operador, quero que os ids de nós existentes não mudem, para que referências já citadas continuem válidas.

### Imports

10. Como agente, quero que imports por alias do tsconfig (`paths`/`baseUrl`) gerem arestas `imports`, para cobrir monorepos e apps com aliases.
11. Como agente, quero que `export ... from` e `export * from` gerem `imports` do barrel para o módulo reexportado, para seguir a cadeia de reexportação.
12. Como agente, quero que `import type` continue gerando `imports`, para medir o acoplamento de tipos.
13. Como agente, quero que imports de pacotes externos continuem sem aresta, para o grafo não sair do checkout.
14. Como operador, quero que só o tsconfig dentro do bound root seja lido e que um `extends` para fora dele seja ignorado, para manter a allowlist.

### Resolução de chamadas

15. Como agente, quero que `this.m()` e `m()` de função local gerem `EXTRACTED` para o alvo resolvido, como `M()`/`this.M()` no .NET.
16. Como agente, quero que uma chamada resolvida pelo checker vire `EXTRACTED` mesmo quando o alvo chega por barrel ou alias, para que a forma do import não derrube a confiança.
17. Como agente, quero que uma chamada sobre receptor tipado por interface aponte para o membro da interface, e nunca para uma implementação escolhida, como no .NET.
18. Como agente, quero que chamadas sobre o retorno tipado de outra chamada (`this.repo.find().save()`, `await svc.get()`) resolvam pelo tipo de retorno, para cobrir cadeias e `await`.
19. Como agente, quero que `new T().m()` resolva para `T.m` local.
20. Como agente, quero que chamadas dentro de template literals, argumentos, condições e callbacks gerem arestas como qualquer outra.
21. Como agente, quero que uma chamada sobre `any`, `unknown` ou tipo externo gere só candidatos `AMBIGUOUS` alcançáveis por import, nunca `EXTRACTED`.
22. Como agente, quero que um único homônimo alcançável não baste para confirmar uma chamada, como no .NET.
23. Como agente, quero que um chamador ou um alvo com id colapsado (duas classes do mesmo arquivo com o mesmo método) nunca gere `EXTRACTED`.
24. Como agente, quero que uma chamada a método de tipo externo (biblioteca) não gere aresta para homônimo local.
25. Como agente, quero que uma chamada resolvida pelo checker para declaração fora do checkout (`.d.ts` de pacote) não gere aresta, para o grafo não inventar alvos locais.

### Hierarquia e `super`

26. Como agente, quero que `extends` gere `inherits` e `implements` gere `implements` quando o alvo é um tipo local, como no .NET.
27. Como agente, quero que uma interface que estende outra gere `inherits`.
28. Como agente, quero que `super.m()` aponte para o membro da hierarquia local que o checker resolve, e que fique sem aresta quando a base é externa.
29. Como agente, quero que mixins e expressões dinâmicas em `extends` não gerem relação confirmada.

### Ligações candidatas (`dispatches`)

30. Como agente, quero ir do membro de interface até cada implementação local por `dispatches` `INFERRED`, como no .NET.
31. Como agente, quero que uma implementação estrutural sem `implements` explícito não seja ligada, para não inventar implementações por coincidência de forma.
32. Como agente que rastreia um app NestJS, quero ir do método que envia um comando ou consulta (`commandBus.execute(new Cmd())`) até o `execute` do handler local, como request → handler no .NET.
33. Como agente, quero que o handler seja reconhecido pelo comando no primeiro argumento genérico da lista de bases (`ICommandHandler<Cmd>`) ou no decorator de registro (`@CommandHandler(Cmd)`), para cobrir os dois estilos.
34. Como agente, quero que um method group passado como callback (`arr.map(this.m)`, `emitter.on('x', this.h)`, `this.m.bind(this)`) gere `dispatches` `INFERRED` do método que registra para o método passado.
35. Como agente, quero que uma referência a função de topo passada como callback gere a mesma ligação.
36. Como agente, quero que uma arrow function inline passada como callback não gere ligação extra, porque as chamadas dela já pertencem ao método que a contém.

### Candidatos incompatíveis

37. Como agente, quero que candidatos `AMBIGUOUS` com aridade incompatível não sejam emitidos, considerando parâmetros opcionais, com valor padrão e rest.
38. Como agente, quero que uma chamada com argumentos de tipo explícitos não tenha como candidato um método não genérico.

### Qualidade no status

39. Como agente, quero no grafo TypeScript o mesmo bloco de qualidade do .NET (taxa de `AMBIGUOUS`, bases não resolvidas, chamadas não resolvidas por motivo, portas sem implementação, ligações candidatas emitidas, métodos sem chamada por motivo).
40. Como agente, quero que métodos com decorator de framework (rotas, handlers de mensagem, cron, eventos), funções `main`/`bootstrap` e overrides de base externa contem como ponto de entrada.
41. Como agente, quero que callbacks de teste (`it`, `test`, `describe`) não sejam confundidos com métodos sem chamada, para o indicador de código morto não poluir.

### Paridade e operação

42. Como mantenedor, quero uma suíte que rode a mesma bateria de cenários em C# e em TypeScript e verifique o mesmo formato de resposta (destinos, tipos e proveniência), para a paridade ser verificável e não declarativa.
43. Como consumidor que filtra só `EXTRACTED`, quero receber a mesma classe de garantia nas duas linguagens.
44. Como operador, quero que artefatos `typescript-ast` antigos apareçam desatualizados depois da mudança.
45. Como operador, quero que o tempo de rebuild de um checkout TypeScript real seja medido antes e depois, porque o checker já é a parte cara.
46. Como mantenedor, quero validar num checkout TypeScript real com caminho conhecido, para conferir o resultado à mão.

## Decisões de implementação

### Contrato

- **Sem contrato próprio.** O TypeScript adota as decisões da spec .NET pendente: `inherits`, `implements` e `dispatches`; os campos opcionais de `stats`; o bloco de qualidade de `status()`; e a preservação do `stats` do extrator no `rebuild`. A primeira das duas specs a entrar adiciona esses itens, nos termos da spec .NET. O `schemaVersion` continua 1.
- **Funções de topo viram nós `method`** contidos pelo nó do arquivo por `contains` ([ADR-0003](../ADRs/0003-funcoes-de-topo-como-metodos.md)). O formato do id não muda: `method:caminho#nome`.
- **Proveniência:** a mesma tabela da spec .NET e das garantias de proveniência do pack. `EXTRACTED` exige alvo resolvido estaticamente, local e com ids únicos no chamador e no alvo.

### Extrator TypeScript

- **Resolução pelo checker primeiro:**
  - se o checker resolve o símbolo chamado, seguindo aliases de import e reexportação, para uma declaração local que é nó, a aresta vai para essa declaração;
  - a alcançabilidade por import vale só para montar candidatos quando o checker não resolve. Hoje ela é aplicada também às chamadas resolvidas, e isso descarta chamadas na mesma classe, por barrel e por alias;
  - uma declaração resolvida fora do checkout (lib ou pacote) não gera aresta e conta como `externalType` nos indicadores.
- **Nós:**
  - métodos de classe com nome identificador ou `#privado`, acessores `get`/`set` e propriedades inicializadas com arrow function ou function expression;
  - membros de interface que são métodos ou propriedades de tipo função, como nós `method` sob o nó `class` da interface (mesmo tratamento do .NET);
  - funções de topo e `const`/`let` de topo inicializadas com função.
  - o símbolo de `#privado` entra no id **sem o `#`**. O parse do id separa caminho e símbolo pelo último `#`, e `#secret` quebraria a leitura (confirmado no formatador de id). Um homônimo público no mesmo arquivo cai na regra de id colapsado.
- **Sobrecargas:** as assinaturas e a implementação geram um único nó, ancorado na implementação (ou na primeira assinatura, quando é ambiente). Isso corrige os ids duplicados. Para a regra de colisão, conta uma declaração por nó, e não uma por assinatura.
- **Atribuição de chamadas:**
  - o método corrente é uma pilha: uma classe ou função aninhada não apaga o contexto do método externo;
  - chamadas em funções aninhadas e lambdas pertencem ao método ou à função de topo que as contém;
  - chamadas em construtores, inicializadores de campo que não são função e blocos `static` ficam sem chamador, como no .NET.
- **Imports:**
  - ler o tsconfig do bound root (`paths`, `baseUrl`, `module`/`moduleResolution`) e montar o programa com ele, mantendo a restrição de leitura ao bound root e à lib padrão. Um `extends` para fora do root é ignorado;
  - specifiers não relativos são resolvidos pelo checker. Só um alvo dentro do root gera `imports` `EXTRACTED`;
  - `export ... from` e `export * from` geram `imports` do barrel para o módulo;
  - **Hipótese:** carregar o tsconfig real muda o resultado do checker (`strict`, `paths`) e o custo do rebuild. Meça na validação manual.
- **Hierarquia e `super`:**
  - `extends` e `implements` resolvidos pelo checker para tipos locais geram `inherits`/`implements` `EXTRACTED`;
  - expressões dinâmicas e mixins em `extends` não geram aresta e contam em `unresolvedBases`;
  - `super.m()` usa a resolução do checker e só aceita alvo local; base externa não gera aresta.
- **`dispatches`** (regras do [ADR-0002](../ADRs/0002-ligacoes-candidatas-entre-abstracoes.md)):
  - **interface → implementação:** para cada membro de interface local, uma aresta `INFERRED` para o membro compatível de cada classe que a implementa explicitamente, direta ou indiretamente, ou que a herda de uma base local. Tipagem estrutural sem `implements` não conta;
  - **comando → handler:**
    - um tipo local é handler do comando C quando algum item da sua lista de bases tem C como primeiro argumento genérico, ou quando um decorator de registro recebe C, e ele declara `execute` ou `handle`;
    - numa chamada cujo argumento tem tipo estático C resolvido, a aresta sai `INFERRED` (`AMBIGUOUS` com mais de um handler);
    - **Hipótese:** os checkouts-alvo usam o padrão de CQRS do NestJS. Confirme no checkout de validação antes da fatia;
  - **method group:** uma referência a método ou função local usada como valor (argumento, `+=` não se aplica, `.bind(...)`, atribuição a propriedade de callback) gera `INFERRED`, ou `AMBIGUOUS` se o checker não resolve de forma única. Arrow inline não gera ligação.
- **Filtro de aplicabilidade** para candidatos não resolvidos: aridade contra parâmetros obrigatórios, opcionais, com valor padrão e rest. Argumentos de tipo explícitos descartam candidatos não genéricos. Sem candidato restante, não há aresta, e a chamada conta em `discardedIncompatible`.
- **Pontos de entrada:**
  - métodos com decorator de framework: qualquer decorator cujo nome é de rota (`Get`, `Post`, `Put`, `Patch`, `Delete`, `All`), de mensageria (`MessagePattern`, `EventPattern`), de agendamento (`Cron`, `Interval`, `Timeout`) ou de eventos (`OnEvent`);
  - funções de topo `main` e `bootstrap`;
  - `override` de base não resolvida.
  - Callbacks de teste não viram nós, porque são lambdas, e por isso não entram no indicador.
- **Versão do extrator:** a primeira fatia publicada passa `typescript-ast` de 0.1.1 para 0.2.0. Cada fatia seguinte que muda o documento incrementa a versão de novo.

### CodeGraph e host MCP

- Nenhuma mudança além das da spec .NET: `relationFilter` com as novas relações, bloco de qualidade e preservação do `stats`. Algoritmos de consulta inalterados.

### Documentação

- Na seção de garantias de proveniência das referências de contrato do pack, a política deixa de ser descrita por linguagem e passa a ser descrita uma vez, com as exceções de cada linguagem.
- Registrar os limites do TypeScript que restam (ver "Fora do escopo") e o efeito do tsconfig real no resultado.

## Decisões de teste

- **Seam único:** o CodeGraph público, com o extrator real e fontes pequenas gravadas num diretório temporário, como nos testes de resolução que já existem. Os testes verificam só comportamento externo: destino, tipo, proveniência e linha de evidência das arestas devolvidas por `getNeighbors` e `shortestPath`, e os indicadores do status. O checker e a montagem do programa não são testados diretamente.
- **Suíte de paridade (nova, no mesmo seam):**
  - uma bateria de cenários parametrizada por linguagem, com um par de fixtures equivalentes (C# e TypeScript) por cenário, que verifica o mesmo formato de resposta;
  - é a extensão natural do teste parametrizado entre linguagens que já existe;
  - cenários: receptor injetado tipado com homônimo em outra classe; receptor sem tipo com dois candidatos; homônimo único sem tipo; id colapsado no chamador; chamada à própria classe; função aninhada atribuída ao container; retorno tipado alimentando outra chamada; retorno ambíguo que não confirma o receptor seguinte; chamada à base pela hierarquia local; base externa; interface → implementação; comando → handler; method group; chamada em string interpolada ou template literal; `new T().m()`; aridade incompatível;
  - um cenário só entra na suíte quando as duas linguagens o suportam. Até lá, ele fica marcado como pendente na própria suíte, o que mantém visível a lacuna de paridade.
- **Fixtures específicas de TypeScript:** barrel com `export *`; alias do tsconfig; `import type`; sobrecarga com várias assinaturas; `#privado`; getter/setter; propriedade arrow; função de topo e `const` arrow; classe dentro de método; `super.m()` com base local e externa; mixin; implementação estrutural sem `implements`; handler por decorator e por genérico; decorator de rota e `bootstrap` como ponto de entrada; chamada sobre `any`; chamada resolvida para `.d.ts` de pacote.
- **Cenários com resultado conhecido:**
  - o método da sonda de 2026-12-22 gera as nove chamadas com a proveniência esperada;
  - nenhum id de nó aparece duas vezes no documento;
  - `shortestPath` do controller ao repositório concreto passa pelo serviço, pela porta e por `dispatches`.
- **Regressão:** os testes TypeScript que já existem (incluindo o de freshness V5 e o pilot `ts-pilot`) passam sem mudar expectativas. A exceção são expectativas de ausência que esta spec torna presença, ajustadas com justificativa no PR.
- **Contrato e freshness:** o golden mínimo continua válido, e um documento `typescript-ast` 0.1.1 aparece desatualizado até o rebuild.
- **Validação manual:**
  - rodar `npm test`, typecheck e build;
  - num checkout TypeScript real com caminho conhecido (a Banky API, piloto Q4), comparar, antes e depois, as contagens por tipo e proveniência, os indicadores e o tempo de rebuild;
  - conferir à mão um caminho controller → repositório;
  - **Hipótese:** a Banky API ainda é representativa (NestJS). Se não for, escolha outro checkout com o mesmo padrão e registre o motivo.

## Fora do escopo

- Arquivos JavaScript (`.js`/`.jsx`, `allowJs`) e JSX/TSX como componentes (nós de componente React).
- Nós para tipos externos, novos tipos de nó (namespace, enum, type alias, objeto literal) e ids com assinatura.
- Ler o container de DI do framework (módulos NestJS, providers) para escolher a implementação.
- `import()` dinâmico, `require` e caminhos montados em runtime.
- Métodos de objetos literais e protótipos (`X.prototype.m = ...`).
- Resolver a chamada real dentro da API externa que recebe o callback.
- Composição multilinguagem num mesmo GraphDocument.
- Mudanças no extrator PHP (avaliar em spec própria, com a mesma suíte de paridade).

## Notas

- **Ordem sugerida das fatias.** Cada fatia é reversível: reverter exige só regenerar o artefato com a versão anterior.
  1. Resolução pelo checker primeiro + pilha de método corrente + sobrecarga como nó único. Sozinha, destrava chamadas na própria classe, por barrel, em template literal e `new T().m()`, e elimina os ids duplicados.
  2. Nós completos: `#privados`, acessores, propriedades arrow, membros de interface.
  3. Funções de topo como nós (ADR-0003).
  4. Imports: tsconfig real, alias, reexportação.
  5. Hierarquia + `super.m()`. Depende do contrato compartilhado (`inherits`/`implements`).
  6. Filtro de aplicabilidade + indicadores de chamadas não resolvidas.
  7. Interface → implementação. Depende de 2 e 5.
  8. Comando → handler. Depende de 5.
  9. Method group. Depende de 3.
  10. Pontos de entrada e métodos sem chamada por motivo. Depende de 7, 8 e 9.
  11. Suíte de paridade completa e documentação. A suíte começa na fatia 1, com os cenários que as duas linguagens já suportam, e cresce a cada fatia.

  As fatias 1 a 4 não dependem da spec .NET pendente.
- **Hipótese de custo:** o checker já é a parte cara do extrator. Ler o tsconfig real pode aumentar o programa (mais arquivos e libs). A medição é obrigatória na validação manual.
- **Assimetria aceita:** o TypeScript usa resolução semântica (checker) e o .NET usa regras sintáticas ([ADR-0001](../ADRs/0001-extracao-sintatica-sem-roslyn.md)). A paridade é de garantia (o que `EXTRACTED`, `INFERRED` e `AMBIGUOUS` significam e que formas cobrem), não de técnica. Onde o checker prova mais do que o scan .NET, o TypeScript pode confirmar mais; nunca menos do que a tabela de paridade exige.
