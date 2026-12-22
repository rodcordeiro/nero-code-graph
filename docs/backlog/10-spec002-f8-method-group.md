# 10: spec 002 fatia 8 — method group como callback + `dispatchLinks`

**What to build:** um method group (identificador ou acesso a membro sem lista de argumentos) passado como argumento ou do lado direito de `+=` gera `dispatches` do método que o contém para o método referenciado. `dispatchLinks` passa a contar todas as ligações `dispatches` emitidas. Spec: [002](../specs/002.dotnet-abstracoes-e-chamadas-indiretas.md), histórias 35–41 e 49, decisões "Method group".

**Blocked by:** 06 (`dispatchLinks` no `stats`/status).

**Status:** ready-for-agent

- [ ] `_consumer.ConsumeAsync(fila, ProcessarMensagemAsync, ...)`, `this.M`, `obj.M` tipado, `Tipo.M` estático e `evento += Handler` geram `dispatches` com evidência na linha da expressão; `INFERRED` com um alvo, `AMBIGUOUS` com mais de um (sobrecarga/id colapsado); nunca `EXTRACTED`.
- [ ] Variável local, parâmetro, campo ou propriedade homônimos não são method group. Lambdas não geram ligação extra.
- [ ] `shortestPath` do método que registra até o callback passa por `dispatches` `INFERRED`.
- [ ] `status().quality.dispatchLinks` conta interface → implementação, request → handler e method group.
- [ ] Testes no seam `CodeGraph`. Não subir a versão. `npm test` e typecheck verdes.
