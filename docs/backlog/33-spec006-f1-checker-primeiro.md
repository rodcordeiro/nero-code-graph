# 33: spec 006 fatia 1 — resolução pelo checker primeiro

**What to build:** o símbolo resolvido pelo checker (seguindo aliases de import e reexportação) decide o alvo; a alcançabilidade por import só monta candidatos quando o checker não resolve. Alvo resolvido fora do checkout não gera aresta. O método corrente vira pilha (classe ou função aninhada não apaga o método externo); construtor, inicializador de campo que não é função e bloco `static` ficam sem chamador. Extrair para `src/extractors/typescript/` o que as próximas fatias vão tocar em paralelo (nós, imports, chamadas), sem mudar comportamento nessa extração. Criar a suíte de paridade C#/TypeScript com os cenários já suportados e os demais marcados como pendentes. `typescript-ast` sobe para 0.3.0. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 7, 8, 15–25 e 42, decisões "Resolução pelo checker primeiro" e "Atribuição de chamadas".

**Decisão (hipótese a confirmar):** uma única versão 0.3.0 para todas as fatias, porque elas chegam juntas à main e nenhuma versão intermediária é publicada. A spec pede incremento por fatia publicada.

**Blocked by:** —

**Status:** ready-for-agent

- [ ] `this.m()`, barrel, template literal, retorno tipado, `await` e `new T().m()` no mesmo arquivo saem `EXTRACTED`.
- [ ] Receptor `any`: só `AMBIGUOUS` alcançável por import; `.d.ts` de pacote: sem aresta; id colapsado no chamador ou no alvo: nunca `EXTRACTED`.
- [ ] Classe dentro de método não corta as chamadas seguintes do método externo.
- [ ] Testes no seam `CodeGraph`; os testes TypeScript existentes passam sem mudar expectativas.
- [ ] `npm test` e typecheck verdes.
