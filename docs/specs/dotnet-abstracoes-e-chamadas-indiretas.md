---
status: pendente
origem:
  - docs/backlog/dotnet-cobertura-abstracoes.md + docs/drafts/001.md (removidos; histórico no git)
  - docs/backlog/dotnet-chamadas-indiretas-e-metricas.md + docs/drafts/002.md (removidos; histórico no git)
adrs:
  - docs/ADRs/0001-extracao-sintatica-sem-roslyn.md
  - docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md
triage: ready-for-agent
board: "#14, iteração next"
revisado-em: 2026-12-22
---

# Especificação — abstrações, chamadas indiretas e indicadores de cobertura no extrator .NET

> **Status: pendente.** Esta spec junta as duas especificações do backlog derivadas das análises dos grafos reais do GrupoSonda.Cupom (draft 001) e do GrupoSonda.Worker.ConsumerLegado (draft 002). Os drafts foram removidos, e os números relevantes deles estão nesta spec. As decisões estruturais estão nos ADRs [0001](../ADRs/0001-extracao-sintatica-sem-roslyn.md) e [0002](../ADRs/0002-ligacoes-candidatas-entre-abstracoes.md). Ela substitui as duas, une o contrato num conjunto só de relações e num bloco só de qualidade, e resolve a dependência que havia entre elas. Ainda não foi publicada como issue. Ao publicar, use a label `ready-for-agent` e coloque a issue no board #14, iteração **next**.

## Problema

Quem consulta o grafo de um projeto .NET em camadas não consegue seguir o código até onde ele executa, nem saber quanto confiar no que o grafo mostra.

- **As abstrações cortam o caminho.**
  - O grafo não diz quem herda de uma classe base nem quem implementa uma interface.
  - Um caminho que chega a uma porta (interface de repositório) termina ali e não alcança o adaptador.
  - A entrada (controller HTTP ou background task) fica desligada do caso de uso, porque o request é entregue ao MediatR por um método herdado de uma base externa ou por um receptor sem tipo (`var mediator = ...GetRequiredService<IMediator>()`).
- **Chamadas escritas no código somem.** Não geram aresta:
  - a chamada sobre um objeto recém-criado (`new Mapper().Mapear(...)`);
  - a chamada dentro de uma string interpolada (`$"Bearer {await _auth.ObterTokenAsync(...)}"`);
  - o método passado como callback a uma API externa (`_consumer.ConsumeAsync(fila, ProcessarMensagemAsync, ...)`).
- **Há chamadores falsos.** Parte dos candidatos `AMBIGUOUS` é claramente incompatível (outra aridade, chamada genérica contra método não genérico) e polui a análise de impacto.
- **O status não mede nada.** Ele só traz contagens. "Sem chamadores" pode ser código morto ou lacuna do extrator, e o agente não consegue distinguir.

Números dos checkouts reais:

| Checkout | Sintoma |
| --- | --- |
| GrupoSonda.Cupom (1086 nós) | 0 arestas de herança ou implementação para 253 declarações com base; 0 chamadas saindo de controllers; 0 chegando a handlers; 155 `calls` `AMBIGUOUS`, com cerca de 120 delas em `QueryAsync`/`Add` incompatíveis |
| GrupoSonda.Worker.ConsumerLegado (117 nós) | `shortestPath` do `ExecuteAsync` da task até o repositório retorna `path_not_found`; 7 métodos sem chamada, dos quais só 1 é candidato real a código morto |

## Solução

O grafo passa a publicar a hierarquia de tipos e as ligações que atravessam abstrações e chamadas indiretas. Cada ligação nova mostra o quanto se sabe dela, e o status explica os buracos que restam:

- herança e implementação verificáveis no checkout viram relações próprias, confirmadas quando a referência é única;
- um método de interface ganha uma ligação candidata para cada implementação local, então o caminho porta → adaptador existe sem afirmar qual implementação o container de DI escolhe;
- a entrega de um request ao seu handler vira uma ligação candidata, reconhecida pelo tipo do request, qualquer que seja o receptor da entrega;
- `new T(...).M()` e as chamadas dentro de strings interpoladas viram chamadas comuns, com as mesmas regras de proveniência;
- um method group passado como argumento ou inscrito num evento vira uma ligação candidata do método que o passa para o método passado;
- os candidatos ambíguos incompatíveis com a chamada deixam de ser emitidos;
- o status ganha um bloco de qualidade: taxa de ambiguidade, bases e chamadas não resolvidas por motivo, portas sem implementação, ligações candidatas emitidas e métodos sem chamada classificados por motivo.

## Histórias de usuário

### Hierarquia de tipos

1. Como agente que consulta o grafo, quero listar as classes que herdam de uma classe base local, para medir o impacto de alterá-la.
2. Como agente, quero listar as classes que implementam uma interface local, para achar os adaptadores de uma porta.
3. Como agente, quero que a herança seja reconhecida mesmo quando a base é genérica, para cobrir handlers, mapeamentos e repositórios genéricos.
4. Como agente, quero que todas as bases e interfaces da declaração sejam reconhecidas, e não só a primeira, para que uma classe que herda e implementa ao mesmo tempo apareça nas duas relações.
5. Como agente, quero que classes genéricas e classes com construtor primário tenham a lista de bases lida, para não perder declarações modernas de C#.
6. Como agente, quero que records, structs e interfaces que estendem interfaces também tenham suas relações publicadas, para a hierarquia ficar completa.
7. Como agente, quero que uma base cujo nome não resolve de forma única no checkout não gere relação confirmada, para não atribuir herança ao tipo errado.
8. Como agente, quero que bases externas ao checkout não gerem relação para tipos locais homônimos, para evitar falsos herdeiros.
9. Como agente, quero que a resolução de `base.M(...)` continue igual, para não regredir o que já foi entregue.

### Interface → implementação

10. Como agente que segue um caminho de chamadas, quero ir de um método de interface até os métodos que o implementam, para chegar ao código que executa.
11. Como agente, quero que a ligação interface → implementação venha marcada como candidata (`INFERRED`), para não confundi-la com a escolha real do container de DI.
12. Como agente, quero que, havendo duas implementações locais, as duas apareçam como candidatas, para avaliar o impacto em ambas.
13. Como agente, quero que um método só seja ligado a um membro de interface quando a classe implementa essa interface e nome e aridade são compatíveis, para não ligar homônimos sem relação.
14. Como agente, quero que um método implementado por herança de uma classe base local conte como implementação, para cobrir repositórios que herdam a implementação.
15. Como agente, quero que a implementação explícita (`IFoo.M`) conte como implementação, para cobrir esse estilo de C#.

### Request → handler

16. Como agente que rastreia uma API, quero ir do método do controller até o handler do request que ele entrega, para ligar a entrada HTTP ao caso de uso.
17. Como agente que rastreia um worker, quero ir da task ao handler mesmo quando o receptor da entrega é um `var` vindo de um service locator, para não depender do tipo do mediador.
18. Como agente, quero que a ligação request → handler seja reconhecida pelo tipo do request passado na chamada, para não depender do nome do método de entrega (`Send`, `SendAsync` ou um wrapper da base).
19. Como agente, quero que o handler seja identificado pelo request que aparece como primeiro argumento genérico na sua lista de bases, para cobrir handlers que herdam de bases genéricas externas.
20. Como agente, quero que a ligação request → handler traga como evidência o arquivo e a linha da chamada, para conferir o ponto de entrega.
21. Como agente, quero que não haja ligação quando o tipo do request não resolve ou nenhum handler local o atende, para não inventar casos de uso.
22. Como agente, quero que dois handlers locais para o mesmo request gerem ligações `AMBIGUOUS`, para ver a incerteza.

### Chamada sobre objeto recém-criado

23. Como agente, quero que `new T(...).M()` gere a chamada para `T.M`, para não perder usos de classes instanciadas na hora.
24. Como agente, quero que essa resolução siga as mesmas regras de aplicabilidade e proveniência de uma variável `T x`, para que a confiança da aresta seja a mesma.
25. Como agente, quero que `new T { ... }.M()`, `(new T(...)).M()` e `new T<U>(...).M()` também resolvam, para cobrir inicializadores, parênteses e genéricos locais.
26. Como agente, quero que `new(...)` com tipo implícito não gere aresta confirmada, para não inventar o tipo do receptor.
27. Como agente, quero que `new Externo().M()` não gere aresta para um homônimo local, para evitar falsos chamadores.
28. Como mantenedor de testes, quero ver que um teste chama o método do serviço que ele instancia, para medir pelo grafo quais métodos têm cobertura de teste.

### Strings interpoladas

29. Como agente, quero que as chamadas dentro de `{...}` em strings interpoladas gerem arestas, para não perder chamadas montadas em mensagens, headers e logs.
30. Como agente, quero que a linha de evidência de uma chamada interpolada seja a linha real da chamada, também em strings de várias linhas.
31. Como agente, quero que strings interpoladas verbatim (`$@"..."`, `@$"..."`) e raw (`$"""..."""`, inclusive com mais de um `$`) também sejam lidas, para cobrir as formas modernas de C#.
32. Como agente, quero que chaves escapadas e o texto literal da string não gerem chamadas, para não criar arestas a partir de texto.
33. Como agente, quero que formato (`{x:N2}`), alinhamento (`{x,10}`) e strings aninhadas dentro do furo não atrapalhem a extração.
34. Como agente, quero que uma string comum (não interpolada) continue sem gerar chamadas, para não mudar o comportamento atual.

### Method group como callback

35. Como agente que segue o fluxo de um consumer, quero ir do método que registra um callback até o método passado como callback, para atravessar APIs externas de fila, tarefa e coleção.
36. Como agente, quero que essa ligação venha como `dispatches` e nunca `EXTRACTED`, para não confundi-la com uma chamada direta confirmada.
37. Como agente, quero que a evidência seja a linha onde o method group aparece, para conferir o registro.
38. Como agente, quero que method groups qualificados (`this.M`, `obj.M` com tipo resolvido, `Tipo.M` estático) e a inscrição em evento (`evento += Handler`) também gerem a ligação.
39. Como agente, quero que um identificador que é variável local, parâmetro, campo ou propriedade não seja tratado como method group, para não ligar a um método homônimo.
40. Como agente, quero que um method group com mais de um candidato local gere ligações `AMBIGUOUS`, e que um que não resolve não gere ligação.
41. Como agente, quero que lambdas continuem atribuindo as chamadas do seu corpo ao método que as contém, sem ligação extra, para não duplicar caminhos.

### Candidatos incompatíveis

42. Como agente que investiga uma chamada com receptor não resolvido, quero que candidatos com aridade incompatível não sejam emitidos, para reduzir os falsos chamadores.
43. Como agente, quero que uma chamada com argumentos genéricos explícitos não tenha como candidato um método não genérico, para descartar homônimos de bibliotecas externas.
44. Como agente, quero que parâmetros opcionais e `params` contem no cálculo de aridade, para não descartar candidatos válidos.

### Indicadores de qualidade no status

45. Como agente, antes de consultar, quero ver a proporção de chamadas `AMBIGUOUS`, para decidir se confio no grafo ou leio o código.
46. Como agente, quero ver quantas referências de base não resolveram, para saber quanto da hierarquia está fora do checkout.
47. Como agente, quero ver quantos métodos de interface não têm implementação local, para identificar portas cujo adaptador está fora do checkout.
48. Como agente, quero ver quantas chamadas ficaram sem resolver, separadas por motivo, para saber se o buraco é do checkout ou do extrator.
49. Como agente, quero ver quantas ligações candidatas (`dispatches`) foram emitidas, para saber o quanto do grafo depende delas.
50. Como agente, quero ver os métodos sem nenhuma chamada separados entre ponto de entrada, membro de interface sem chamador, implementação sem ligação de entrada e sem explicação, para distinguir código morto de lacuna do extrator.
51. Como agente, quero que `Main`, métodos de teste marcados por atributo e overrides de bases não resolvidas contem como ponto de entrada.
52. Como agente, quero alguns ids de exemplo para cada motivo, para conferir os casos sem varrer o grafo inteiro.

### Consulta, compatibilidade e operação

53. Como agente, quero filtrar vizinhos e consultas pelas novas relações, para pedir só herança, só implementação ou só dispatch.
54. Como agente, quero que `shortestPath` atravesse as ligações `dispatches`, para chegar da entrada ao repositório concreto.
55. Como consumidor que filtra só `EXTRACTED`, quero receber as novas `calls` confirmadas e as relações de hierarquia, mas nenhuma ligação candidata, para manter a garantia de estrutura confirmada.
56. Como operador do grafo, quero que artefatos gerados pela versão anterior do extrator apareçam desatualizados, para saber que preciso reconstruí-los.
57. Como operador, quero que os ids de nó existentes não mudem, para que referências já citadas em notas continuem válidas.
58. Como operador que commita o artefato no repositório analisado, quero uma orientação de `.gitattributes` para o arquivo do grafo, para evitar avisos de fim de linha e diffs espúrios.
59. Como mantenedor do pack, quero fixtures que cubram cada forma nova e os casos negativos, para detectar regressão.
60. Como mantenedor, quero validar em dois checkouts reais, um grande e um pequeno com caminho conhecido, para registrar ligações adicionadas, candidatos removidos e tempo de rebuild.

## Decisões de implementação

### Contrato (schema v1, mudança aditiva)

- **`EdgeKind` ganha três valores**, e só esses três:
  - `inherits`: classe → classe base, e interface → interface estendida;
  - `implements`: classe → interface;
  - `dispatches`: do ponto que entrega ao código executado. Cobre três casos: método de interface → implementação; método chamador → `Handle` do handler; método que registra → method group.
- **Direção:** herdeiro → base e implementação → interface. `dispatches` vai do ponto de entrega ao código executado, para que o BFS dirigido de `shortestPath` atravesse a abstração sem mudar o algoritmo.
- **Proveniência:**

  | Ligação | Resultado |
  | --- | --- |
  | `inherits` / `implements` | `EXTRACTED` quando a referência resolve para um único tipo local; nenhuma aresta se não resolve ou é externa |
  | `dispatches` interface → implementação | sempre `INFERRED` |
  | `dispatches` request → handler | `INFERRED`; `AMBIGUOUS` com mais de um handler local para o mesmo request |
  | `dispatches` method group | `INFERRED` com um único método local; `AMBIGUOUS` com mais de um (sobrecarga ou id colapsado); nunca `EXTRACTED` |
  | `calls` sobre `new T(...)` e interpoladas | mesmas regras das chamadas comuns |

- **Sem mudança estrutural:** o `schemaVersion` continua 1. Os tipos de nó (`file`, `class`, `method`) e o formato do id ficam iguais.
- **`stats` do documento** ganha campos opcionais, todos produzidos pelo extrator:
  - `unresolvedBases`;
  - `unresolvedCalls`, por motivo: `untypedReceiver`, `externalType`, `noLocalCandidate`, `discardedIncompatible`;
  - `dispatchLinks`;
  - `methodsWithoutCalls`, por motivo: `entrypoint`, `interfaceMemberWithoutCallers`, `implementationWithoutInbound`, `unexplained`. Cada motivo traz contagem e até 10 ids de exemplo.
- **Hipótese:** nenhum consumidor externo trata `EdgeKind` ou `stats` como conjunto fechado. O único validador conhecido é o `relationFilter` do host MCP, atualizado na mesma entrega. Se aparecer outro, a alternativa é o schema v2.

### Extrator .NET

- **Lista de bases completa:**
  - separar todas as referências da cláusula de bases, respeitando os colchetes angulares dos genéricos;
  - incluir declarações genéricas e com construtor primário, cujo cabeçalho não começa por `:`;
  - descartar a cláusula `where`;
  - guardar, para cada referência, o nome sem argumentos genéricos, a aridade e os argumentos já resolvidos quando possível.
- **Resolução:**
  - reaproveitar o índice e a busca por nome qualificado da hierarquia que já existem (namespace, usings, `global::`), acrescentando a aridade genérica;
  - herdar o comportamento conservador atual: aliases, mais de um namespace por arquivo e diretivas condicionais bloqueiam a resolução;
  - a regra atual de `base.M(...)` não muda: primeira base que é classe, interfaces fora da cadeia.
- **Classificação de cada base:** alvo `interface` gera `implements`, ou `inherits` quando a declaração também é uma interface. Alvo class ou record gera `inherits`. Referência não resolvida entra em `unresolvedBases`.
- **Interface → implementação:**
  - para cada método de interface local, procurar métodos com o mesmo nome e aridade compatível nas classes que implementam a interface, direta ou indiretamente (via `inherits` local ou interface que estende outra);
  - se a classe não declara o método, subir pela base local até achar;
  - implementação explícita conta;
  - emitir uma aresta por implementação encontrada.
- **Request → handler:**
  - um tipo local é handler de R quando algum item da sua lista de bases tem R como primeiro argumento genérico e ele declara `Handle`, qualquer que seja o nome da base;
  - numa chamada cujo argumento tem tipo estático R resolvido, emitir `dispatches` do chamador para o `Handle`. O tipo vale por `new R(...)`, parâmetro, campo ou variável tipada, usando a inferência de bindings que já existe;
  - a regra vale qualquer que seja o receptor da entrega: base externa, `var` sem tipo ou receptor tipado;
  - a chamada ao método de entrega continua seguindo as regras atuais.
- **Receptor por criação de objeto:**
  - uma expressão de criação com tipo explícito é receptor tipado, com ou sem argumentos, inicializador, parênteses externos ou argumentos genéricos;
  - o tipo resolve pela mesma busca da hierarquia, e daí em diante segue o caminho de um receptor com tipo declarado;
  - só o membro chamado diretamente sobre o objeto entra no escopo. `new T().P.M()` segue as regras atuais de cadeias;
  - `new(...)` sem tipo não é receptor tipado.
- **Strings interpoladas:**
  - hoje o preparo do texto neutraliza o literal inteiro, inclusive os furos (confirmado na leitura do extrator);
  - passar a preservar o código dos furos em todas as formas (regular, verbatim, raw com um ou mais `$`), neutralizando só o texto literal e as chaves escapadas;
  - separar formato e alinhamento do furo, respeitando parênteses, colchetes e strings aninhadas;
  - o texto preparado continua com as mesmas posições do original, para a linha de evidência ser a da chamada.
- **Method group:**
  - um identificador ou acesso a membro é method group quando aparece como argumento de uma chamada ou do lado direito de `+=`, sem lista de argumentos, sem binding local que o sombreie e sem campo ou propriedade homônimos na classe;
  - o alvo resolve com as regras de receptor que já existem: sem receptor ou `this` para a classe atual, receptor tipado para o tipo declarado, nome de tipo para estático;
  - a aresta vai do método que contém a expressão para o método referenciado, com evidência na linha da expressão. A chamada à API que recebe o callback segue as regras atuais.
- **Filtro de aplicabilidade nos candidatos `AMBIGUOUS`:**
  - aplicar aos receptores não resolvidos a classificação de aplicabilidade de `base.M(...)`, estendida para opcionais e `params`;
  - descartar candidatos não genéricos quando a chamada tem argumentos genéricos explícitos;
  - sem candidato restante, não emitir aresta e contar em `unresolvedCalls.discardedIncompatible`.
- **Métodos sem chamada:**
  - a classificação é feita no extrator, que é o único que sabe de atributos, overrides e bases não resolvidas;
  - ponto de entrada é:
    - método `Main`;
    - método com atributo de teste conhecido (`Fact`, `Theory`, `Test`, `TestCase`, `TestMethod`, `DataTestMethod`);
    - `override` cuja base não resolve no checkout.
  - "sem chamada" considera as arestas `calls` e `dispatches` de entrada.
- **Versão do extrator:**
  - a primeira fatia publicada passa `dotnet-ast` de 0.1.2 para 0.2.0;
  - cada fatia seguinte que muda o documento incrementa a versão de novo, para que o freshness marque os artefatos intermediários.

### CodeGraph e host MCP

- **`rebuild` preserva o `stats` do extrator.** Hoje ele o substitui só pelas contagens de nós e arestas, e assim todo indicador do extrator seria descartado. Passa a manter os campos recebidos e a recalcular só as contagens.
- **Bloco de qualidade em `status()`:**
  - opcional, calculado sobre o documento carregado;
  - deriva das arestas o percentual de `calls` `AMBIGUOUS` e o número de métodos de interface sem `dispatches` de saída;
  - repassa os campos de `stats` produzidos pelo extrator;
  - é aditivo: o envelope e os campos atuais não mudam. O host MCP o expõe em `cg_graph_status`.
- **`relationFilter`:** o host passa a aceitar `inherits`, `implements` e `dispatches`.
- **Sem algoritmo novo:** `getNeighbors`, `shortestPath` e `queryGraph` continuam iguais.

### Documentação

- **Garantias do grafo** (seção de proveniência das referências de contrato do pack): registrar
  - as relações novas e a proveniência de cada uma;
  - as formas indiretas cobertas e os casos que continuam sem aresta;
  - o significado de cada indicador;
  - o efeito para quem filtra `EXTRACTED`: recebe `inherits`, `implements` e as novas `calls`, e não recebe `dispatches`;
  - que quem não filtra por tipo passa a ver `dispatches` nos caminhos.
- **README:** sugerir, para quem commita o artefato `project_artifact`, uma regra de `.gitattributes` com fim de linha fixo para o arquivo do grafo.

## Decisões de teste

- **Seam principal:** o CodeGraph público, com o extrator real e fontes pequenas gravadas num diretório temporário. É o padrão dos testes de resolução C# que já existem em `tests/codegraph` e que foram usados para `base.M(...)`.
  - Os testes verificam só comportamento externo: destino, tipo, proveniência e linha de evidência das arestas devolvidas por `getNeighbors` e `shortestPath`, e os indicadores de `status()`.
  - Funções internas do extrator (lista de bases, preparo do texto, parser de furos) não são testadas diretamente.
- **Seam secundário, que já existe:** os testes do host MCP, apenas para confirmar que o schema do `relationFilter` aceita as novas relações e que `cg_graph_status` expõe o bloco de qualidade.
- **Fixture de abstrações**, montada no próprio teste:
  - classe base local e herdeira; base genérica local e externa;
  - classe que herda e implementa duas interfaces; interface que estende outra;
  - duas implementações da mesma interface; implementação herdada da base; implementação explícita;
  - record e construtor primário;
  - controller que entrega um request a um handler local; task que entrega por `var` vindo de service locator;
  - request sem handler; dois handlers para o mesmo request;
  - homônimos com aridade incompatível; chamada genérica externa.
- **Fixture de chamadas indiretas**, montada no próprio teste:
  - `new T().M()`, `new T { }.M()`, `(new T()).M()`, `new T<U>().M()`, `new()` target-typed e `new Externo().M()` com homônimo local;
  - interpolada regular, verbatim, raw com `$$`, multilinha, com formato, com alinhamento, com string aninhada e com `{{`; string comum;
  - method group como argumento de API externa, `this.M`, `obj.M` tipado, `Tipo.M` estático e `evento += Handler`;
  - homônimo de variável local, campo e propriedade; method group com sobrecarga; lambda chamando um método;
  - `Main`, um `[Fact]`, um override de base externa, um membro de interface sem chamador e um método realmente sem uso.
- **Cenários com resultado conhecido:**
  - `shortestPath` do handler ao método do repositório concreto passa por `dispatches` `INFERRED`;
  - `shortestPath` do controller e da task até o `Handle` existe;
  - `shortestPath` do método que registra o callback até o callback passa por `dispatches` `INFERRED`;
  - o método de teste chega ao serviço instanciado por `calls` `EXTRACTED`;
  - a linha de evidência da interpolada multilinha é a linha da chamada;
  - nenhum caso negativo gera aresta, e os candidatos incompatíveis não aparecem;
  - os indicadores classificam cada método da fixture no motivo esperado; `unexplained` contém só o método realmente sem uso; a base não resolvida aparece em `unresolvedBases`;
  - o `stats` do extrator sobrevive ao `rebuild` e aparece no `status()`.
- **Freshness:** um documento da versão 0.1.2 aparece desatualizado até o rebuild, seguindo os testes de freshness que já existem.
- **Contrato:** o golden do documento mínimo continua válido, o que prova que a mudança é aditiva.
- **Regressão:** a suíte atual de resolução C# passa sem mudar expectativas. A exceção são as que cobrem diretamente a lista de bases, ajustadas com justificativa no PR.
- **Validação manual:**
  - rodar `npm test`, typecheck e build;
  - fazer o rebuild nos dois checkouts abaixo e comparar, antes e depois, as contagens por tipo e proveniência, os indicadores e o tempo de rebuild.

  | Checkout | Commit | O que conferir |
  | --- | --- | --- |
  | GrupoSonda.Cupom | `11e521b` | Handler chega ao repositório concreto; o par `Add` / `QueryAsync` some dos `AMBIGUOUS`; controllers chegam a handlers |
  | GrupoSonda.Worker.ConsumerLegado | `248a965` | `shortestPath` de `ConsumerLegadoServiceBackgroundTask.ExecuteAsync` até `ZposIntegracaoRepository.SalvarAsync` existe; `IConsumerLegadoApiAuthProvider.ObterTokenAsync` tem chamador em `ConsumerLegadoApiClient.cs:85`; `CasadinhaBinZposTests.Mapear` chega a `ZposIntegracaoMapper.Mapear`; `ConsumirAsync` chega a `ProcessarMensagemAsync`; `unexplained` = 0, e `IConsumerLegadoApiClient.GetCupomAsync` aparece como membro de interface sem chamador |

## Fora do escopo

- Nós para tipos externos ao checkout (classes base de pacotes NuGet) e qualquer mudança no formato do id.
- Ids com assinatura para distinguir sobrecargas (limite já documentado) e novos tipos de nó (`interface`, `enum`, `record`, construtor, propriedade).
- Ler o registro de DI do container para escolher a implementação.
- Resolver a chamada real feita dentro da API externa que recebe o callback.
- Delegates guardados em variável e chamados depois (`Func<...> f = M; f()`), expression trees e reflexão.
- Tipo de retorno de métodos externos (por exemplo, `GetRequiredService<T>()` como `T`).
- Despacho virtual em tempo de execução, extension methods e `base(...)` de construtor.
- Renomear o `EdgeKind` `method` e reduzir ou substituir as arestas `imports` por namespace.
- Tornar a ordem do artefato determinística ou evitar regravá-lo quando nada mudou. Só entra se for medido que dois rebuilds do mesmo commit geram diff.
- Resolução semântica com Roslyn ou outro compilador. Reavaliar só se o volume de `AMBIGUOUS` continuar alto depois desta entrega.
- Mudanças equivalentes no extrator TypeScript, que estão na spec [typescript-paridade-dotnet](typescript-paridade-dotnet.md); o contrato compartilhado é o desta spec. PHP fica para uma spec própria.

## Notas

- **Ordem sugerida das fatias.** Cada fatia é independente e reversível: reverter exige só regenerar o artefato com a versão anterior.
  1. `rebuild` preserva o `stats` + bloco de qualidade com a taxa de `AMBIGUOUS`. É a base para medir as fatias seguintes.
  2. Lista de bases completa + `inherits`/`implements` + `unresolvedBases` + `relationFilter`.
  3. Receptor `new T(...)`.
  4. Strings interpoladas.
  5. Filtro de aplicabilidade + `unresolvedCalls`.
  6. Interface → implementação.
  7. Request → handler. Depende de 2 e aproveita 3 para `new R(...)`.
  8. Method group + `dispatchLinks`.
  9. Métodos sem chamada por motivo. Depende de 6, 7 e 8 para não contar como "sem chamada" o que já tem `dispatches`.
  10. Documentação.

  As fatias 3, 4 e 5 não dependem das relações novas.
- **Impacto esperado no ConsumerLegado:** as fatias 6 e 7 resolvem 4 dos 7 métodos sem chamada. As fatias 3, 4 e 8 resolvem as 3 chamadas perdidas.
- **Hipótese de custo:** as novas passagens reaproveitam o índice da hierarquia e a resolução de receptores que já existem. O custo extra de rebuild só será medido na validação manual.
- **Decisões tomadas na consolidação:**
  - um único conjunto de relações novas e um único bloco de qualidade, em vez de duas especificações dependentes;
  - versão 0.2.0 na primeira fatia publicada;
  - receptor `var` de service locator incluído no request → handler, como pedia o draft 002;
  - correção do `rebuild`, que descartava o `stats` do extrator. Nenhuma das duas specs anteriores previa essa correção, e sem ela nenhum indicador chegaria ao status.
