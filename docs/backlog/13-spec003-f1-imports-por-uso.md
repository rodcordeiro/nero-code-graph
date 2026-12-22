# 13: spec 003 fatia 1 — imports por uso de tipo

**What to build:** o extrator .NET para de emitir `imports` INFERRED por expansão de namespace e passa a ligar um arquivo só aos arquivos que declaram os tipos locais que ele usa: `EXTRACTED` com resolução única, `AMBIGUOUS` com mais de um candidato, nada para tipo externo, uso no próprio arquivo ou alias (bloqueado). Uma aresta por par de arquivos, com evidência na primeira linha de uso. O `stats`/bloco de qualidade ganha `namespaceImportsSkipped` e `unresolvedTypeUses` por motivo (`externalType`, `ambiguous`, `blockedByAlias`). Spec: [003](../specs/003.dotnet-atributos-e-imports-por-uso.md), histórias 1–8 e decisões "Contrato → Imports" e "Extrator .NET → Uso de tipo".

**Blocked by:** —

**Status:** done

- [x] Uma fixture cobre os usos da história 2 (parâmetro, retorno, propriedade, campo, variável, base, genérico, `new`, estático, `typeof`, `nameof`, cast, `is`/`as`, atributo), `using` sem uso (sem aresta), homônimo em dois namespaces (AMBIGUOUS), tipo externo, alias, uso no próprio arquivo e várias ocorrências (uma aresta só).
- [x] Reaproveita o índice de tipos e a busca por nome qualificado da hierarquia; o comportamento conservador (alias, vários namespaces por arquivo, diretivas condicionais) bloqueia a resolução.
- [x] Os indicadores aparecem no status. As expectativas atuais que dependem da expansão por namespace mudam com justificativa no commit.
- [x] Testes no seam `CodeGraph`. Não subir a versão (fica no 18). `npm test` e typecheck verdes.

## Notas da implementação

- Teste: `tests/codegraph/dotnet-type-use-imports.test.ts` (uma fixture; um tipo local por posição da história 2, para cada posição ser verificada isoladamente). A expectativa de imports `INFERRED` em `dotnet-resolution.test.ts` saiu: dependia da expansão por namespace e a cobertura de imports agora está no teste novo.
- `namespaceImportsSkipped` = total de pares arquivo → arquivo que a expansão antiga emitiria (todos deixaram de ser emitidos), não a diferença para os imports novos.
- **Desvio aceito:** os bloqueios conservadores além do alias (vários namespaces no arquivo, diretivas condicionais, candidato em arquivo fora do layout suportado) contam no motivo extra `blockedConservatively` (code review); `blockedByAlias` fica só para alias — a spec só previa três motivos.
- **Hipótese:** contadores são por ocorrência e aproximados. A coleta é sintática (ADR-0001): parâmetros de tipo genérico (`T`) e propriedades com inicial maiúscula usadas como receptor (`Prop.Count`) contam como `externalType`; uso que resolve para o próprio arquivo não conta. Palavras-chave (`string`, `object`, `var`) não contam como uso.
- **Hipótese:** com uso `AMBIGUOUS` e `EXTRACTED` para o mesmo par, vence `EXTRACTED`, com a evidência no primeiro uso certo.
- Fora do coletor: argumentos genéricos de chamada (`M<T>()`) e restrições `where T : X`.
