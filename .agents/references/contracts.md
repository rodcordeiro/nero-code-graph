# Contracts

Tipos canônicos: `src/contracts/`. Golden: `fixtures/minimal/graph.golden.json`. Esta página guarda só as regras que os tipos não contam.

## GraphDocument (schemaVersion 1)

- **Identidade:** `target.repoKey` / `rootLabel`; nunca caminho absoluto da máquina. `location.file` é relativo ao bound root, com `/`.
- **`Node.id`** = `kind:relative/path#symbol` (`makeNodeId`). Fica estável entre rebuilds enquanto o símbolo não muda (Q10). Sobrecargas no mesmo arquivo colapsam num id só (limite do v1).
- **Manifest** (`kind: code-graph-manifest`) no Knowledge Repo: fingerprint, builtAt, `primaryLocation` relativa e contagens. **Nunca** nodes/edges/`links:` (Q13).
- **Rebuild:** `trigger` explícito ou mismatch de fingerprint; `codeOnly: true`.

## Freshness

`stale` é true quando muda qualquer um destes: `gitCommit` (HEAD), `sourceFingerprint`, `extractorId` ou `extractorVersion`. Mudar a versão de um extrator, para cima ou para baixo, invalida os artefatos existentes sem precisar de migration: rode `cg_generate_graph` antes de citar a estrutura. Com strict freshness, a consulta recusa o artefato a menos que venha `allowStale`.

## QueryEnvelope

Toda resposta vem como `QueryResponse<T> = { envelope, payload }`. Obrigatórios: `repoKey`, `sourceFingerprint`, `stale`, `backend`, `schemaVersion`. Opcionais: `gitCommit`, `contentHash`.

## Proveniência — garantias do grafo

| Proveniência | Garantia |
| --- | --- |
| `EXTRACTED` | Alvo provado estaticamente e com ids únicos no chamador e no alvo. Coincidência de nome **nunca** basta. |
| `INFERRED` | Relação provável por estrutura, por exemplo imports por expansão de namespace. |
| `AMBIGUOUS` | Candidato plausível: receptor sem tipo, sobrecarga, id colapsado ou hierarquia incompleta. |

- Na dúvida, o extrator emite `AMBIGUOUS` ou nenhuma aresta. Quem filtra só `EXTRACTED` recebe estrutura confirmada.
- `M()` e `this.M()` resolvem para a própria classe. Chamadas em lambdas e funções locais pertencem ao método que as contém, e só membros imediatos da classe viram nós.
- `base.M(...)` só resolve dentro da hierarquia local verificada ([spec](../../docs/specs/001.dotnet-chamadas-herdadas.md)). Desde a 0.3.0, o filtro de aridade (opcionais e `params`) também vale para os candidatos de `base.M(...)`: um candidato cuja aridade não cabe é descartado, em vez de sair `AMBIGUOUS`. Desvio aceito e mantido por ser mais preciso (spec 002, história 9).
- Implementação de interface **não** é escolhida supondo o container de DI ([ADR-0002](../../docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md)).
- **Uma aresta `calls` por ponto de chamada:** duas chamadas ao mesmo alvo em linhas distintas são duas arestas (mesmo `from`/`to`, `evidence` diferente). Isso é esperado, não duplicação. Arestas idênticas (mesma evidência) nunca se repetem.

### Hierarquia, dispatch e chamadas indiretas (.NET, `dotnet-ast` ≥ 0.3.0)

Hierarquia, `new T().M()` e interface → implementação existem desde a 0.2.0. A 0.3.0 completa a [spec 002](../../docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md): request → handler, method group, interpoladas, filtro de aplicabilidade e indicadores de qualidade.

| Relação | Direção | Proveniência |
| --- | --- | --- |
| `inherits` | herdeiro → classe/record base local; interface → interface estendida | `EXTRACTED` se a referência resolve para um único tipo local; `AMBIGUOUS` se o id de classe colapsa; sem aresta se não resolve ou é externa |
| `implements` | classe/record/struct → interface local | idem |
| `dispatches` interface → implementação | método de interface → implementação local | sempre `INFERRED`; uma aresta por par (interface, implementação), com evidência na declaração da classe implementadora ([ADR-0004](../../docs/ADRs/0004-evidencia-de-dispatches-por-implementador.md)) |
| `dispatches` request → handler | método que entrega → `Handle` do handler | `INFERRED` com um handler local; `AMBIGUOUS` com mais de um ou id colapsado; uma aresta por par (chamador, `Handle`), com evidência na primeira chamada que recebe o request como primeiro argumento ou, sem nenhuma, na primeira ocorrência ([ADR-0004](../../docs/ADRs/0004-evidencia-de-dispatches-por-implementador.md)) |
| `dispatches` method group | método que passa o callback → método referenciado | `INFERRED` com um alvo local; `AMBIGUOUS` com mais de um (sobrecarga, id colapsado); evidência na linha da expressão |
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

**Limites que continuam sem aresta:** delegates guardados em variável (`Func<...> f = M; f()`), tipo de retorno de métodos externos, cadeias (`new T().P.M()`, `F(x).M()`, `?.`), extension methods (só candidatos `AMBIGUOUS` por nome), despacho virtual em tempo de execução, `base(...)` de construtor e a chamada real feita dentro da API externa que recebe o callback.

### Bloco de qualidade em `status()` / `cg_graph_status`

`status().quality` existe só quando há documento. É aditivo: os campos atuais do status e o envelope não mudam. O `rebuild` recalcula só `stats.nodeCount`/`edgeCount` e mantém o resto do `stats` do extrator. Campo ausente = não medido (os extratores TypeScript e PHP não produzem os campos do extrator).

| Campo | Origem | Significado |
| --- | --- | --- |
| `callEdges`, `ambiguousCalls`, `ambiguousCallPercent` | arestas | arestas `calls`, quantas são `AMBIGUOUS`, e a proporção em % com uma casa (0 sem chamadas) |
| `interfaceMethodsWithoutDispatches` | `stats.interfaceMethodsWithoutImplementation.count`; sem ele, derivado das arestas | métodos de interface sem `dispatches` de saída: portas cujo adaptador está fora do checkout. O derivado só enxerga interfaces com alguma aresta `implements`/`inherits` |
| `unresolvedBases` | extrator | referências da lista de bases que não resolvem para um único tipo local |
| `unresolvedCalls` | extrator | pontos de chamada sem aresta `calls`, por motivo (abaixo) |
| `dispatchLinks` | extrator | arestas `dispatches` emitidas (interface → implementação + request → handler + method group) |
| `methodsWithoutCalls` | extrator | métodos sem `calls` nem `dispatches` de entrada, por motivo (abaixo); cada motivo traz `count` e até 10 `sampleIds` |
| `interfaceMethodsWithoutImplementation` | extrator | membros de instância de interface sem `dispatches` de saída (`static` fora), inclusive de interfaces sem nenhuma relação local; `count` + até 10 `sampleIds` |

**Motivos de `unresolvedCalls`** (_hipótese_: critérios fixados na implementação, sem definição na spec):

| Motivo | Quando |
| --- | --- |
| `externalType` | o tipo do receptor (declarado, estático ou `new T()`) está fora do checkout, ou `base.M` com base externa |
| `untypedReceiver` | receptor sem tipo conhecido, membro de outra expressão (resultado de chamada, cadeia `?.`), ou receptor qualificado por alias que termina em `::` (`alias::M()`, `alias::T.M()`, `global::T.M()`) |
| `noLocalCandidate` | tipo local (ou chamada sem receptor) que não declara o método, ou `base.M` com todos os candidatos descartados |
| `discardedIncompatible` | havia homônimos, e o filtro de aplicabilidade descartou todos |

Chamadas a APIs externas (`Console.WriteLine`, `Task.FromResult`, `ILogger.Log*`) inflam `externalType`: um valor alto ali é esperado e não é lacuna do extrator. Lacuna do extrator aparece em `untypedReceiver` e, em parte, em `noLocalCandidate`.

**Motivos de `methodsWithoutCalls`** (_hipótese_: prioridade e critérios fixados na implementação). Um método recebe o primeiro motivo que se aplica, nesta ordem; um id colapsado é classificado uma vez, pelo motivo mais forte:

1. `entrypoint`: `Main`; atributo de teste conhecido (`Fact`, `Theory`, `Test`, `TestCase`, `TestMethod`, `DataTestMethod`, com ou sem namespace e sufixo `Attribute`); `override` cujo membro não está na cadeia de bases local (base externa, como `BackgroundService.ExecuteAsync`, ou membro de `object`, como `ToString`).
2. `interfaceMemberWithoutCallers`: membro declarado numa interface.
3. `implementationWithoutInbound`: implementação explícita; `override` de membro de base local; método `public` de instância de tipo com alguma base que não resolve (uma interface externa, como `IDisposable`, pode exigi-lo).
4. `unexplained`: o resto, candidato a código morto (não provado). Método abstrato sem chamador fica aqui.

### Sobrecarga TypeScript (`typescript-ast` ≥ 0.2.0)

Assinaturas + implementação de um método são **um** nó `method` (e uma aresta `method`), ancorado na implementação ou, sem corpo, na primeira assinatura. Nenhum documento TypeScript tem ids de nó repetidos. Homônimos de classes diferentes no mesmo arquivo continuam colapsando no mesmo id e saem `AMBIGUOUS`.
- **Limites:** C# e PHP são scans estruturais, não compiladores ([ADR-0001](../../docs/ADRs/0001-extracao-sintatica-sem-roslyn.md)). Ficam sem resolução semântica: aliases, extension methods, mais de um namespace por arquivo e expressões complexas. O checker TypeScript usa opções padrão e não carrega o tsconfig do consumidor.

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
| `cg_query_graph` | Subgrafo por pergunta, paginado |
| `cg_get_node` | Detalhe do símbolo |
| `cg_get_neighbors` | 1 hop + filtros de relação e proveniência |
| `cg_shortest_path` | Caminho A→B (BFS dirigido) |

Hints: consultas com `readOnlyHint`; generate é escrita (opt-in).
