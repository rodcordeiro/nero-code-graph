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
- `base.M(...)` só resolve dentro da hierarquia local verificada ([spec](../../docs/specs/001.dotnet-chamadas-herdadas.md)).
- Implementação de interface **não** é escolhida supondo o container de DI ([ADR-0002](../../docs/ADRs/0002-ligacoes-candidatas-entre-abstracoes.md)).
- **Uma aresta `calls` por ponto de chamada:** duas chamadas ao mesmo alvo em linhas distintas são duas arestas (mesmo `from`/`to`, `evidence` diferente). Isso é esperado, não duplicação. Arestas idênticas (mesma evidência) nunca se repetem.

### Hierarquia e dispatch (.NET, `dotnet-ast` ≥ 0.2.0)

| Relação | Direção | Proveniência |
| --- | --- | --- |
| `inherits` | herdeiro → classe/record base local; interface → interface estendida | `EXTRACTED` se a referência resolve para um único tipo local; `AMBIGUOUS` se o id de classe colapsa; sem aresta se não resolve ou é externa |
| `implements` | classe/record/struct → interface local | idem |
| `dispatches` | método de interface → implementação local | sempre `INFERRED`; uma aresta por par (interface, implementação), com evidência na declaração da classe implementadora ([ADR-0004](../../docs/ADRs/0004-evidencia-de-dispatches-por-implementador.md)) |

- Todas as referências da lista de bases contam, com genéricos (`Base<T>`, resolvida pela aridade), classes genéricas e construtor primário; `where` e argumentos do construtor base são descartados.
- A implementação é procurada na classe e, se ela não declara o método, subindo pela base local. Conta o método `public` não estático de mesmo nome, mesma quantidade de parâmetros e mesma genericidade, e a implementação explícita (`void IFoo.M()`) da interface certa. Implementadores indiretos (via interface que estende outra, ou base que implementa) contam.
- **Quem filtra `EXTRACTED`** recebe `inherits`/`implements` e nunca `dispatches`. **Quem não filtra** vê `dispatches` em `cg_shortest_path`, que atravessa a porta até o adaptador.
- `new T(...).M()`, `new T { }.M()`, `(new T()).M()` e `new T<U>().M()` resolvem como receptor tipado `T`. `new(...)` implícito e `new Externo().M()` não geram aresta; um homônimo local não verificável pela busca de hierarquia sai `AMBIGUOUS`. Cadeias (`new T().P.M()`) e o retorno de chamadas (`F(new T()).M()`) seguem sem aresta.
- **Limites da hierarquia:** tipos aninhados, `partial` espalhado em vários arquivos, records posicionais sem corpo (`record R(int X) : B;`), aliases, arquivos com mais de um namespace ou diretivas condicionais não resolvem bases. Indicadores (`unresolvedBases` etc.) ainda não existem — ver a [spec](../../docs/specs/002.dotnet-abstracoes-e-chamadas-indiretas.md).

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
| `cg_graph_status` | Metadados, freshness, backends |
| `cg_list_graphs` | Inventário |
| `cg_query_graph` | Subgrafo por pergunta, paginado |
| `cg_get_node` | Detalhe do símbolo |
| `cg_get_neighbors` | 1 hop + filtros de relação e proveniência |
| `cg_shortest_path` | Caminho A→B (BFS dirigido) |

Hints: consultas com `readOnlyHint`; generate é escrita (opt-in).
