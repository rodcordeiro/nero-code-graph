# 22: spec 004 fatia 4 — EF Core maps_to

**What to build:** configuração de entidade reconhecida pela base `IEntityTypeConfiguration<T>` ou por uma base local que a encapsule (`BaseMap<T>`), com a entidade pelo argumento genérico. `ToTable("TABELA"[, "OWNER"])` gera `maps_to` classe→`table` e `Property(p => p.X).HasColumnName("COL")` gera `maps_to` propriedade→`column` (e `contains` tabela→coluna). `EXTRACTED` quando entidade e propriedade resolvem para um único tipo local e o nome vem de literal (ou constante local resolvida até literal); `HasColumnType` literal vira atributo opcional da coluna; propriedade sem `HasColumnName` não ganha coluna. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 22–26 e decisão "EF Core".

**Blocked by:** 20 (nós property).

**Status:** ready-for-agent

- [ ] Fixture: `ToTable` com e sem owner; `HasColumnName` literal e por constante; base local encapsulando `IEntityTypeConfiguration<T>`; propriedade sem `HasColumnName` (sem coluna).
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
