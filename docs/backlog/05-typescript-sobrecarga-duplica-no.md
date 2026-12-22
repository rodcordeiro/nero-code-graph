# 05: typescript-ast — método sobrecarregado gera nós repetidos com o mesmo id

**What to build:** um método TypeScript com sobrecarga (várias assinaturas + uma implementação) passa a aparecer no grafo como **um único nó**. Hoje cada assinatura vira um nó separado, todos com o mesmo id. O artefato fica com ids duplicados, o que quebra a garantia de "nenhum id duplicado" que o extrator .NET já cumpre. A colisão também faz toda chamada para esse método sair `AMBIGUOUS`, mesmo quando o alvo é claro.

Origem: sonda de 2026-12-22 contra `typescript-ast` 0.1.1. Uma classe com `local(): void;` + `local(x?: number): void {}` produziu duas vezes o nó do método `local`. É parte da fatia 1 da spec [typescript-paridade-dotnet](../specs/typescript-paridade-dotnet.md), entregue antes porque é um defeito de integridade do artefato.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Um método com N assinaturas + implementação gera exatamente um nó `method` e uma aresta `method` da classe, ancorados na linha da implementação.
- [ ] Um método só com assinaturas (classe abstrata ou declaração ambiente) gera um nó, ancorado na primeira assinatura.
- [ ] Nenhum documento gerado pelo extrator TypeScript tem dois nós com o mesmo id. Isso é verificado num teste que percorre o documento inteiro.
- [ ] Uma chamada com receptor tipado para um método sobrecarregado, sem outra colisão de id, sai `EXTRACTED`.
- [ ] Dois métodos homônimos de **classes diferentes** no mesmo arquivo continuam colapsando no mesmo id e saindo `AMBIGUOUS`. Isso é limite do id v1, e o ticket não o altera.
- [ ] A versão de `typescript-ast` é incrementada, e o freshness marca os artefatos antigos.
- [ ] Testado pelo seam público `CodeGraph` com o extrator real; os testes TypeScript existentes passam sem mudar expectativas; `npm test` e typecheck verdes.
