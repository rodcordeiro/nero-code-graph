# 28: spec 005 fatia 2 — publishes/consumes no extrator .NET

**What to build:** chamadas a métodos de uma lista configurável (opção do extrator) de publicação e consumo, com o nome do destino num argumento, geram nó `channel` (com `boundaryName`) e aresta `publishes`/`consumes` do método, sempre `INFERRED`, evidência na linha da chamada. Lista padrão: `IMessagePublisher.PublishAsync` e `IMessageConsumer.ConsumeAsync` (GrupoSonda.Framework), `BasicPublish`/`BasicConsume` (RabbitMQ). Nome: literal ou constante local resolvida até literal, inclusive de outra classe local (reusar `src/extractors/dotnet/csharp-text.ts`); destino/vhost lido igual, inclusive de fábrica de destino com argumento constante. Sem resolução: nada de nó, e `stats.unresolvedChannels` por motivo (`configuration`, `parameter`, `expression`), com contagem e até 10 ids. Spec: [005](../specs/005.mensageria-e-fronteira-entre-repositorios.md), histórias 1–8 e 25, decisão "Extrator .NET". Ler as notas do ticket 27 e o ADR 0007 antes.

**Blocked by:** 27.

**Status:** done

- [x] Fixture: publicação com literal, com constante local e com constante de outra classe; destino por fábrica com constante; nome de configuração (`IConfiguration`/appsettings — sem nó, contado); nome por parâmetro (contado); consumo com method group (o callback já liga pela fatia 8 da 002); método fora da lista (sem aresta).
- [x] Testes no seam `CodeGraph`. Não subir a versão (o 27 sobe). `npm test` e typecheck verdes.

## Notas de entrega

- Módulo `src/extractors/dotnet/messaging.ts` (`extractMessaging`, `DEFAULT_MESSAGING_METHODS`, tipo `MessagingMethod`); opção `messagingMethods` do `DotnetAstExtractor`, **aditiva** à lista padrão (mesmo padrão de `dapperCommandMethods`). Cada entrada: `name`, `relation` (`publishes`/`consumes`), `nameArgument` (posição) e `nameParameter` opcional (argumento nomeado).
- Contrato: `GraphStats.unresolvedChannels?: Record<UnresolvedChannelReason, SampledCount>` (ids de amostra = métodos chamadores), `UnresolvedChannelReason = configuration | parameter | expression`.
- Testes: `tests/codegraph/dotnet-messaging.test.ts` (seam `CodeGraph`). O callback por method group no `ConsumeAsync` já ligava pela fatia 8 da 002; o teste só confirma.
- **Desvios / decisões pequenas:**
  - Lista padrão inclui também `PublishBatchAsync`/`ConsumeBatchAsync` (mesmo pacote, fila no 1º argumento) e `BasicPublishAsync`/`BasicConsumeAsync` (RabbitMQ.Client 7). `BasicPublish*` lê a routing key (2º argumento, exchange default).
  - Reconhecimento só por nome de método em chamada com receptor (`x.PublishAsync(`); o tipo do receptor não é conferido (história 7: `INFERRED`).
  - Destino: argumento de `ForVHost(...)` nos argumentos da chamada ou no inicializador de um local/campo que eles nomeiam (inclusive `new MessageConsumerOptions { Target = ... }`). Barras nas pontas são removidas (`/Intranet` → `intranet`); vhost `/` ou destino não resolvido = sem destino (`channel:nome`, casa `AMBIGUOUS` pelo ADR-0007). Hipótese: o vhost não resolvido não deve esconder a fila.
  - Motivo `configuration`: expressão com `IConfiguration`/options/settings (`x[...]`, `x.Valor`), `GetValue`, `GetSection`, `GetValueAppSetting`, `GetEnvironmentVariable`, ou campo não constante atribuído a partir disso. Constante local é tentada antes (classe `FilaSettings` com `const` resolve). Campo não constante sem esse sinal conta como `expression`.
