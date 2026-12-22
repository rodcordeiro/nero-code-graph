# 36: spec 006 fatia 5 — hierarquia e super

**What to build:** `extends` → `inherits` e `implements` → `implements` (interface que estende outra → `inherits`), `EXTRACTED` para tipo local e `AMBIGUOUS` com id de classe colapsado. Mixin, expressão dinâmica e base externa não geram aresta e contam em `stats.unresolvedBases`. `super.m()` só aceita alvo local resolvido pelo checker. Spec: [006](../specs/006.typescript-paridade-dotnet.md), histórias 26–29, decisão "Hierarquia e `super`".

**Blocked by:** 34.

**Status:** ready-for-agent

- [ ] Base local, base externa, interface estendida, mixin e colisão cobertos no seam `CodeGraph`.
- [ ] Cenários de base da suíte de paridade saem de pendente.
- [ ] `npm test` e typecheck verdes.
