---
status: accepted
data: 2026-12-22
---

# `imports` no .NET passa a significar uso de tipo, sem expansão por namespace

A partir do `dotnet-ast` 0.4.0, a aresta `imports` de um arquivo C# vai só para os arquivos que declaram os **tipos locais que ele usa** (parâmetro, retorno, campo, base, genérico, `new`, receptor estático, `typeof`, `nameof`, cast, `is`/`as`, atributo). A relação mantém o nome e a direção (arquivo que usa → arquivo que declara). Sai `EXTRACTED` quando o nome resolve para um único tipo local e `AMBIGUOUS` quando resolve para mais de um, com uma aresta por par de arquivos e evidência na primeira linha de uso. A expansão por namespace (`using X;` → todos os arquivos de `X`, `INFERRED`) deixa de ser emitida. Isso reverte o "fora do escopo" da [spec 002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md): no GrupoSonda.Cupom, a expansão gerava 8536 arestas (cerca de 85% do grafo), e "quem importa X" devolvia dezenas de arquivos que nunca citam X.

## Opções consideradas

- **Manter a expansão e acrescentar uma relação nova (`uses`):** preserva o sinal antigo, mas mantém o ruído em `imports` e obriga todo consumidor e o `relationFilter` a aprender um `EdgeKind` novo.
- **Manter as duas em `imports`, distinguidas pela proveniência (`INFERRED` = namespace, `EXTRACTED` = uso):** quem não filtra continua recebendo o ruído, que é o caso comum.
- **Expor a expansão por namespace como consulta derivada:** fica como saída se aparecer um consumidor que dependa dela; não há nenhum conhecido hoje.

## Consequências

- **Mudança de comportamento para consumidores:** quem lia `imports` .NET como "arquivos do mesmo namespace importado" perde esse sinal. O `schemaVersion` continua 1, mas a versão do extrator sobe de 0.3.0 para 0.4.0, então os artefatos antigos aparecem stale até o rebuild. A notícia está no README e nas garantias (`.agents/references/contracts.md`).
- **`using` sem uso não gera aresta,** nem uso no próprio arquivo ou tipo externo. Aliases, arquivos com mais de um namespace e diretivas condicionais bloqueiam a resolução, como na hierarquia ([ADR-0001](0001-extracao-sintatica-sem-roslyn.md)).
- **O bloco de qualidade mede a troca:** `namespaceImportsSkipped` (pares que a expansão antiga emitiria) e `unresolvedTypeUses` por motivo (`externalType`, `ambiguous`, `blockedByAlias`, `blockedConservatively`). Os critérios de contagem são hipótese até a validação no GrupoSonda.Cupom.
- **TypeScript e PHP não mudam:** já resolvem `imports` por arquivo.
- **Reversível:** voltar a emitir a expansão exige só subir a versão do extrator e regenerar os artefatos.
