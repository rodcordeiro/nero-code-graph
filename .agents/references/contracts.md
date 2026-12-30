# Contracts

Tipos canônicos: `src/contracts/`. Golden: `fixtures/minimal/graph.golden.json` (v1) e `fixtures/minimal/graph.golden.v2.json` (v2, nós de dados). Esta página guarda só as regras que os tipos não contam.

## GraphDocument (schemaVersion 2)

- **v2** ([ADR-0006](../../docs/ADRs/0006-schema-v2-nos-de-dados.md)): tipos de nó `property`, `table`, `column`; relações `reads`, `writes`, `maps_to`; `contains` também liga classe → propriedade e tabela → coluna. Os três extratores emitem v2 (só o `dotnet-ast` ≥ 0.5.0 produz nós de dados); o `CodeGraph` lê v1 e v2. Garantias das relações novas em [Dados](#dados-propriedades-tabelas-e-colunas-net-dotnet-ast--050).
- **v2 aditivo** ([ADR-0007](../../docs/ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md)): tipo de nó `channel` (fila/tópico) e relações `publishes`/`consumes` (método → `channel`, sempre `INFERRED`); `boundaryName` em `channel` e `table` = id sem o prefixo `kind:`. Só o `dotnet-ast` ≥ 0.6.0 os produz; garantias em [Mensageria e fronteira](#mensageria-e-fronteira-net-dotnet-ast--060). O hop `crosses_boundary` (`HopKind`) existe só em `QueryHop`, nunca em `GraphEdge` nem em `relationFilter`. Exceção explícita à regra de conjunto fechado do ADR-0006.
- **Consumidor v1** (_hipótese_ a confirmar no nero-core): ignorar tipos de nó e relações desconhecidos ou reconstruir; nenhum consumidor deve falhar por um tipo desconhecido.

- **Identidade:** `target.repoKey` / `rootLabel`; nunca caminho absoluto da máquina. `location.file` é relativo ao bound root, com `/`.
- **`Node.id`** = `kind:relative/path#symbol` (`makeNodeId`); `property` usa `#Classe.Propriedade`; `table:NOME` e `column:TABELA.COLUNA` não têm caminho e saem em maiúsculas, sem owner; `channel:destino/nome` (ou `channel:nome`) não tem caminho e sai em minúsculas. Na resposta de um conjunto de grafos o id vem qualificado: `repoKey::nodeId` (`qualifyNodeId`/`splitQualifiedNodeId`). Fica estável entre rebuilds enquanto o símbolo não muda (Q10). Sobrecargas no mesmo arquivo colapsam num id só (limite do v1).
- **Manifest** (`kind: code-graph-manifest`) no Knowledge Repo: fingerprint, builtAt, `primaryLocation` relativa e contagens; desde a spec 005, `boundaryNames: { channels, tables }` opcional (só nomes de fronteira, ordenados e sem repetição; ausente quando o grafo não tem ponto de fronteira). **Nunca** nodes/edges/`links:`, nem casamentos entre grafos (Q13).
- **Rebuild:** `trigger` explícito ou mismatch de fingerprint; `codeOnly: true`.

## Freshness

`stale` é true quando muda qualquer um destes: `schemaVersion` (documento v1 com extrator v2), `gitCommit` (HEAD), `sourceFingerprint`, `extractorId` ou `extractorVersion`. Mudar a versão de um extrator, para cima ou para baixo, invalida os artefatos existentes sem precisar de migration: rode `cg_generate_graph` antes de citar a estrutura. Com strict freshness, a consulta recusa o artefato a menos que venha `allowStale`.

## QueryEnvelope

Toda resposta vem como `QueryResponse<T> = { envelope, payload }`. Obrigatórios: `repoKey`, `sourceFingerprint`, `stale`, `backend`, `schemaVersion`. Opcionais: `gitCommit`, `contentHash`.

## Proveniência — garantias do grafo

| Proveniência | Garantia |
| --- | --- |
| `EXTRACTED` | Alvo provado estaticamente e com ids únicos no chamador e no alvo. Coincidência de nome **nunca** basta. |
| `INFERRED` | Relação provável por estrutura, por exemplo `dispatches` interface → implementação, ou lida de texto, como toda relação vinda de SQL (desde a 0.5.0). Desde o `dotnet-ast` 0.4.0, nenhum `imports` .NET é `INFERRED` ([ADR-0005](../../docs/ADRs/0005-imports-dotnet-por-uso-de-tipo.md)). |
| `AMBIGUOUS` | Candidato plausível: receptor sem tipo, sobrecarga, id colapsado ou hierarquia incompleta. |

As garantias valem igual para `dotnet-ast` e `typescript-ast` ≥ 0.3.0; a suíte `tests/codegraph/language-parity.test.ts` as verifica com fontes equivalentes. A técnica difere: C# e PHP são scans estruturais ([ADR-0001](../../docs/ADRs/0001-extracao-sintatica-sem-roslyn.md)), e o TypeScript usa o checker do compilador.

- Na dúvida, o extrator emite `AMBIGUOUS` ou nenhuma aresta. Quem filtra só `EXTRACTED` recebe estrutura confirmada.
- Chamada à própria classe resolve para ela. Chamadas em lambdas e funções aninhadas pertencem ao método que as contém. Chamadas e callbacks em construtores e inicializadores de campo ficam sem origem: não geram aresta.
- Receptor tipado por interface aponta para o membro da interface. A implementação **não** é escolhida supondo o container de DI ([ADR-0002](../../docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md)).
- Chamada à base (`base.M()`, `super.m()`) só resolve dentro da hierarquia local ([spec](../../docs/specs/001.dotnet-chamadas-herdadas.md)); base externa fica sem aresta.
- Receptor sem tipo só gera candidatos `AMBIGUOUS` que passam no filtro de aplicabilidade. Receptor de tipo local que não tem o membro não gera aresta.
- Id colapsado no chamador ou no alvo nunca gera `EXTRACTED`.
- **Uma aresta `calls` por ponto de chamada:** duas chamadas ao mesmo alvo em linhas distintas são duas arestas (mesmo `from`/`to`, `evidence` diferente). Isso é esperado, não duplicação. Arestas idênticas (mesma evidência) nunca se repetem.

**Exceções por linguagem**

| Ponto | C# | TypeScript |
| --- | --- | --- |
| Sobrecarga | declarações colapsam num id: `AMBIGUOUS` | assinaturas + implementação são um nó e um alvo só: chamada `EXTRACTED`, method group `INFERRED` |
| Chamada à base com hierarquia incerta | candidatos `AMBIGUOUS` filtrados por aridade (desvio aceito, spec 002, história 9) | nunca há candidatos: sem aresta |
| Encadeamento (`f(x).m()`, `xs[0].m()`) | receptor sem tipo; `x?.m()` com `x` tipado resolve | resolve pelo tipo |
| Método herdado de base local (`x.m()`, `this.m()` ou `m()`, sem `base.`) | sem aresta: conta em `noLocalCandidate` | resolve para a declaração na base |
| Receptor sem tipo: onde buscar homônimos | arquivos alcançáveis por `using`/namespace | só arquivos importados diretamente (`import`): não atravessa barrel nem olha o próprio arquivo; nunca função de topo nem `#privado` |
| Receptor de tipo externo com homônimo local | candidatos `AMBIGUOUS` (`new Externo().M()` não gera aresta) | sem aresta se o checker vê o tipo; candidatos `AMBIGUOUS` se o pacote não está instalado |
| União ou interseção com várias declarações | n/a | `AMBIGUOUS` para cada declaração local |
| `imports` | por uso de tipo ([ADR-0005](../../docs/ADRs/0005-imports-dotnet-por-uso-de-tipo.md)) | por `import` e `export ... from` de fonte do grafo, inclusive `import type` |
| Atributos, `testCode`, nós de dados e `channel` | sim | não produz |

PHP (`php-ast`) só emite `contains`, `method`, `imports` e `calls` e não mede os indicadores do extrator.

### Hierarquia, dispatch e chamadas indiretas (`dotnet-ast` e `typescript-ast` ≥ 0.3.0)

A tabela vale para as duas linguagens. Os detalhes que a seguem são do C# ([spec 002](../../docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md)); os do TypeScript estão em [TypeScript](#typescript-typescript-ast--030).

| Relação | Direção | Proveniência |
| --- | --- | --- |
| `inherits` | herdeiro → classe/record base local; interface → interface estendida | `EXTRACTED` se a referência resolve para um único tipo local; `AMBIGUOUS` se o id de classe colapsa; sem aresta se não resolve ou é externa |
| `implements` | classe/record/struct → interface local | idem |
| `dispatches` interface → implementação | método de interface → implementação local | sempre `INFERRED`; uma aresta por par (interface, implementação), com evidência na declaração da classe implementadora ([ADR-0004](../../docs/ADRs/0004-evidencia-de-dispatches-por-implementador.md)) |
| `dispatches` request → handler | método que entrega → `Handle` do handler | `INFERRED` com um handler local; `AMBIGUOUS` com mais de um ou id colapsado; uma aresta por par (chamador, `Handle`), com evidência na primeira chamada que recebe o request como primeiro argumento ou, sem nenhuma, na primeira ocorrência ([ADR-0004](../../docs/ADRs/0004-evidencia-de-dispatches-por-implementador.md)) |
| `dispatches` method group | método que passa o callback → método referenciado | `INFERRED` com um alvo local; `AMBIGUOUS` com mais de um (sobrecarga, id colapsado); uma aresta por ponto de referência, com evidência na linha da expressão |
| `calls` sobre `new T(...)` e dentro de interpoladas | chamador → alvo | mesmas regras das chamadas comuns |

- **Nenhum `dispatches` é `EXTRACTED`.** Quem filtra `EXTRACTED` recebe `inherits`/`implements` e as novas `calls` (`new T().M()`, furos de interpoladas), e nenhuma ligação candidata. **Quem não filtra** vê `dispatches` em `cg_get_neighbors`, `cg_query_graph` e `cg_shortest_path`, que atravessa porta → adaptador, entrada → handler e registro → callback. Trate esses saltos como candidatos, não como prova do que executa.

**Hierarquia e interface → implementação**

- Todas as referências da lista de bases contam, com genéricos (`Base<T>`, resolvida pela aridade), classes genéricas e construtor primário; `where` e argumentos do construtor base são descartados.
- A implementação é procurada na classe e, se ela não declara o método, subindo pela base local. Conta o método `public` não estático de mesmo nome, mesma quantidade de parâmetros e mesma genericidade, e a implementação explícita (`void IFoo.M()`) da interface certa. Implementadores indiretos (via interface que estende outra, ou base que implementa) contam.
- **Limites da hierarquia:** tipos aninhados, `partial` espalhado em vários arquivos, records posicionais sem corpo (`record R(int X) : B;`), aliases, arquivos com mais de um namespace ou diretivas condicionais não resolvem bases. Cada referência que não resolve conta em `unresolvedBases`.

**Request → handler**

- Handler de `R` = tipo local que não é interface, com algum item da lista de bases que tem `R` como primeiro argumento genérico (qualquer nome de base, local ou externa: `IRequestHandler<R, T>`, `BaseHandler<R>`, `INotificationHandler<R>`) e que declara `Handle` de instância.
- Um argumento de chamada cujo tipo estático resolve para `R` local gera `dispatches` do chamador para cada `Handle` de `R`, qualquer que seja o receptor da entrega (base externa, `var` de service locator, receptor tipado). O tipo vem de `new R(...)`, `new R { }`, parâmetro, campo ou variável tipada ou inferida. A chamada de entrega em si segue as regras de `calls`.
- **Uma aresta por par (chamador, `Handle`):** várias chamadas que recebem `R` no mesmo método (`_log.LogInformation("...", cmd); await _m.SendAsync(cmd);`) geram uma ligação só, e `dispatchLinks` conta uma. A evidência fica na primeira chamada em que `R` é o **primeiro** argumento (APIs de entrega recebem o request primeiro; logs recebem o template primeiro); sem nenhuma assim, na primeira ocorrência. Se alguma ocorrência for `AMBIGUOUS`, a ligação é `AMBIGUOUS`.
- Sem aresta: `R` externo, `R` sem handler local, argumento sem tipo resolvido (`var x = Fabricar()`).
- **Desvios aceitos:** `var x = new T { ... }` (inicializador sem parênteses) passa a tipar `x` como `T`, também para chamadas comuns. Um handler que repassa o próprio request não ganha `dispatches` para si mesmo.

**Method group**

- Identificador ou acesso a membro sem lista de argumentos, usado como argumento de chamada (inclusive de construtor, desvio aceito) ou do lado direito de `+=`. Alvo: sem receptor ou `this` → classe atual; receptor tipado → tipo declarado; nome de tipo com maiúscula não vinculado → estático.
- Sem aresta: nome que é variável local, parâmetro, campo ou propriedade; nome que não resolve; `nameof(M)`; receptor sem tipo (`_desconhecido.M`, desvio aceito). Lambdas não ganham ligação extra: as chamadas do corpo continuam `calls` do método que as contém.

**Strings interpoladas**

- Os furos `{...}` de interpoladas regulares, verbatim (`$@"..."`, `@$"..."`) e raw (`$"""..."""`, `$$"""..."""`) são código: as chamadas neles viram `calls`, com evidência na linha real, inclusive em strings de várias linhas. Formato (`:N2`), alinhamento (`,10`), ternários e strings aninhadas no furo são tratados.
- Texto literal, chaves escapadas (`{{ }}`, e `{` simples em raw com `$$`) e strings não interpoladas não geram chamadas. O texto literal não entra no `GraphDocument`.

**Filtro de aplicabilidade (receptor não resolvido)**

- Os homônimos candidatos de uma chamada com receptor não resolvido (tipo externo, sem tipo, binding que sombreia) só saem `AMBIGUOUS` se a aridade cabe (opcionais e `params` contam; o `this` de extension method vem do receptor), se a chamada com argumentos genéricos explícitos tem candidato genérico, e se a classificação de tipos de `base.M(...)` não os descarta. Sem candidato restante: nenhuma aresta, conta em `unresolvedCalls.discardedIncompatible`.

**Diretivas:** desde o `dotnet-ast` 0.6.1, `#region` e `#endregion` não afetam a resolução ([spec 007](../../docs/specs/007.dotnet-ambiguidade-de-chamadas.md)). As outras ainda são lidas como código: uma atribuição logo depois de `#pragma`, `#nullable`, `#if`, `#elif`, `#else` ou `#endif` pode virar uma declaração falsa, e o receptor sai `AMBIGUOUS` ou com o tipo errado.

**Limites que continuam sem aresta:** delegates guardados em variável (`Func<...> f = M; f()`), tipo de retorno de métodos externos, cadeias (`new T().P.M()`, `F(x).M()`, `?.`), extension methods (só candidatos `AMBIGUOUS` por nome), despacho virtual em tempo de execução, `base(...)` de construtor e a chamada real feita dentro da API externa que recebe o callback.

### Bloco de qualidade em `status()` / `cg_graph_status`

`status().quality` existe só quando há documento. É aditivo: os campos atuais do status e o envelope não mudam. O `rebuild` recalcula só `stats.nodeCount`/`edgeCount` e mantém o resto do `stats` do extrator. Campo ausente = não medido. O `typescript-ast` ≥ 0.3.0 preenche `unresolvedBases`, `unresolvedCalls`, `dispatchLinks`, `methodsWithoutCalls` e `interfaceMethodsWithoutImplementation`; os demais campos do extrator são só do `dotnet-ast`, e o PHP não preenche nenhum.

| Campo | Origem | Significado |
| --- | --- | --- |
| `callEdges`, `ambiguousCalls`, `ambiguousCallPercent` | arestas | arestas `calls`, quantas são `AMBIGUOUS`, e a proporção em % com uma casa (0 sem chamadas) |
| `unresolvedBases` | extrator | referências da lista de bases que não resolvem para um único tipo local |
| `unresolvedCalls` | extrator | pontos de chamada sem aresta `calls`, por motivo (abaixo) |
| `dispatchLinks` | extrator | arestas `dispatches` emitidas (interface → implementação + request → handler + method group) |
| `methodsWithoutCalls` | extrator | métodos sem `calls` nem `dispatches` de entrada, por motivo (abaixo); cada motivo traz `count` e até 10 `sampleIds` |
| `interfaceMethodsWithoutImplementation` | extrator (`stats`, mesmo nome); sem ele, derivado das arestas | portas sem implementação: membros de instância de interface sem `dispatches` de saída (`static` fora), inclusive de interfaces sem nenhuma relação local; `count` + até 10 `sampleIds`. O derivado só enxerga interfaces com alguma aresta `implements`/`inherits` e traz até 10 ids ordenados |
| `namespaceImportsSkipped` | `dotnet-ast` ≥ 0.4.0 | pares arquivo → arquivo que a expansão por namespace da 0.3.0 emitiria; todos deixaram de ser emitidos (não é a diferença para os imports novos) |
| `unresolvedTypeUses` | `dotnet-ast` ≥ 0.4.0 | ocorrências de uso de tipo sem `imports` `EXTRACTED`, por motivo: `externalType`, `ambiguous` (ainda emite `AMBIGUOUS`), `blockedByAlias`, `blockedConservatively` |
| `productionMethodsWithoutTestPath` | `dotnet-ast` ≥ 0.4.0 | métodos sem `testCode` que nenhum método de teste alcança por `calls`/`dispatches` (BFS multi-origem, from → to) dentro de `depth` saltos; `count`, `depth` e até 10 `sampleIds` ordenados. Alcance estrutural, não cobertura por execução |
| `unresolvedPropertyAccesses` | `dotnet-ast` ≥ 0.5.0 | acessos a propriedade sem `reads`/`writes`, por motivo: `untypedReceiver`, `externalType`, `noLocalCandidate`; cada um com `count` e até 10 `sampleIds` (métodos que acessam). Critérios em [Dados](#dados-propriedades-tabelas-e-colunas-net-dotnet-ast--050) |
| `unparsedSql` | `dotnet-ast` ≥ 0.5.0 | argumentos de comando SQL do Dapper sem `reads`/`writes`, por motivo: `dynamic` (concatenado, interpolado, `StringBuilder`), `unsupportedStatement` (não começa por DML), `parseError` (o parser tolerante não fecha); cada um com `count` e até 10 `sampleIds` (métodos que chamam). Sempre presente no `dotnet-ast` |
| `unresolvedChannels` | `dotnet-ast` ≥ 0.6.0 | chamadas de publicação/consumo sem nó `channel`, por motivo: `configuration` (`IConfiguration`/options/settings, `GetValue`, `GetSection`, `GetValueAppSetting`, variável de ambiente), `parameter` (nome vem de parâmetro do método, ou de campo atribuído direto de parâmetro do construtor), `expression` (o resto); cada um com `count` e até 10 `sampleIds` (métodos que chamam). Critérios em [Mensageria e fronteira](#mensageria-e-fronteira-net-dotnet-ast--060) |

**Contadores de `unresolvedTypeUses`** (_hipótese_): por ocorrência e aproximados, porque a coleta é sintática. Parâmetros de tipo genérico (`T`) e propriedades com inicial maiúscula usadas como receptor (`Prop.Count`) contam como `externalType`. `blockedByAlias` conta só o bloqueio por alias (`using X = ...` ou `using static`); os outros bloqueios conservadores (vários namespaces no arquivo, diretivas condicionais, candidato fora do layout suportado) contam em `blockedConservatively`, um quarto motivo além dos três da spec. Uso que resolve para o próprio arquivo não conta.

**Profundidade de `productionMethodsWithoutTestPath`** (_hipótese_): opção do extrator `testPathMaxDepth`, padrão 10 (`DEFAULT_TEST_PATH_MAX_DEPTH`), não exposta no host nem na CLI. Homônimos no mesmo arquivo colapsam num nó (limite do id v1). Revisar o padrão na validação do GrupoSonda.Cupom.

**Motivos de `unresolvedCalls`** (_hipótese_: critérios fixados na implementação, sem definição na spec):

| Motivo | C# | TypeScript |
| --- | --- | --- |
| `externalType` | o tipo do receptor (declarado, estático ou `new T()`) está fora do checkout, ou `base.M` com base externa | alvo ou tipo do receptor declarado fora do checkout (pacote ou lib), tipo ou import de pacote não encontrado, ou `super.m` com base externa |
| `untypedReceiver` | receptor sem tipo conhecido, membro de outra expressão (resultado de chamada, cadeia `?.`), ou receptor qualificado por alias que termina em `::` (`alias::M()`, `alias::T.M()`, `global::T.M()`) | receptor `any`/`unknown` sem tipo externo declarado, ou chave computada (`x[k]()`) |
| `noLocalCandidate` | tipo local (ou chamada sem receptor) que não declara o método, ou `base.M` com todos os candidatos descartados | alvo local que não é nó (callback em parâmetro ou variável, objeto literal, função de `namespace`), membro inexistente, ou nome global sem declaração (`describe()`) |
| `discardedIncompatible` | havia homônimos, e o filtro de aplicabilidade descartou todos | idem |

Só contam chamadas dentro de um nó `method`. No TypeScript, uma chamada que não nomeia o alvo (`f()()`, `import()`) não conta.

Chamadas a APIs externas (`Console.WriteLine`, `ILogger.Log*`, `[].map`) inflam `externalType`: um valor alto ali é esperado e não é lacuna do extrator. Lacuna do extrator aparece em `untypedReceiver` e, em parte, em `noLocalCandidate`.

**Motivos de `methodsWithoutCalls`** (_hipótese_: prioridade e critérios fixados na implementação). Um método recebe o primeiro motivo que se aplica, nesta ordem; um id colapsado é classificado uma vez, pelo motivo mais forte:

1. `entrypoint`: `Main`; atributo de ponto de entrada no método — teste (`Fact`, `Theory`, `Test`, `TestCase`, `TestMethod`, `DataTestMethod`) e, desde a 0.4.0, HTTP do ASP.NET Core e `Task` (lista configurável, ver acima), com ou sem namespace e sufixo `Attribute`; `override` cujo membro não está na cadeia de bases local (base externa, como `BackgroundService.ExecuteAsync`, ou membro de `object`, como `ToString`).
2. `interfaceMemberWithoutCallers`: membro declarado numa interface.
3. `implementationWithoutInbound`: implementação explícita; `override` de membro de base local; método `public` de instância de tipo com alguma base que não resolve (uma interface externa, como `IDisposable`, pode exigi-lo).
4. `unexplained`: o resto, candidato a código morto (não provado). Método abstrato sem chamador fica aqui.

No TypeScript, a ordem é a mesma e o critério muda:

- `entrypoint`: decorator no próprio método com nome exportado `Get`, `Post`, `Put`, `Patch`, `Delete`, `All`, `MessagePattern`, `EventPattern`, `Cron`, `Interval`, `Timeout` ou `OnEvent` (alias de import e namespace contam); função de topo `main` ou `bootstrap`; override de membro que nenhuma base local declara, com a palavra `override` ou visto pelo checker na base externa.
- `implementationWithoutInbound`: override de membro de base local, ou membro público de instância de classe com algum item não resolvido na lista de bases.
- **Acessores ficam fora do indicador:** a leitura e a atribuição deles não são medidas. No .NET, propriedades são nós `property` e também não entram.
- Callbacks de teste (`it`, `describe`) não são nós. Declarações nomeadas de um arquivo de teste são classificadas como as outras.

Nas duas linguagens, um método chamado só de construtor ou inicializador de campo aparece sem chamada; no TypeScript, também a função chamada ou registrada só no nível do módulo (`app.get("/", handler)`). Confira esses casos antes de tratar `unexplained` como código morto.

### Imports por uso, atributos e código de teste (.NET, `dotnet-ast` ≥ 0.4.0)

A 0.4.0 entrega a [spec 003](../../docs/specs/003.dotnet-atributos-e-imports-por-uso.md). **Mudança de comportamento:** `imports` .NET deixou de significar "o namespace importado contém o arquivo" e passou a significar "o arquivo usa um tipo declarado no outro arquivo" ([ADR-0005](../../docs/ADRs/0005-imports-dotnet-por-uso-de-tipo.md)). Artefatos 0.3.0 aparecem stale até o rebuild. Os ids de nó não mudam. Atributos e marca de teste são campos opcionais do nó: na 0.4.0 o documento ainda era `schemaVersion` 1.

**Imports por uso de tipo**

| Situação | Resultado |
| --- | --- |
| Nome resolve para um único tipo local de outro arquivo | `imports` `EXTRACTED` arquivo → arquivo |
| Nome resolve para mais de um tipo local (homônimo em dois namespaces) | `imports` `AMBIGUOUS` para cada candidato; conta em `unresolvedTypeUses.ambiguous` |
| Tipo externo, parâmetro de tipo genérico (`T`) | sem aresta; conta em `unresolvedTypeUses.externalType` |
| Alias (`using X = ...`, `using static`) | sem aresta; conta em `unresolvedTypeUses.blockedByAlias` |
| Mais de um namespace no arquivo, diretiva condicional, candidato fora do layout suportado | sem aresta; conta em `unresolvedTypeUses.blockedConservatively` |
| `using` sem uso de tipo local, uso no próprio arquivo | sem aresta, sem contagem |

- **Conta como uso:** tipo de parâmetro, retorno, propriedade, campo e variável (inclusive `foreach (T x in ...)` e `catch (T)` sem variável); lista de bases e argumento genérico; `new T`, receptor estático, `typeof`, `nameof`, `default(T)`, cast, `is`/`as` e atributo (`[Auditado]` local liga ao arquivo do atributo). A busca de nome é a da hierarquia (namespace, usings, `global::`, aridade genérica). Palavras-chave (`string`, `object`, `var`) não contam.
- **Fora do coletor:** argumentos genéricos de chamada (`M<T>()`) e restrições `where T : X`.
- **Uma aresta por par de arquivos,** com evidência na primeira linha de uso. Se o mesmo par tem uso `EXTRACTED` e `AMBIGUOUS`, vence `EXTRACTED`, com evidência no primeiro uso certo (_hipótese_).
- `imports_from` e os imports de TypeScript e PHP não mudam com esta regra.

**Atributos no nó**

- `class` e `method` ganham `attributes?: { name, originalName, arguments: { name?, kind, value? }[] }[]`, ausente quando não há atributo. `name` vem sem namespace, `global::` e sufixo `Attribute` (`HttpGet`); `originalName` é o nome como escrito, sem espaços.
- `kind` ∈ `string | number | boolean | nameof | typeof | expression`. `nameof`/`typeof` guardam o operando como escrito; `expression` vem sem `value` (o grafo não inventa conteúdo). Strings consideradas: regular (escapes `\uXXXX`, `\xH..HHHH` e `\UXXXXXXXX` decodificados; escape malformado vira `expression`) e verbatim; interpolada, raw, char e `null` viram `expression` (_hipótese_). Número hexadecimal mantém os dígitos `F`/`D` (`0x1F` = 31); o sufixo `f`/`d`/`m` só é removido fora do hexadecimal.
- Cada nó guarda só os próprios atributos: o método nunca herda os da classe. Para saber o que vale para uma action, leia também o nó da classe.
- São lidas as listas `[...]` antes da declaração, inclusive várias listas e vários atributos por lista. Listas com alvo diferente de `method:`/`type:` (`[return: ...]`, `[assembly: ...]`) e atributos em parâmetro e propriedade ficam de fora.
- Id colapsado (sobrecarga, `partial`) recebe a união dos atributos das declarações (_hipótese_): uma action sobrecarregada "tem `[SwaggerOperation]`" se qualquer overload tiver.

**Código de teste**

- `testCode: true` em `class` e `method` (ausente = produção ou não medido; `file` não recebe a marca). Um `.cs` é teste quando o `.csproj` mais próximo acima dele referencia xUnit, NUnit ou MSTest por `PackageReference` (id `xunit*`, `nunit*`, `mstest*`, sem avaliar MSBuild, `Directory.Build.props` ou imports), ou quando algum método do arquivo tem atributo de teste conhecido. Nesse caso, a marca vale para o arquivo inteiro (_hipótese_).
- Vários `.csproj` no mesmo diretório: basta um referenciar framework de teste (_hipótese_).
- O fingerprint inclui os `.csproj` (caminho + mtime): mudar uma `PackageReference` marca o artefato como stale.

**Filtros em `cg_query_graph` e `cg_get_neighbors`** (sem filtro, o comportamento é o anterior)

- `attributeFilter: { name, present?, argument? }[]`: todas as condições valem juntas; `present: false` pede ausência; `argument` exige o argumento nomeado. O nome é normalizado como no nó. Só `class`/`method` satisfazem o filtro, inclusive a ausência. Em `cg_get_neighbors` vale para o nó vizinho; em `cg_query_graph`, para os nós casados, e os hops seguem os casados filtrados.
- `testCodeFilter: "production" | "test" | "both"` (padrão `both`). Nó sem marca conta como produção. Um hop só passa quando as duas pontas passam. No `cg_query_graph` restringe também `matchedNodeIds`.
- `relationFilter` (`dotnet-ast` 0.5.0, spec 004 história 27): em `cg_query_graph` restringe só os hops devolvidos aos tipos de aresta pedidos (mesmo schema de `cg_get_neighbors`/`cg_shortest_path`); `matchedNodeIds` não muda e o cursor fica preso ao filtro.
- **Pergunta vazia + filtro** (`cg_query_graph`): sem token utilizável (vazia ou só tokens de até 2 caracteres) e com `attributeFilter` não vazio ou `testCodeFilter` `production`/`test`, todos os nós `class`/`method` são candidatos e os filtros selecionam (`question: "", attributeFilter: [{ name: "Task" }]` lista todos os métodos com `[Task]`). Sem filtro, a pergunta vazia continua sem resultado.
- Os dois filtros entram no escopo do cursor de paginação.

**Pontos de entrada configuráveis**

- `methodsWithoutCalls.entrypoint` passa a usar `DEFAULT_ENTRYPOINT_ATTRIBUTES`: os atributos de teste, os HTTP do ASP.NET Core (`HttpGet`, `HttpPost`, `HttpPut`, `HttpPatch`, `HttpDelete`, `HttpHead`, `HttpOptions`, `Route`) e `Task`. A opção do extrator `entrypointAttributes` **soma** nomes aos padrões.
- `[Route]` está nos padrões porque, com roteamento por atributo, um método com `[Route]` é uma action (_hipótese_).
- O atributo tem de estar no próprio método: `[Route]`/`[ApiController]` só na classe não marca as actions (_hipótese_). Um `[Task]` de outra biblioteca também conta.
- **Não exposto no host:** o MCP usa só os padrões; não há env para estender a lista (_hipótese_ de próximo passo: `NCG_DOTNET_ENTRYPOINT_ATTRIBUTES`).

### Dados: propriedades, tabelas e colunas (.NET, `dotnet-ast` ≥ 0.5.0)

A 0.5.0 entrega a [spec 004](../../docs/specs/004.dotnet-dados-propriedades-e-persistencia.md) e publica o `schemaVersion` 2 ([ADR-0006](../../docs/ADRs/0006-schema-v2-nos-de-dados.md)). Ids de `file`/`class`/`method` não mudam.

**Nós**

| Nó | Id | Atributos opcionais |
| --- | --- | --- |
| `property` | `property:caminho#Classe.Propriedade`, contido pela classe (`contains` `EXTRACTED`) | `declaredType` (tipo como escrito, sem espaços) |
| `table` | `table:NOME` (maiúsculas, sem owner); `location` na primeira evidência | `owner` (primeiro visto), `objectType` (`view` só pelo prefixo `VW_`, senão ausente) |
| `column` | `column:TABELA.COLUNA`, contida pela tabela | `columnType` (literal de `HasColumnType`) |

- Viram `property`: propriedades automáticas, com corpo e `init` de tipos locais. Ficam fora: campos, propriedades posicionais de `record` e implementação explícita de propriedade de interface.
- Owners diferentes com o mesmo nome de tabela colapsam num nó (_hipótese_, ADR-0006).

**Relações e proveniência**

| Relação | Direção | Origem | Proveniência |
| --- | --- | --- | --- |
| `reads` / `writes` | método → propriedade | acesso com receptor | `EXTRACTED` com receptor tipado local e alvo único; `AMBIGUOUS` (no máximo um candidato) com receptor sem tipo; sem aresta para tipo externo com homônimo local |
| `reads` / `writes` | método → tabela ou coluna | SQL do Dapper | sempre `INFERRED` |
| `maps_to` | classe → tabela; propriedade → coluna | EF Core (`ToTable`, `HasColumnName`) | `EXTRACTED` (entidade e propriedade resolvem para um único tipo local e o nome vem de literal ou constante resolvida); senão, sem aresta |
| `maps_to` | coluna → propriedade | alias de SQL projetado em `Query<T>` | sempre `INFERRED` |
| `contains` | tabela → coluna | EF / SQL | `EXTRACTED` pelo EF; `INFERRED` pelo SQL (o EF substitui o par inferido) |

- **Uma aresta por ponto de acesso,** como em `calls`, com evidência na linha do acesso (propriedade) ou da chamada (SQL e EF; não a linha da constante).
- **Quem filtra `EXTRACTED`** recebe os acessos a propriedade tipados e os mapeamentos do EF, e **nenhuma** aresta de SQL nem alias: o SQL inferido não entra no gate de CI.

**Acessos a propriedade**

- Receptores: `this`/implícito, local e parâmetro tipados, `var` por criação, campo, receptor por criação (`new T(...).P`, `new T { }.P`), cast (abaixo) e cadeia `a.B.C` enquanto cada tipo for local (campo no meio da cadeia é seguido sem aresta). Resultado de chamada ou indexador é receptor sem tipo. Propriedade herdada de base local resolve para o nó da base.
- Escrita: lado esquerdo de `=` e membro de inicializador de objeto (`new T { P = x }`). Atribuição composta (`+=`, `??=`...) gera leitura e escrita. O resto é leitura, inclusive `++`/`--`.
- Lambda: o acesso pertence ao método que a contém. O parâmetro herda o tipo do elemento quando o receptor é identificador (local, parâmetro, campo, `this.x`, parâmetro de lambda já tipado) com um único argumento genérico (`List<T>`, `IEnumerable<T>`, `IQueryable<T>`, `EntityTypeBuilder<T>`) ou `T[]` (_hipótese_). `Dictionary<K,V>`, receptor resultado de chamada (`xs.Where(...).Select(p => ...)`) e `modelBuilder.Entity<T>(b => ...)` ficam sem tipo. `builder.Property(e => e.X)` do EF conta como leitura.
- **Motivos de `unresolvedPropertyAccesses`** (_hipótese_): `untypedReceiver` e `externalType` só contam quando existe propriedade local com o nome acessado (sem homônimo, o membro não é propriedade do checkout, como `str.Length`); `noLocalCandidate` conta quando o tipo local não tem propriedade, campo nem método com o nome. Cabeça maiúscula sem binding que não resolve para tipo local (namespace, tipo externo estático) não conta.
- **Cast:** `((T)x).P`, `(x as T).P` e `var y = (T)x; y.P` (também `var y = x as T`) usam `T` como tipo do receptor: tipo local único → `EXTRACTED`; tipo externo → sem aresta, conta `externalType` (não `untypedReceiver`). Só cast de operando primário (identificador, cadeia, uma chamada) conta; `((T)x + y).P` fica sem tipo. O tipo de um cast `(T)x` nunca é lido como acesso, mesmo com propriedade homônima `T`. A mesma regra tipa `var y = (T)x` para `calls`.
- **Limites:** acessos dentro de acessores com corpo (`get`/`set` não são nós `method`) não são atribuídos; inicializador sem tipo explícito (`new() { }`, aninhado `P = { ... }`) não emite. Método com id colapsado continua emitindo `EXTRACTED` para a propriedade (o alvo é único).

**SQL do Dapper — o que o parser entende**

- Comando: primeiro argumento de texto de métodos com prefixo `Query`/`Execute` e de `new CommandDefinition(...)`; wrappers locais pela opção do extrator `dapperCommandMethods` (não exposta no host).
- Texto válido: literal regular, verbatim ou raw; `const`/`static readonly string` local resolvida até literal; concatenação só de literais; variável local `var/string x = "<literal>"` sem reatribuição (`+=`, `=`, `Append`) depois; constante de outra classe local (`Consts.Sql`, `const`/`static readonly string`) resolvida até um literal (vale a primeira classe com esse nome que declara o campo). Desvios aceitos: as três últimas formas não estavam na spec.
- Parser tolerante só de identificadores: `SELECT`/`FROM`/`JOIN` → `reads`; `INSERT`/`UPDATE`/`DELETE`/`MERGE` → `writes`; colunas da lista do `INSERT`, do `SET`, do `SELECT` e do `WHERE`, com alias de tabela resolvido; `OWNER.TABELA` guarda o owner. Comentários e strings dentro do SQL são ignorados.
- Coluna sem qualificador só é atribuída quando o statement cita uma tabela (ou ao alvo de `INSERT (...)`/`SET`); com várias tabelas, fica sem aresta. Nomes de CTE (`WITH x AS`) aparecem como tabela lida (_hipótese_).
- **Alias para propriedade:** `v.COL Alias` ou `v.COL AS Alias` no topo do `SELECT`, com `T` de `Query*<T>`/`Execute*<T>` (ou do `X<T>(new CommandDefinition(...))`) resolvendo para um tipo local único, gera `maps_to` coluna → propriedade de `T` ou das bases locais com o mesmo nome, **sem diferenciar maiúsculas** (como o Dapper). Expressão, função, `CASE`, item após `TOP n`, subconsulta, coluna sem alias, multi-mapping (`Query<A, B, R>`), `Query<List<T>>` e `T` externo ou ambíguo não geram aresta (_hipótese_).

**SQL do Dapper — o que não entende**

- SQL concatenado com não literal, interpolado ou por `StringBuilder`: sem aresta, conta em `unparsedSql.dynamic`. Texto que não começa por DML (procedure, DDL): `unsupportedStatement`. Parênteses desbalanceados ou statement sem tabela: `parseError`.
- Argumento de comando que não é texto reconhecível (parâmetro `string sql`, token, objeto) não conta em `unparsedSql`, para não poluir com `ExecuteAsync(token)` de workers e mediators (_hipótese_).
- Fora do escopo: executar ou validar SQL, catálogo do banco, procedures por dentro, migrations e scripts `.sql` soltos.

**EF Core**

- Configuração = tipo com `IEntityTypeConfiguration<T>` na lista de bases, direta ou por base local em qualquer profundidade (`ClienteMap : BaseMap<Cliente>`, com o parâmetro de tipo substituído). A própria `BaseMap<T>` não gera nada.
- `ToTable("TABELA"[, "OWNER"])` (posicional ou `name:`/`schema:`) → `maps_to` entidade → tabela; `Property(p => p.X).HasColumnName("COL")` → `maps_to` propriedade → coluna e `contains` tabela → coluna. Propriedade sem `HasColumnName` não ganha coluna (a convenção do EF não é inferida).
- **Desvio aceito:** nome por constante local (`const`/`static readonly string` da configuração, ou `Tipo.CAMPO` de um tipo local de nome único) resolvida até um literal conta como literal e sai `EXTRACTED`.
- O `contains` tabela → coluna do EF substitui o `INFERRED` do SQL para o mesmo par, qualquer que seja a evidência: o par fica com um único `contains`, `EXTRACTED`.
- _Hipóteses:_ sem `ToTable`, nenhuma coluna é criada; com vários `ToTable`, todos geram `maps_to` e as colunas ficam na primeira tabela; só a forma lambda `Property(p => p.X)` é lida (`Property<T>("Nome")`, `OwnsOne`/`OwnsMany`, `HasKey`, `HasIndex` e `OnModelCreating` com `modelBuilder.Entity<T>(...)` ficam fora).

**Linhagem:** `reads`/`writes` saem do método, então nenhuma aresta sai de um nó `property` e o caminho dirigido coluna → coluna não existe. Use `cg_shortest_path` com `direction: "both"` e `relationFilter: ["maps_to", "reads", "writes"]` (ver [Tools MCP](#tools-mcp)). Sem o filtro, `both` também atravessa `contains`/`method`/`imports` e pode achar atalhos estruturais (_hipótese_).

### Mensageria e fronteira (.NET, `dotnet-ast` ≥ 0.6.0)

A 0.6.0 entrega a [spec 005](../../docs/specs/005.mensageria-e-fronteira-entre-repositorios.md) ([ADR-0007](../../docs/ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md)). Ids de `file`/`class`/`method`/`property`/`table`/`column` não mudam.

- **Publicação e consumo:** chamada com receptor (`x.PublishAsync(`) a um método da lista → `publishes`/`consumes` do método chamador para o `channel`, **sempre `INFERRED`** (o tipo do receptor não é conferido), evidência na linha da chamada. Lista padrão: `PublishAsync`, `PublishBatchAsync`, `ConsumeAsync`, `ConsumeBatchAsync` (GrupoSonda.Framework, fila no 1º argumento ou `queue:`) e `BasicPublish`, `BasicPublishAsync` (routing key, 2º argumento), `BasicConsume`, `BasicConsumeAsync` (RabbitMQ). A opção `messagingMethods` do extrator **acrescenta** métodos (não exposta no host).
- **Nome da fila:** literal, ou constante local (`const`/`static readonly string`, inclusive `Classe.CAMPO` ou `Namespace.Classe.CAMPO` de outra classe local — a classe é o último segmento do qualificador) resolvida até um literal. Sem resolução: nenhum nó, conta em `unresolvedChannels`.
- **Motivo de `unresolvedChannels`:** decidido pelo tipo declarado ou atribuído, não pelo nome do identificador. `configuration`: leitura de membro/indexador de parâmetro ou campo de tipo `IConfiguration*`/`IOptions<T>`/`IOptionsMonitor<T>`/`IOptionsSnapshot<T>`, ou de campo atribuído de `o.Value` de um parâmetro `IOptions<T>` do construtor (`_opts = o.Value` → `_opts.Fila`), ou chamada `GetValue`/`GetSection`/`GetValueAppSetting`/`GetConnectionString`/`GetEnvironmentVariable`. `parameter`: parâmetro do método, ou campo atribuído direto de parâmetro do construtor (`_fila = fila`). `expression`: o resto, inclusive campo de tipo conhecido sem esses sinais (`_optionsPedido.Fila`). Só quando nada se sabe do tipo cai na heurística por nome (`configuration`/`config`/`settings`/`options` no identificador).
- **Destino (vhost):** argumento de `ForVHost(...)` na chamada ou no inicializador de um local/campo que ela nomeia (inclusive `new MessageConsumerOptions { Target = ... }`), lido igual ao nome. Barras nas pontas saem (`/Intranet` → `intranet`); vhost `/` ou não resolvido = sem destino (`channel:nome`). _Hipótese:_ um vhost não resolvido não deve esconder a fila.
- **Nome de fronteira:** `channel:destino/nome` → `boundaryName` `destino/nome` (minúsculas); `table:NOME` → `NOME` (maiúsculas), com `owner` à parte. O `channel` não tem arquivo dono; a `location` aponta para a primeira evidência.
- **Casamento entre grafos** (uma implementação, `matchBoundaryNodes` em `src/codegraph/graph-set.ts`, usada pelo caminho, pela consulta de ponto e pelos indicadores): nome sem diferenciar maiúsculas; nome completo igual → `INFERRED`; destino de fila só de um lado → `AMBIGUOUS`; tabela com owners explícitos e diferentes não casa, owner só de um lado → `AMBIGUOUS`. Calculado na consulta: nunca vira `GraphEdge`, artefato ou `links:` (Q13).

### TypeScript (`typescript-ast` ≥ 0.3.0)

A 0.3.0 entrega a [spec 006](../../docs/specs/006.typescript-paridade-dotnet.md). Ids de nós que já existiam não mudam.

**Nós**

- `method`: métodos (inclusive `static` e abstratos), acessores, propriedades inicializadas com função, membros de interface chamáveis, funções de topo e `const`/`let` de topo inicializadas com função ([ADR-0003](../../docs/ADRs/0003-funcoes-de-topo-como-metodos.md)). `get`/`set` do mesmo nome são um nó. `#privado` entra no id sem o `#`.
- **Sem nó:** membro com nome string ou computado, função dentro de `namespace`, método de objeto literal, `var f = () => {}`, classe ou função sem nome (`export default class {}`), class expression e construtor. Uma chamada a eles não gera aresta.
- Colapsam num id: homônimos de classes diferentes, `x` e `#x`, `static` e de instância, e **interface e classe homônimas no mesmo arquivo** (declaration merging). As relações deles saem `AMBIGUOUS`; `dispatches` de interface continua `INFERRED`.

**Imports e tsconfig**

- Só o `tsconfig.json` da raiz do bound root e a cadeia de `extends` **dentro** dele são lidos; um `extends` para fora é ignorado e o resto vale. `references`, tsconfig aninhados e `jsconfig.json` não são lidos. Ausente ou malformado: opções padrão (NodeNext, sem `strict`).
- Valem as opções de resolução de módulo (`paths`, `baseUrl`, `module`, `moduleResolution`...) e de tipos (`strict`, `lib`, `target`...). `include`, `files`, `exclude`, `types` e `allowJs` não: as fontes são todo `.ts`/`.tsx`/`.mts`/`.cts` fora de `node_modules` e `dist`. Cada diretório real entra uma vez, pelo caminho próprio; um import por link interno aponta para ele.
- O tsconfig muda o resultado do checker. Por exemplo, `lib` sem `DOM` deixa `console` sem tipo (`@types` globais não são carregados), e a chamada passa de `externalType` para `untypedReceiver`.
- O programa só lê dentro do bound root, pela localização real (links não escapam), e a lib padrão do TypeScript. Pacote instalado no `node_modules` do bound root é lido para tipos, sem virar nó.
- Import de arquivo que não é fonte do grafo (`./data.json`, `./x.js` sem `.ts`, `dist/`) não gera aresta: toda ponta de aresta é um nó do documento. `import()`, `require` e `import x = require()` não geram `imports`.
- **Fingerprint:** fontes (caminho + mtime), textos dos tsconfig lidos e, de cada `package.json` do bound root, só os campos que afetam a resolução (`name`, `type`, `exports`, `imports`, `main`, `types`, `typings`, `typesVersions`). `node_modules` fica fora: instalar ou atualizar um pacote não marca stale.

**Chamadas e `dispatches`**

- Decorators não contam como chamada do método que decoram.
- **Resolvido, mas não certo:** nestes casos a chamada sai `AMBIGUOUS`, e o method group também:
  - membro vindo de tipo mapeado (`Pick`, `Partial`, `Readonly`, `Remote<T>`), mesmo herdado ou em união/interseção: o valor pode ser outro objeto da mesma forma. Membro de classe genérica instanciada segue `EXTRACTED`;
  - `let` de topo ou propriedade de classe inicializados com função e reatribuídos em qualquer fonte do checkout, inclusive por desestruturação. Sem reatribuição, segue `EXTRACTED`. Não contam: troca de um **método** (`this.m = this.m.bind(this)`), `Object.assign` e escrita por receptor `any`;
  - função que dois módulos exportam para o mesmo barrel com `export *`: uma aresta para cada alvo. Uma **classe** nesse conflito ainda resolve para o primeiro módulo (o `tsc` já recusa esse barrel, TS2308).
- **Interface → implementação:** exige `implements` explícito, direto ou por base ou interface local. O checker decide se o membro é atribuível ao da interface, e por isso uma implementação com menos parâmetros conta. Implementação só estrutural não é ligada.
- **Comando → handler:** o handler é a classe que declara, ela mesma, `execute` ou `handle` (método herdado não conta) e recebe o comando como primeiro argumento genérico de uma base (`ICommandHandler<C>`, qualquer nome) ou em um decorator de classe cujo nome exportado termina em `Handler` (`@CommandHandler(C)`, `@EventsHandler(C, D)`). O comando é uma classe ou interface local, ou um type alias que leva a uma delas, reconhecida pela declaração, nunca pela forma: alias de objeto literal (`type C = { id: number }`) não liga. _Hipótese:_ os checkouts-alvo usam o CQRS do NestJS.
- **Method group:** referência passada como argumento (também de `new`), em `m.bind(...)`, atribuída a propriedade, em atributo JSX ou em propriedade de objeto literal entregue assim. Variável local, leitura de acessor e receptor sem tipo não ligam. Registro em construtor ou no nível do módulo não gera ligação, porque não há método de origem.

**Fora do escopo:** `.js`/`.jsx`, componentes JSX como nós, nós para tipos externos, enum e type alias, protótipos e a leitura do container de DI.

## Paginação de `cg_query_graph`

- `limit` de 1 a 100 (padrão 25) e `cursor` opaco. O payload é `hops` + `matchedNodeIds` + `page { limit, totalMatchedNodes, totalHops, truncated, nextCursor? }`.
- `nodes` e `hops` paginam de forma independente, na ordem do artefato. Uma página pode ter hops sem nós; as pontas de um hop não precisam estar no mesmo `matchedNodeIds`.
- **Cobertura completa** só depois de seguir todos os `nextCursor`, repetindo a mesma pergunta.
- O cursor fica preso à pergunta, ao alvo, ao build e ao conteúdo: depois de um rebuild, descarte-o e recomece. Erros: `invalid_query_cursor`, `invalid_query_limit`.

## Tools MCP

| Tool | Efeito |
| --- | --- |
| `cg_generate_graph` | Extrai e grava o GraphDocument (`enableMutations`) |
| `cg_graph_status` | Metadados, freshness, backends e bloco `quality` |
| `cg_list_graphs` | Inventário |
| `cg_query_graph` | Subgrafo por pergunta, paginado; filtros de atributo, código de teste e `relationFilter` (só nos hops) |
| `cg_get_node` | Detalhe do símbolo |
| `cg_get_neighbors` | 1 hop + filtros de relação, proveniência, atributo e código de teste |
| `cg_list_graph_set` | Só com `NCG_GRAPH_SET`: grafos do conjunto (`repoKey`, `exists`, `stale`, fingerprint, extrator, `schemaVersion`) e indicadores do conjunto |
| `cg_query_boundary` | Só com `NCG_GRAPH_SET`: quem publica, consome, lê ou grava um ponto de fronteira (`boundaryName`) em todos os grafos |
| `cg_shortest_path` | Caminho A→B (BFS). `direction`: `outgoing` (padrão, dirigido) ou `both` (atravessa a aresta nos dois sentidos; o hop mantém `from`/`to` da aresta gravada — linhagem coluna → propriedade ← método → propriedade → coluna). `relationFilter` opcional. `acrossGraphSet` (com `NCG_GRAPH_SET`): caminho no conjunto, ver abaixo |

**Caminho no conjunto** (`cg_shortest_path` com `acrossGraphSet: true`, spec 005 histórias 15–17, [ADR-0007](../../docs/ADRs/0007-ponto-de-fronteira-e-conjunto-de-grafos.md)): `sourceId`/`targetId` qualificados `repoKey::nodeId` (repoKey fora do conjunto → erro). BFS sobre a união lógica dos grafos; `channel`/`table` de grafos diferentes que casam viram passagem, emitida como hop `crosses_boundary` (`from`/`to` no sentido percorrido, `boundaryName` do ponto de onde sai, proveniência do casamento). Casamento de tabela: owners explícitos e diferentes não casam; owner só de um lado → `AMBIGUOUS`. **Sem travessias consecutivas:** depois de um `crosses_boundary` o próximo hop é sempre uma aresta local; pontos que não casam entre si (vhosts diferentes, owners explícitos diferentes) nunca se ligam por um terceiro ponto sem destino/owner que casa com os dois — o caminho fica coerente com os indicadores do conjunto, que casam só par a par. **Regra de travessia:** com `direction: "outgoing"` o caminho segue o fluxo de dados — arestas no sentido gravado, exceto `consumes`/`reads` (gravadas método → ponto), percorridas só do ponto para o método; assim publicador → fila → consumidor → tabela → leitor sai dirigido. `direction: "both"` percorre tudo nos dois sentidos. Hops locais mantêm a aresta gravada; `relationFilter` vale só para arestas locais. Resposta `{ envelopes: [por grafo], payload: { hops } | { error: "node_not_found" } | { error: "path_not_found" } | { error: "graph_missing", missingRepoKeys } | { error: "graph_stale", staleRepoKeys } }`, freshness como `cg_query_boundary`. `node_not_found` quando a origem ou o destino não é nó de um grafo consultado (verificado antes da busca, inclusive com origem = destino). Sem o parâmetro, o comportamento não muda.

**Conjunto de grafos** (`NCG_GRAPH_SET`, spec 005 histórias 12–14 e 18–26): cada `root` passa pela allowlist e pela resolução de caminho; cada checkout mantém artefato, freshness e bound root próprios. Nenhuma resposta traz o `root` nem caminho absoluto: só `repoKey` e caminhos relativos da evidência. Sem a env, as tools do conjunto não existem e as demais não mudam.

- `cg_list_graph_set` → `{ graphs, indicators }`. `indicators` (informação, não erro — a outra ponta pode estar fora do conjunto): `publishedWithoutConsumer`, `consumedWithoutPublisher` (filas) e `writtenWithoutReader` (tabelas), cada um com `{ id: repoKey::nodeId, boundaryName }`. Um ponto conta como consumido/publicado/lido quando ele ou um ponto casado de outro grafo (`INFERRED` ou `AMBIGUOUS`) tem a relação. Usa todo grafo com artefato, stale ou não, sem recusar por freshness.
- `cg_query_boundary { boundaryName, allowStale? }` → `{ boundaryName, envelopes: [por grafo], payload: { points, hops } }`. `points` traz id qualificado, `kind`, `boundaryName`, `owner` e a proveniência: `AMBIGUOUS` se o nome só casa sem o destino ou se o ponto casa `AMBIGUOUS` com o de outro grafo (mesma regra do caminho), senão `INFERRED`. `hops` = `publishes`/`consumes`/`reads`/`writes` cujo destino é um ponto.
- Strict freshness (vale para `cg_query_boundary` e o caminho no conjunto): algum grafo sem artefato → `{ error: "graph_missing", missingRepoKeys }` (verificado primeiro); algum grafo stale → `{ error: "graph_stale", staleRepoKeys }`; ambos com os envelopes. `allowStale` libera os dois: o stale é consultado, o ausente é pulado (envelope `exists: false`). Sem strict, grafo sem artefato aparece com `exists: false` e é pulado.

Hints: consultas com `readOnlyHint`; generate é escrita (opt-in).
