# Security

## Requisitos

1. **Allowlist + realpath** do root: falhar fechado, e um junction/symlink cujo caminho final sai do bound root é rejeitado (Q11).
2. **Artefato primário no checkout bound.** Nada sob o KnowledgeRoot sem o contrato de mirror (Manifest no git do KR, blob fora — Q13).
3. **Sem string literals nem corpo de código** nos nós: só spans e nomes simbólicos. A redação de padrões de segredo antes do write é defesa em profundidade.
4. **Mutations opt-in**; consultas read-only.
5. **Envelope de confiança** em toda consulta (`repoKey`, fingerprint/`gitCommit`, `stale`, `contentHash`, `backend`).
6. **Só caminhos relativos** no artefato.
7. **Só stdio**: sem listener TCP, sem clone remoto, sem multimodal.
8. **`.nero-code-graph/` no `.gitignore`** por padrão (Q8).

## ACs (checklist)

- Rebuild fora da allowlist → erro de segurança, zero leituras.
- Junction/symlink que escapa do bound root → rejeitado.
- Fixture com Bearer/connection string → valor ausente no JSON.
- HEAD ≠ indexado + strict → consulta sem `allowStale` falha.
- Mutations off → rebuild Forbidden/ausente.
