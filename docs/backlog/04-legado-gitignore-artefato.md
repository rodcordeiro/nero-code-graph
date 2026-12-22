# 04: ignorar o artefato do grafo no checkout do GrupoSonda.Legado

**What to build:** o checkout do GrupoSonda.Legado deixa de mostrar o artefato do grafo como mudança pendente, porque `.nero-code-graph/` entra no `.gitignore` dele. Esse é o padrão do pack (Q8): o artefato fica fora do git, a menos que o time do alvo queira versioná-lo.

Origem: acompanhamentos da triagem de confiabilidade (2026-11-12). A mudança é no repositório do Legado, não neste pack.

**Blocked by:** None (can start immediately). Exige autorização do time do Legado.

**Status:** ready-for-human — mudança em outro repositório, que depende da decisão do time de versionar ou não o artefato.

- [ ] O time do Legado decidiu: ignorar o artefato (padrão) ou versioná-lo.
- [ ] Se ignorar: `.nero-code-graph/` está no `.gitignore` do Legado, e `git status` fica limpo depois de `cg_generate_graph`.
- [ ] Se versionar: adotar a regra de fim de linha no `.gitattributes` para o arquivo do grafo, já documentada no README do pack (seção "Artefato no checkout analisado"), que também traz a linha do `.gitignore` para o caso padrão.
