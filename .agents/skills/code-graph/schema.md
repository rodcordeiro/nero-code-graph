# GraphDocument: formato

Referência de [SKILL.md](SKILL.md). Descreve o `schemaVersion` 2; documentos v1 têm o mesmo formato sem `property`, `table`, `column`, `reads`, `writes` e `maps_to`.

## Topo do documento

| Campo | Significado |
| --- | --- |
| `schemaVersion` | `1` ou `2` |
| `target.repoKey` / `target.rootLabel` | identidade lógica do repositório (nunca caminho absoluto) |
| `builtAt` | ISO-8601 da geração |
| `gitCommit` | HEAD no momento da geração, quando informado |
| `sourceFingerprint` | hash das fontes indexadas; muda quando qualquer fonte muda |
| `extractorId` / `extractorVersion` | `dotnet-ast`, `typescript-ast` ou `php-ast` (+ versão). `fake` = fixture de teste |
| `nodes[]` / `edges[]` | o grafo |
| `stats` | contagens e indicadores de qualidade (abaixo) |

O arquivo é JSON indentado: `grep` por um id encontra o nó e as arestas que o citam.

## Nós

Todo nó tem `id`, `kind`, `name` e `location { file, line, endLine? }` (arquivo relativo à raiz, com `/`). O `id` é estável entre gerações enquanto o símbolo não muda de nome nem de arquivo.

| `kind` | Id | Campos opcionais |
| --- | --- | --- |
| `file` | `file:<caminho>#<nome do arquivo>` | `language` |
| `class` | `class:<caminho>#<Tipo>`; inclui interface, record e struct (enum não vira nó) | `attributes`, `testCode` |
| `method` | `method:<caminho>#<Nome>`; inclui funções de topo (TS/PHP) | `attributes`, `testCode` |
| `property` | `property:<caminho>#<Classe>.<Propriedade>` | `declaredType` (`List<Item>`, `int?`) |
| `table` | `table:<NOME>`, sem caminho, em maiúsculas, sem owner | `owner`, `objectType` (`table` \| `view`) |
| `column` | `column:<TABELA>.<COLUNA>` | — |

- **Colisão de ids de método:** o id não leva a classe, então sobrecargas e homônimos de classes diferentes no mesmo arquivo viram um nó só. No TypeScript, a sobrecarga é uma declaração só e não torna o nó ambíguo; interface e classe homônimas no mesmo arquivo colapsam. Propriedades levam a classe e não colapsam.
- **Tabelas de owners diferentes** com o mesmo nome também viram um nó só. `location` de tabela e coluna aponta a primeira evidência no código.
- Lambdas, delegates e funções locais não viram nós: as chamadas delas pertencem ao método que as contém. Campos (fields) não viram nós.

### `attributes` (C#)

`attributes: { name, originalName, arguments: { name?, kind, value? }[] }[]`, só em `class` e `method`.

- `name` vem normalizado: sem namespace, `global::` e sufixo `Attribute` (`HttpGet`, `Authorize`). `originalName` é o texto escrito.
- `kind` ∈ `string`, `number`, `boolean`, `nameof`, `typeof`, `expression`. `expression` não traz `value`.
- Um método guarda só os próprios atributos. Para saber o que vale numa action (rota base, `[Authorize]`), leia também o nó da classe.

### `testCode`

`testCode: true` em `class`/`method` de código de teste (o `.csproj` mais próximo referencia xUnit, NUnit ou MSTest, ou o arquivo tem método com atributo de teste). Ausente = produção ou não medido.

## Arestas

Toda aresta tem `from`, `to`, `kind`, `provenance` e, em geral, `evidence { file, line }`: a linha onde a relação aparece no código.

| `kind` | De → para | Proveniência típica |
| --- | --- | --- |
| `contains` | arquivo → classe; classe → propriedade; tabela → coluna | `EXTRACTED` (tabela → coluna: `INFERRED`) |
| `method` | classe → método declarado nela | `EXTRACTED` |
| `calls` | método → método chamado | `EXTRACTED` com receptor e alvo resolvidos; `AMBIGUOUS` com homônimos candidatos |
| `imports` | arquivo → arquivo. C#: o arquivo usa um tipo declarado no outro (um `using` sem uso não gera aresta). TS/PHP: import/include | `EXTRACTED`; `AMBIGUOUS` com homônimo em dois namespaces |
| `inherits` | herdeiro → base local; interface → interface estendida (C#, TS) | `EXTRACTED`; `AMBIGUOUS` se o id da base colapsa |
| `implements` | classe → interface local (C#, TS) | idem |
| `dispatches` | método de interface → implementação; chamador → `Handle` (TS: `execute`/`handle`) do handler do request que ele envia; método que passa um method group → método referenciado (C#, TS) | **nunca `EXTRACTED`**: `INFERRED` com um alvo, `AMBIGUOUS` com vários |
| `reads` / `writes` | método → propriedade, tabela ou coluna (C#) | propriedade: `EXTRACTED` com receptor tipado; SQL do Dapper: sempre `INFERRED` |
| `maps_to` | classe → tabela; propriedade → coluna (C#) | EF Core (`ToTable`, `HasColumnName` com literal): `EXTRACTED`; alias de coluna no SQL: `INFERRED` |
| `imports_from` | reservado; nenhum extrator atual emite | — |

- **Uma aresta por ponto de uso:** duas chamadas ao mesmo alvo em linhas diferentes são duas arestas com o mesmo `from`/`to`. Conte pares distintos quando a pergunta é "quantos chamadores".
- A atribuição composta (`x.Total += 1`) gera `reads` e `writes`. O lado esquerdo de atribuição e o membro de inicializador de objeto são `writes`; o resto é `reads`.
- `dispatches` não reflete o registro no container de DI: uma interface com duas implementações locais aponta para as duas.

### Cobertura por extrator

| Extrator | Emite |
| --- | --- |
| `dotnet-ast` | todos os tipos acima, atributos, `testCode` e `stats` de qualidade |
| `typescript-ast` (≥ 0.3.0) | `file`, `class`, `method`; `contains`, `method`, `imports`, `calls`, `inherits`, `implements`, `dispatches`; parte do `stats` de qualidade |
| `php-ast` | `file`, `class`, `method`; `contains`, `method`, `imports`, `calls` |

`dotnet-ast` e `php-ast` são varreduras sintáticas, não compiladores. Ficam sem resolução: aliases (`using X = ...`), extension methods, cadeias (`F(x).M()`, `?.`), delegates guardados em variável, `partial` espalhado em vários arquivos e mais de um namespace por arquivo.

O `typescript-ast` resolve pelo checker do compilador, com o `tsconfig.json` da raiz (aliases inclusos; `references` e tsconfig aninhados não). Não viram nós: membros com nome string ou computado, funções dentro de `namespace` e métodos de objeto literal. Chamadas em construtor e no nível do módulo não têm origem, e por isso não geram aresta.

## `stats`

`nodeCount` e `edgeCount` sempre existem. O `dotnet-ast` preenche todos os demais; o `typescript-ast` ≥ 0.3.0, os cinco primeiros da tabela. Ausente = não medido. Leia-os antes de afirmar ausência.

| Campo | Quando consultar |
| --- | --- |
| `unresolvedCalls.{externalType, untypedReceiver, noLocalCandidate, discardedIncompatible}` | "ninguém chama X": chamadas sem aresta. `externalType` alto é normal (APIs do framework); `untypedReceiver` alto significa chamadores locais possivelmente não ligados |
| `methodsWithoutCalls.{entrypoint, interfaceMemberWithoutCallers, implementationWithoutInbound, unexplained}` | código morto. Cada motivo tem `count` e até 10 `sampleIds`. Só `unexplained` é candidato, e mesmo esse não é provado |
| `interfaceMethodsWithoutImplementation` | portas cuja implementação está fora do checkout |
| `dispatchLinks` | quanto do grafo depende de ligações candidatas |
| `unresolvedBases` | heranças que não resolveram (base externa ou fora do layout suportado) |
| `unresolvedTypeUses.{externalType, ambiguous, blockedByAlias, blockedConservatively}` | "quem importa X" incompleto |
| `unresolvedPropertyAccesses.{untypedReceiver, externalType, noLocalCandidate}` | acessos a propriedade sem `reads`/`writes` |
| `unparsedSql.{dynamic, unsupportedStatement, parseError}` | SQL do Dapper sem aresta (montado em tempo de execução, procedure, DDL) |
| `productionMethodsWithoutTestPath` (`count`, `depth`, `sampleIds`) | métodos de produção que nenhum teste alcança por `calls`/`dispatches` em `depth` saltos. Alcance estrutural, não cobertura |
