# 14: spec 003 fatia 2 — atributos no nó e filtros por atributo

**What to build:** nós `class` e `method` .NET ganham o campo opcional `attributes: { name, originalName, arguments }[]` (nome sem namespace e sem sufixo `Attribute`; argumentos posicionais e nomeados com valor só quando literal — string, número, booleano, `nameof`, `typeof` — e marca de expressão quando não). Os atributos da classe ficam distinguíveis dos do método. Um atributo de tipo local gera a aresta de uso (se o 13 já estiver na base; senão registre no ticket). `cg_query_graph` e `cg_get_neighbors` ganham filtro por atributo com presença, ausência e argumento nomeado opcional; sem filtro, o comportamento é o atual. Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 9–16 e 23, decisões "Contrato" e "CodeGraph e host MCP".

**Blocked by:** —

**Status:** done

- [x] Fixture: controller com `[Route]` e `[GrupoSondaAuthorize]`, action com `[HttpGet]` e `[SwaggerOperation(Summary = "...", Description = "...")]`, action sem `[SwaggerOperation]`, método com `[Task]`, atributo local com `typeof`/`nameof`, argumento não literal, várias listas de atributos.
- [x] O filtro de ausência de `[SwaggerOperation]` devolve só a action sem ele; o filtro por `[Task]` devolve o método com task.
- [x] Campos opcionais: o golden mínimo e o `schemaVersion` 1 continuam válidos. Os testes do host cobrem os filtros novos no schema das tools.
- [x] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.

## Notas da implementação

- **Aresta de uso do atributo local: não feita.** O ticket 13 (imports por uso) não estava na base `feat/spec-003-atributos-imports` (tip `bb34248`). O atributo local (`[AuditadoAttribute(...)]`) já aparece no nó; a aresta `imports` para o arquivo do atributo entra com o coletor de uso de tipo do 13.
- **Formato:** `attributes: { name, originalName, arguments: { name?, kind, value? }[] }[]`, com `kind` em `string | number | boolean | nameof | typeof | expression`. `originalName` é o nome como escrito (com namespace, sem espaços). `nameof`/`typeof` guardam o operando como escrito. `expression` vem sem `value`.
- **Classe × método:** cada nó guarda só os próprios atributos; o método nunca herda os da classe. Para saber o que vale para a action, o agente lê também o nó da classe.
- **Filtro:** `attributeFilter: { name, present?, argument? }[]`, com todas as condições valendo juntas (AND). O nome é normalizado como no nó (`SwaggerOperationAttribute` = `SwaggerOperation`). Só nós `class`/`method` satisfazem o filtro, inclusive a ausência. Em `cg_get_neighbors`, o filtro vale para o nó vizinho. Em `cg_query_graph`, vale para os nós casados, e os hops seguem os casados filtrados. O filtro entra no escopo do cursor.
- **Hipótese:** ids colapsados (overloads e `partial`) recebem a união dos atributos das declarações. Uma action sobrecarregada conta como "tem `[SwaggerOperation]`" se qualquer overload tiver o atributo.
- **Hipótese:** literais de string considerados são regular e verbatim (`@"..."`). Interpolada, raw (`"""`), char e `null` viram `expression`.
- Listas com alvo explícito diferente de `method:`/`type:` (`[return: ...]`, `[assembly: ...]`) são ignoradas.
- Versão do extrator mantida em `0.3.0`, como pedido.
