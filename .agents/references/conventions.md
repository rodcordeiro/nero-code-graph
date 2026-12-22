# Conventions

1. Testar comportamento pelo seam `CodeGraph`. Um bom teste vê o que o agente vê: nós/arestas, proveniência, `file:line`, `stale` e erros tipados. Detalhes do extrator ficam de fora.
2. Normalizar tudo para `GraphDocument`; JSON de engine externa (Graphify) nunca é canônico.
3. Não registrar arestas AST com writers Nero (`nero_link_knowledge` etc.).
4. Aceite: hops `EXTRACTED` contra o golden; `INFERRED` tipado, mas não bloqueante (Q6). O oracle nunca é prosa de LLM nem relatório gerado.
5. Specs com status em `docs/specs/`; decisões em `docs/ADRs/`; tickets em GitHub Issues.

## Cenários de aceite

| ID | Pergunta | Pass |
| --- | --- | --- |
| V1 | Quem chama o método X? | callers + `file:line` + `EXTRACTED` ⊆ golden |
| V2 | Quem importa o tipo Y? | arquivos + relação `imports` |
| V3 | Caminho A→B | hops tipados + proveniência |
| V4 | Detalhe do nó Z | kind + definição + id estável |
| V5 | Rebuild após um novo caller | status atualiza; o novo caller aparece |
