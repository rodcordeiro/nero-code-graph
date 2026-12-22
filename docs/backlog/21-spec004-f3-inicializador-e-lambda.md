# 21: spec 004 fatia 3 — inicializador, atribuição composta e lambda tipada

**What to build:** membro de inicializador de objeto (`new T { P = x }`) conta como escrita de `T.P`; atribuição composta (`+=`, `??=` etc.) gera leitura e escrita; acesso dentro de lambda é atribuído ao método que a contém; o parâmetro da lambda herda o tipo do elemento quando a coleção receptora tem tipo genérico local conhecido (`List<Pagamento> xs; xs.Select(p => p.Bin)`), senão candidato ou sem aresta; `Property(p => p.X)` do EF conta como referência (leitura) à propriedade. Spec: [004](../specs/004.dotnet-dados-propriedades-e-persistencia.md), histórias 3, 4, 10–12 e decisão "Lambdas".

**Blocked by:** 20.

**Status:** ready-for-agent

- [ ] Fixture: inicializador de objeto, `+=` e `??=`, lambda sobre lista tipada (EXTRACTED) e sobre receptor sem tipo (no máximo AMBIGUOUS).
- [ ] Testes no seam `CodeGraph` (preferir estender a fixture do 20). Não subir a versão. `npm test` e typecheck verdes.
