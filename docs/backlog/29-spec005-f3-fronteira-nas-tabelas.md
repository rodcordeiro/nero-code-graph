# 29: spec 005 fatia 3 — nome de fronteira nas tabelas

**What to build:** todo nó `table` emitido pelo extrator .NET (SQL do Dapper e EF Core) ganha `boundaryName` conforme o ADR 0007 (nome em maiúsculas, owner à parte). Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 9–11 e decisão "Nome de fronteira".

**Blocked by:** 27.

**Status:** ready-for-agent

- [ ] Tabelas vindas do Dapper e do EF, com e sem owner, têm o mesmo `boundaryName` (estender os testes existentes `dotnet-dapper-sql`/`dotnet-ef-core`, sem arquivo novo).
- [ ] Não subir a versão. `npm test` e typecheck verdes.
