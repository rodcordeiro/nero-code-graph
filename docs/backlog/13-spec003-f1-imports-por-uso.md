# 13: spec 003 fatia 1 — imports por uso de tipo

**What to build:** o extrator .NET para de emitir `imports` INFERRED por expansão de namespace e passa a ligar um arquivo só aos arquivos que declaram os tipos locais que ele usa: `EXTRACTED` com resolução única, `AMBIGUOUS` com mais de um candidato, nada para tipo externo, uso no próprio arquivo ou alias (bloqueado). Uma aresta por par de arquivos, com evidência na primeira linha de uso. O `stats`/bloco de qualidade ganha `namespaceImportsSkipped` e `unresolvedTypeUses` por motivo (`externalType`, `ambiguous`, `blockedByAlias`). Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 1–8 e decisões "Contrato → Imports" e "Extrator .NET → Uso de tipo".

**Blocked by:** —

**Status:** ready-for-agent

- [ ] Uma fixture cobre os usos da história 2 (parâmetro, retorno, propriedade, campo, variável, base, genérico, `new`, estático, `typeof`, `nameof`, cast, `is`/`as`, atributo), `using` sem uso (sem aresta), homônimo em dois namespaces (AMBIGUOUS), tipo externo, alias, uso no próprio arquivo e várias ocorrências (uma aresta só).
- [ ] Reaproveita o índice de tipos e a busca por nome qualificado da hierarquia; o comportamento conservador (alias, vários namespaces por arquivo, diretivas condicionais) bloqueia a resolução.
- [ ] Os indicadores aparecem no status. As expectativas atuais que dependem da expansão por namespace mudam com justificativa no commit.
- [ ] Testes no seam `CodeGraph`. Não subir a versão (fica no 18). `npm test` e typecheck verdes.
