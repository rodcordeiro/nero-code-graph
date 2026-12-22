---
status: accepted
data: 2026-12-22
---

# Extração .NET sintática, sem Roslyn

O extrator `dotnet-ast` continua sendo um leitor sintático em Node, baseado em mascaramento de literais e expressões regulares. Ele não usa o `SemanticModel` do Roslyn. As lacunas de cobertura encontradas nos checkouts reais (hierarquia, interface → implementação, dispatch de request, chamadas indiretas) são tratadas com regras sintáticas conservadoras, e o que não pode ser provado fica `INFERRED`, `AMBIGUOUS` ou sem aresta. O Roslyn resolveria tipos de verdade, mas exigiria runtime .NET e `dotnet restore` do projeto analisado, deixaria o rebuild mais lento e acrescentaria um processo auxiliar ao pack Node.

## Opções consideradas

| Opção | Custo | Por que não agora |
| --- | --- | --- |
| Regras sintáticas no extrator atual (escolhida) | Baixo | Continua heurística; os limites ficam documentados nas garantias do grafo |
| Roslyn em processo .NET auxiliar | Alto | Dependência de runtime e restore no checkout; rebuild mais lento; dois runtimes no pack |

## Consequências

- **Proveniência:** a confiança de cada aresta vem da proveniência, não de um compilador. Quem precisa de certeza filtra `EXTRACTED`.
- **Gatilho para reabrir:** reavaliar o Roslyn se, depois da spec de abstrações e chamadas indiretas, a taxa de `calls` `AMBIGUOUS` do bloco de qualidade continuar alta num checkout real. No GrupoSonda.Cupom, ela estava em 155 de 835 `calls`.
