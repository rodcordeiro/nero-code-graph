# 07: spec 002 fatia 4 — chamadas dentro de strings interpoladas

**What to build:** o preparo do texto C# preserva o código dos furos `{...}` das strings interpoladas (regular, verbatim, raw com um ou mais `$`), neutralizando só o texto literal e as chaves escapadas, com as mesmas posições do original. As chamadas dos furos viram `calls` comuns. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), histórias 29–34 e decisões "Strings interpoladas".

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] `$"..."`, `$@"..."`, `@$"..."` e `$"""..."""`/`$$"""..."""` geram `calls` para as chamadas dos furos, com evidência na linha real (também em multilinha).
- [ ] Formato (`{x:N2}`), alinhamento (`{x,10}`) e string aninhada no furo não atrapalham; `{{`/`}}` e o texto literal não geram chamadas; string comum continua sem chamadas.
- [ ] O literal continua fora do GraphDocument (teste de "não persiste literais" segue passando).
- [ ] Testes no seam `CodeGraph` com o extrator real. Não subir a versão. `npm test` e typecheck verdes.
