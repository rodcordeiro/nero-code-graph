---
status: implementado
origem: docs/backlog/dotnet-chamadas-herdadas.md (removido após a promoção; histórico no git)
entrega: PR #20 (commit 2fc7b53, 2026-12-01)
validado-em: 2026-12-22
---

# Especificação técnica — chamadas explícitas à classe-base no extrator .NET

> **Status: implementado.** Entregue no PR #20 (`2fc7b53`). A seção [Rastreabilidade](#rastreabilidade) liga cada critério à evidência no código e nos testes.

## Problema e solução

O extrator .NET procura candidatos a `base.M(...)` pelo nome do método. Assim, uma consulta de chamadas pode incluir membros de tipos sem parentesco. A primeira entrega resolve chamadas explícitas de instância a partir da classe-base direta, limita os candidatos à hierarquia local conhecida e confirma somente o alvo estático demonstrável.

## Histórias de usuário

1. Como agente que consulta o grafo, quero encontrar o método chamado por `base.M(...)`, para rastrear a implementação acionada.
2. Como agente que investiga uma chamada com sobrecargas, quero ver os alvos plausíveis com a incerteza explícita, para avaliar cada candidato com a proveniência correta.
3. Como mantenedor de um checkout com classes-base externas, quero que a consulta descarte homônimos sem relação comprovada, para evitar impacto atribuído ao código errado.
4. Como operador do grafo, quero que artefatos anteriores fiquem desatualizados após a mudança do extrator, para saber quando reconstruí-los.

## Decisões de implementação

- Na primeira passagem do [extrator .NET](../../src/extractors/dotnet-ast-extractor.ts), capture a referência à classe-base da declaração e indexe tipos e métodos uma vez por extração. Resolva a base no contexto da classe que a declara, considerando namespace, imports suportados e nomes qualificados. Use a identidade resolvida no percurso. Interfaces ficam fora da cadeia. Preserve a extração de classes sem base e de records sem corpo.
- No ramo de receptor `base`, comece pela base direta e consulte seus ancestrais. Em cada passo, exija uma referência de classe verificável. Pare em ciclos, tipos externos ou identidades não resolvidas. Considere visibilidade, compatibilidade da assinatura, ocultação e sobrescrita. `base` desativa o despacho virtual. [Especificação de C#](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/language-specification/classes)
- Use as regras da tabela para produzir arestas `calls`. Preserve `evidence.file` e `evidence.line` do ponto de chamada. O resolvedor compartilhado só pode usar o retorno para inferência quando a aresta da chamada puder ser confirmada, inclusive quanto à unicidade dos IDs.
- Preserve schema v1, IDs canônicos e o contrato MCP. Incremente a versão de `dotnet-ast` para que o mecanismo de freshness sinalize documentos produzidos pela versão anterior. Os detalhes de proveniência e compatibilidade constam no [contexto do projeto](../../CONTEXT.md) e nas [garantias do grafo](../../.agents/references/contracts.md#proveniência--garantias-do-grafo).

| Condição | Resultado observável |
| --- | --- |
| A resolução estática identifica um único método acessível e aplicável, com IDs únicos no chamador e no alvo | Uma aresta `EXTRACTED` para o membro da hierarquia base |
| Há membros plausíveis na cadeia verificada, mas sobrecarga, ocultação, hierarquia incompleta ou colisão de ID impede a confirmação | Arestas `AMBIGUOUS` somente para esses candidatos, com a deduplicação existente |
| A base direta não é verificável ou a cadeia conhecida não oferece candidato plausível | Nenhuma aresta para a chamada |

Um único método de mesmo nome não basta para confirmar a chamada. Quando o extrator não puder comprovar as regras de seleção para uma construção, aplique o resultado conservador da tabela. Tipos sem parentesco e membros comprovadamente inacessíveis ficam fora dos candidatos.

## Critérios de aceite e testes

Use o [seam público de CodeGraph](../../tests/codegraph/dotnet-resolution.test.ts). Reconstrua o grafo com o extrator real, consulte as chamadas e verifique destino, proveniência e evidência.

| Cenário | Resultado esperado |
| --- | --- |
| Método acessível confirmado na base direta ou em ancestral local | Aresta `EXTRACTED` com arquivo e linha da invocação |
| A classe chamadora sobrescreve o método | `base.M(...)` aponta para o membro aplicável da hierarquia base |
| Há sobrecargas em níveis distintos ou ocultação com `new` | Confirmação só quando assinatura e regras de seleção identificam o alvo. Candidatos plausíveis inconclusivos ficam `AMBIGUOUS` |
| Há homônimos sem parentesco, membro privado inacessível, base externa ou interface na declaração | Nenhuma aresta para esses membros |
| Existe colisão de ID, ciclo ou trecho não resolvido na cadeia | A extração termina, sem confirmações baseadas em identidade ou seleção inconclusiva |
| O retorno de uma chamada ambígua alimenta uma variável usada em outra chamada | A ambiguidade não produz uma confirmação de tipo para essa variável |
| O documento usa a versão anterior de `dotnet-ast` | Freshness sinaliza o documento até o rebuild |

Rode `npm test` e o typecheck. Em um checkout C# representativo, compare o grafo antes e depois de `cg_generate_graph` usando o mesmo commit e condições equivalentes. Registre confirmações adicionadas, candidatos removidos e tempo de rebuild. Investigue mudanças fora de `base.M(...)`, incluindo efeitos indiretos da inferência de retorno.

## Fora do escopo

- Suporte a herança na resolução de `M()`, `this.M()` e chamadas em receptores tipados.
- Resolução de classes-base via assemblies externos, métodos herdados de interfaces, construtores `base(...)` e despacho virtual em runtime.
- Alterações de schema, IDs ou API pública do MCP.

## Rastreabilidade

Validação feita em 2026-12-22 sobre `main` (`b7d5891`).

| Item da spec | Evidência |
| --- | --- |
| Captura da base na declaração; records sem corpo preservados | `extractClasses` em [dotnet-ast-extractor.ts](../../src/extractors/dotnet-ast-extractor.ts) (campo `base`). Teste "does not assign a following class body to a bodyless positional record" |
| Índice único de tipos/métodos; resolução por namespace, `using` e `global::`; interface fora da cadeia | `indexHierarchy` (`lookup`, `baseOf`) |
| Percurso pela base direta e pelos ancestrais; parada em ciclo, tipo externo ou identidade não resolvida; visibilidade, assinatura e ocultação | `resolveBaseCall` + `applicability` + `blockers` |
| Base direta/ancestral confirmada; sobrescrita na chamadora; privado inacessível | Teste "resolves explicit base calls only within the verified class hierarchy" |
| Sobrecargas ambíguas não confirmam o tipo do retorno | Teste "keeps uncertain overload returns from confirming a receiver" |
| Interface, base externa e ciclo | Teste "stops at interfaces, unresolved bases and cycles" |
| Ocultação com `new` e retorno no namespace do chamador | Teste "does not confirm a hidden method or resolve a return type in the caller's namespace" |
| Colisão de ID | Teste "does not confirm a collapsed caller ID or a local function shadowing a member" |
| Bump de `dotnet-ast` (`0.1.1` → `0.1.2`) e freshness | `version = "0.1.2"` no extrator. Os testes de versão em `tests/extractors`, `tests/mcp/host` e `tests/mcp/resolve-extractor` foram atualizados. Freshness por versão está coberto de forma genérica em [freshness.test.ts](../../tests/codegraph/freshness.test.ts) |
| `npm test` e typecheck | `vitest`: 14 arquivos e 83 testes verdes. `tsc --noEmit`: exit 0 |

### Pendências e observações

- **Sem evidência registrada:** a comparação antes/depois em um checkout C# representativo (confirmações adicionadas, candidatos removidos e tempo de rebuild) não está documentada no repositório. *Hipótese:* foi feita fora do repo ou não foi feita. Registre o resultado aqui quando houver.
- **Teste intermitente fora do escopo:** em uma das execuções, `freshness.test.ts` › "V5: rebuild after new caller updates fingerprint and neighbors" (extrator TypeScript) falhou e depois passou. A falha não tem relação com o extrator .NET.
