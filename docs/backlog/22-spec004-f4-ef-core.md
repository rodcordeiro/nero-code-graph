# 22: spec 004 fatia 4 — EF Core maps_to

**What to build:** configuração de entidade reconhecida pela base `IEntityTypeConfiguration<T>` ou por uma base local que a encapsule (`BaseMap<T>`), com a entidade pelo argumento genérico. `ToTable("TABELA"[, "OWNER"])` gera `maps_to` classe→`table` e `Property(p => p.X).HasColumnName("COL")` gera `maps_to` propriedade→`column` (e `contains` tabela→coluna). `EXTRACTED` quando entidade e propriedade resolvem para um único tipo local e o nome vem de literal (ou constante local resolvida até literal); `HasColumnType` literal vira atributo opcional da coluna; propriedade sem `HasColumnName` não ganha coluna. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 22–26 e decisão "EF Core".

**Blocked by:** 20 (nós property).

**Status:** done

- [x] Fixture: `ToTable` com e sem owner; `HasColumnName` literal e por constante; base local encapsulando `IEntityTypeConfiguration<T>`; propriedade sem `HasColumnName` (sem coluna).
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas de implementação

- Varredura em `src/extractors/dotnet/ef-core.ts` (`extractEfCoreMappings`), ligada ao extrator depois do Dapper, com resolvedores do índice de tipos/propriedades (`hierarchy.lookup`, `baseOf`, `properties.byOwner`). Testada só pelo seam `CodeGraph` em `tests/codegraph/dotnet-ef-core.test.ts`. Versão não alterada.
- Reuso de `dapper-sql.ts`: `argumentSpans`, `literalValue`, `constantField`, `matching` e `lineAt` passaram a ser exportados (sem mudança de comportamento); ids de tabela/coluna por `makeNodeId` (maiúsculas, sem owner), como no Dapper.
- Contrato: atributo opcional `columnType` em nó `column` (literal de `HasColumnType`).
- Base local: segue a lista de bases até `IEntityTypeConfiguration<T>` em qualquer profundidade, substituindo o parâmetro de tipo da base pelo argumento genérico da derivada (`ClienteMap : BaseMap<Cliente>`). A própria `BaseMap<T>` não gera nada (`T` não resolve para tipo local).
- `ToTable` aceita argumentos posicionais e nomeados (`name:`, `schema:`); o segundo argumento vira `owner`. Evidência: linha da chamada `ToTable`/`Property` na configuração.
- Todas as arestas emitidas são `EXTRACTED`: entidade e propriedade só passam se resolvem para um único tipo local (propriedade na entidade ou nas bases locais) e o nome vem de literal ou de `const`/`static readonly string` resolvida até literal; qualquer outra coisa não gera aresta (sem `AMBIGUOUS`/`INFERRED` nesta fatia).
- `contains` tabela → coluna é `EXTRACTED`; quando o SQL do Dapper já criou o mesmo par como `INFERRED`, a aresta inferida é substituída. Owner e `columnType` são preenchidos no nó já existente quando ausentes.
- **Hipótese:** sem `ToTable` na configuração, nenhuma coluna é criada (o nome da tabela por convenção do EF não é inferido, coerente com a história 26).
- **Hipótese:** só a forma lambda `Property(p => p.X)` é lida; `Property<T>("Nome")`, `OwnsOne`/`OwnsMany`, `HasKey`, `HasIndex` e mapeamentos dentro de `OnModelCreating` (`modelBuilder.Entity<T>(...)`) ficam fora.
- **Hipótese:** com vários `ToTable` na mesma configuração, todos geram `maps_to` da entidade, mas as colunas ficam na primeira tabela.
