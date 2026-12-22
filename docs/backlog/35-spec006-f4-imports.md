# 35: spec 006 fatia 4 — tsconfig, alias e reexportação

**What to build:** montar o programa com o tsconfig do bound root (`paths`, `baseUrl`, `module`/`moduleResolution`), lendo só dentro do root e da lib padrão; `extends` para fora é ignorado. Specifier não relativo é resolvido pelo compilador, e só alvo dentro do root gera `imports` `EXTRACTED`. `export ... from` e `export * from` geram `imports` do barrel. O fingerprint inclui os tsconfig lidos, para que mudar `paths` deixe o artefato stale. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 10–14, decisão "Imports".

**Blocked by:** 33.

**Status:** ready-for-agent

- [ ] Alias, barrel e `import type` geram `imports`; pacote externo não gera.
- [ ] Chamada por alias sai `EXTRACTED`.
- [ ] `extends` fora do root não é lido; tsconfig ausente ou inválido cai nas opções atuais.
- [ ] Mudar o tsconfig deixa o grafo stale.
- [ ] `npm test` e typecheck verdes.
