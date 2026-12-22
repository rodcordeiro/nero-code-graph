# 28: spec 005 fatia 2 — publishes/consumes no extrator .NET

**What to build:** chamadas a métodos de uma lista configurável (opção do extrator) de publicação e consumo, com o nome do destino num argumento, geram nó `channel` (com `boundaryName`) e aresta `publishes`/`consumes` do método, sempre `INFERRED`, evidência na linha da chamada. Lista padrão: `IMessagePublisher.PublishAsync` e `IMessageConsumer.ConsumeAsync` (GrupoSonda.Framework), `BasicPublish`/`BasicConsume` (RabbitMQ). Nome: literal ou constante local resolvida até literal, inclusive de outra classe local (reusar `src/extractors/dotnet/csharp-text.ts`); destino/vhost lido igual, inclusive de fábrica de destino com argumento constante. Sem resolução: nada de nó, e `stats.unresolvedChannels` por motivo (`configuration`, `parameter`, `expression`), com contagem e até 10 ids. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 1–8 e 25, decisão "Extrator .NET". Ler as notas do ticket 27 e o ADR 0007 antes.

**Blocked by:** 27.

**Status:** ready-for-agent

- [ ] Fixture: publicação com literal, com constante local e com constante de outra classe; destino por fábrica com constante; nome de configuração (`IConfiguration`/appsettings — sem nó, contado); nome por parâmetro (contado); consumo com method group (o callback já liga pela fatia 8 da 002); método fora da lista (sem aresta).
- [ ] Testes no seam `CodeGraph`. Não subir a versão (o 27 sobe). `npm test` e typecheck verdes.
