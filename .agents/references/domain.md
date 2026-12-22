# Domain

Pack nero-core que materializa um **grafo estrutural de código** para agentes. Glossário: `CONTEXT.md`.

- Generate / manage / query via MCP próprio (`cg_*`).
- Nós `file` / `class` / `method`; arestas de import, chamada e topologia, cada uma com proveniência (ver [contracts.md](./contracts.md)).
- Storage no projeto e, opcionalmente, mirror no Knowledge Nero, sem poluir os `links:` operacionais.

## Fronteira do pack

| É | Não é |
| --- | --- |
| Pack complementar nero-core, fora do canônico; o Core não depende dele | Parte de `skills/nero/` |
| Grafo AST interno ao checkout | Knowledge operacional (decisões, regras, troubleshooting) |
| Dono de generate/manage/query | Substituto do MCP Nero Knowledge |

Sem tools `nero_*`, sem novos KnowledgeNodeTypes para File/Class/Call e sem servir o Graphify cru como produto.

## Decisões de produto fechadas

Os docs citam estas decisões pelo id. Reabra só com uma nova rodada de grill.

| ID | Decisão |
| --- | --- |
| Q1 | Artefato padrão: `.nero-code-graph/graph.json` no checkout |
| Q2 | Knowledge: Manifest + blob opaco opcional; este MCP é dono do I/O; sem `links:` AST |
| Q3 | Server `nero-code-graph`; tools `cg_*` |
| Q4 | Piloto: checkout TypeScript da Banky API |
| Q5 | `project_artifact` é o padrão; `knowledge_mirror` é opcional, com paridade de `EXTRACTED` |
| Q6 | Gate de CI = só hops `EXTRACTED`; `INFERRED` não bloqueia |
| Q7 | Extractor plugável por adapter; o contrato é o `GraphDocument` |
| Q8 | Artefato no `.gitignore` por padrão; commit só se o time do alvo quiser |
| Q9 | Mutations opt-in (`enableMutations`) e sempre com bound root na allowlist |
| Q10 | `Node.id` = kind + caminho relativo + símbolo, estável entre rebuilds |
| Q11 | Caminhos Windows: resolver o caminho final e falhar fechado se sair do bound root |
| Q12 | Descoberta/instalação do pack no nero-core: discussão futura (config manual do host por ora) |
| Q13 | Git do Knowledge Repo recebe **só o Manifest**; o blob opaco fica fora |

## Fora do escopo do produto

- Passe LLM sobre docs/mídia.
- PR blast-radius, communities e god nodes.
- HTTP/LAN e multi-tenant.
- Secret scanner de produto.
- Call-graph interprocedural perfeito.
