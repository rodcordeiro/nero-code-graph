# 39: spec 006 fatia 9 — method group

**What to build:** referência a método ou função local usada como valor (argumento, `.bind(...)`, atribuição a propriedade de callback) gera `dispatches` do método que registra para o referenciado: `INFERRED` com alvo único, `AMBIGUOUS` sem resolução única. Arrow inline não gera ligação. Soma em `dispatchLinks`. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 34–36, decisão "method group".

**Blocked by:** 34.

**Status:** ready-for-agent

- [ ] `arr.map(this.m)`, `emitter.on('x', this.h)`, `this.m.bind(this)`, função de topo passada por nome e arrow inline cobertos.
- [ ] Variável local ou parâmetro homônimo não gera ligação; `this.m.bind(this)` como argumento gera uma aresta só.
- [ ] `npm test` e typecheck verdes.
