# 21: spec 004 fatia 3 — inicializador, atribuição composta e lambda tipada

**What to build:** membro de inicializador de objeto (`new T { P = x }`) conta como escrita de `T.P`; atribuição composta (`+=`, `??=` etc.) gera leitura e escrita; acesso dentro de lambda é atribuído ao método que a contém; o parâmetro da lambda herda o tipo do elemento quando a coleção receptora tem tipo genérico local conhecido (`List<Pagamento> xs; xs.Select(p => p.Bin)`), senão candidato ou sem aresta; `Property(p => p.X)` do EF conta como referência (leitura) à propriedade. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 3, 4, 10–12 e decisão "Lambdas".

**Blocked by:** 20.

**Status:** done

- [x] Fixture: inicializador de objeto, `+=` e `??=`, lambda sobre lista tipada (EXTRACTED) e sobre receptor sem tipo (no máximo AMBIGUOUS).
- [x] Testes no seam `CodeGraph` (preferir estender a fixture do 20). Não subir a versão. `npm test` e typecheck verdes.

**Notas da entrega:**
- Teste: novo caso em `tests/codegraph/dotnet-properties.test.ts` (seam `CodeGraph`): inicializador, `+=`, `??=`, `Select` sobre `List<T>` (EXTRACTED), `Select` sobre `dynamic` (AMBIGUOUS) e `builder.Property(e => e.X)` com `EntityTypeBuilder<T>` (leitura EXTRACTED). Versão não mudou (0.5.0).
- Código local ao bloco de propriedades do extrator: `initializerAt` (substitui `insideInitializer`, devolve o tipo criado), `elementType`, `AccessMode` (`read`/`write`/`readwrite`) e `lambdaElementType` dentro de `emitPropertyAccesses`.
- **Correção colateral:** `typedBindings` agora divide parâmetros por vírgula de nível zero; antes `List<A> a, B<C> b` virava um único tipo genérico e só o último parâmetro era ligado (afetava qualquer método com mais de um parâmetro genérico).
- `EF Property(p => p.X)` sai do mesmo mecanismo da lambda: o receptor `EntityTypeBuilder<T>` tem um argumento genérico só.
- **Hipótese:** "tipo do elemento" = único argumento genérico do tipo do receptor (`List<T>`, `IEnumerable<T>`, `IQueryable<T>`, `EntityTypeBuilder<T>`) ou `T[]`; com dois ou mais argumentos (`Dictionary<K,V>`) o parâmetro fica sem tipo (candidato).
- **Hipótese:** só receptor identificador (local, parâmetro, campo, `this.x` ou outro parâmetro de lambda com tipo inferido) tipa a lambda; receptor resultado de chamada (`xs.Where(...).Select(p => ...)`) e `modelBuilder.Entity<T>(b => ...)` (tipo vem do argumento genérico do método) ficam como receptor sem tipo.
- Limites: inicializador sem tipo explícito (`new() { }`, aninhado `P = { ... }`) não emite; `++`/`--` continuam como leitura apenas; `=` dentro do inicializador conta como escrita mesmo quando o tipo criado é externo (não emite, só segue a regra de tipo externo).
