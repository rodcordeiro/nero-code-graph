# Especificação técnica — chamadas explícitas à classe-base no extrator .NET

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
- Preserve schema v1, IDs canônicos e o contrato MCP. Incremente a versão de `dotnet-ast` para que o mecanismo de freshness sinalize documentos produzidos pela versão anterior. Os detalhes de proveniência e compatibilidade constam no [contexto do projeto](../../CONTEXT.md) e nas [garantias do grafo](../references/graph-reliability.md).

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
