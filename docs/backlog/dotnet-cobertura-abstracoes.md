# Especificação — cobertura de abstrações no extrator .NET (herança, interfaces e dispatch)

> Gerada por IA a partir do [draft 001](../drafts/001.md). É o rascunho de uma issue: o tracker não estava acessível nesta sessão. Ao publicar, use a label `ready-for-agent` e coloque a issue no board #14, iteração **next**.

## Problema

Quem consulta o grafo de um projeto .NET em camadas não consegue seguir o código pelas abstrações:

- não descobre quais classes herdam de uma classe base ou implementam uma interface;
- um caminho que chega a uma porta (interface de repositório) termina ali, sem alcançar o adaptador que a implementa;
- a entrada HTTP fica desconectada do caso de uso, porque o controller entrega o request ao MediatR por um método herdado de uma base externa.

Ao mesmo tempo, parte dos candidatos `AMBIGUOUS` é claramente incompatível (outra aridade, chamada genérica contra método não genérico) e gera chamadores falsos na análise de impacto. Num checkout real (GrupoSonda.Cupom, 1086 nós), o resultado é:

- 0 arestas de herança ou implementação, para 253 declarações com base;
- 0 chamadas saindo de controllers;
- 0 chamadas chegando a handlers.

## Solução

O grafo passa a publicar a hierarquia de tipos e as ligações que atravessam abstrações. Cada ligação nova mostra o quanto se sabe dela:

- herança e implementação verificáveis no checkout aparecem como relações próprias, confirmadas quando a referência é única;
- um método de interface ganha ligação candidata (`INFERRED`) para cada implementação local, então o caminho porta → adaptador existe sem afirmar qual implementação o container de DI escolhe;
- a entrega de um request a um handler vira uma ligação candidata com evidência na linha da chamada;
- os candidatos ambíguos incompatíveis com a chamada deixam de ser emitidos;
- o status do grafo informa indicadores de qualidade, para o agente saber quanto confiar no grafo antes de consultar.

## Histórias de usuário

1. Como agente que consulta o grafo, quero listar as classes que herdam de uma classe base local, para medir o impacto de alterá-la.
2. Como agente, quero listar as classes que implementam uma interface local, para achar os adaptadores de uma porta.
3. Como agente, quero que a herança seja reconhecida mesmo quando a base é genérica, para cobrir handlers, mapeamentos e repositórios genéricos.
4. Como agente, quero que todas as bases e interfaces listadas na declaração sejam reconhecidas, e não só a primeira, para que uma classe que herda e implementa ao mesmo tempo apareça nas duas relações.
5. Como agente, quero que classes genéricas e classes com construtor primário tenham a lista de bases lida, para não perder declarações modernas de C#.
6. Como agente, quero que records, structs e interfaces que estendem interfaces também tenham suas relações publicadas, para a hierarquia ficar completa.
7. Como agente, quero que uma base cujo nome não resolve de forma única no checkout não gere relação confirmada, para não atribuir herança ao tipo errado.
8. Como agente, quero que bases externas ao checkout não gerem relação para tipos locais homônimos, para evitar falsos herdeiros.
9. Como agente que segue um caminho de chamadas, quero ir de um método de interface até os métodos que o implementam, para chegar ao código que executa.
10. Como agente, quero que a ligação interface → implementação venha marcada como candidata (`INFERRED`), para não confundi-la com a escolha real do container de DI.
11. Como agente, quero que, havendo duas implementações locais, as duas apareçam como candidatas, para avaliar o impacto em ambas.
12. Como agente, quero que um método só seja ligado a um membro de interface quando a classe implementa essa interface e o nome e a aridade são compatíveis, para não ligar homônimos sem relação.
13. Como agente, quero que um método implementado por herança de uma classe base local também conte como implementação, para cobrir repositórios que herdam a implementação.
14. Como agente que rastreia uma API, quero ir do método do controller até o handler do request que ele entrega, para ligar a entrada HTTP ao caso de uso.
15. Como agente, quero que a ligação request → handler seja reconhecida pelo tipo do request passado na chamada, para não depender do nome do método de entrega (`Send`, `SendAsync` ou um wrapper da base).
16. Como agente, quero que o handler seja identificado pelo request que aparece como primeiro argumento genérico na sua lista de bases, para cobrir handlers que herdam de bases genéricas externas.
17. Como agente, quero que a ligação request → handler traga como evidência o arquivo e a linha da chamada, para conferir o ponto de entrega.
18. Como agente, quero que não haja ligação quando o tipo do request não resolve ou quando nenhum handler local o atende, para não inventar casos de uso.
19. Como agente que investiga uma chamada com receptor não resolvido, quero que candidatos com aridade incompatível não sejam emitidos, para reduzir os falsos chamadores.
20. Como agente, quero que uma chamada com argumentos genéricos explícitos não tenha como candidato um método não genérico, para descartar homônimos de bibliotecas externas.
21. Como agente, quero que parâmetros opcionais e `params` sejam considerados no cálculo de aridade, para não descartar candidatos válidos.
22. Como agente, quero que o status do grafo mostre a proporção de chamadas `AMBIGUOUS`, para decidir se confio no grafo ou leio o código.
23. Como agente, quero que o status mostre quantas bases não foram resolvidas, para saber quanto da hierarquia está fora do checkout.
24. Como agente, quero que o status mostre quantos métodos de interface não têm implementação local, para identificar portas cujo adaptador está fora do checkout.
25. Como agente, quero filtrar vizinhos e consultas pelas novas relações, para pedir só herança, só implementação ou só dispatch.
26. Como operador do grafo, quero que artefatos gerados pela versão anterior do extrator apareçam desatualizados, para saber que preciso reconstruí-los.
27. Como operador, quero que os ids de nó existentes não mudem, para que referências já citadas em notas continuem válidas.
28. Como consumidor que filtra só `EXTRACTED`, quero continuar recebendo apenas estrutura confirmada, para não ser surpreendido por ligações candidatas.
29. Como mantenedor do pack, quero uma fixture que cubra herança, interfaces, bases genéricas, sobrecarga e dispatch, para detectar regressão de cobertura nos testes.
30. Como mantenedor, quero comparar o grafo de um checkout real antes e depois da mudança, para registrar ligações adicionadas, candidatos removidos e tempo de rebuild.

## Decisões de implementação

### Contrato (schema v1, mudança aditiva)

- `EdgeKind` ganha três valores:
  - `inherits`: classe → classe base, e interface → interface estendida.
  - `implements`: classe → interface.
  - `dispatches`: método de interface → método que o implementa, e método chamador → `Handle` do handler.
- O `schemaVersion` continua 1. Os tipos de nó (`file`, `class`, `method`) e o formato do id ficam iguais.
- A direção das arestas segue a semântica: herdeiro → base e implementação → interface. As exceções são as arestas `dispatches`: elas vão do ponto de chamada ao código executado, para que o BFS dirigido de `shortestPath` atravesse a abstração sem mudar o algoritmo.
- **Hipótese:** nenhum consumidor externo valida `EdgeKind` como enum fechado. O único validador conhecido é o `relationFilter` do host MCP, atualizado na mesma entrega. Se aparecer outro, a alternativa é passar o schema para a versão 2.
- **Proveniência:**
  - `inherits` e `implements` são `EXTRACTED` quando a referência resolve para um único tipo local.
  - `dispatches` interface → implementação é sempre `INFERRED`.
  - `dispatches` request → handler é `INFERRED`, ou `AMBIGUOUS` quando há mais de um handler local para o mesmo request.
  - Referência não resolvida ou externa não gera aresta.

### Extrator .NET

- **Lista de bases completa:** separar todas as referências da cláusula de bases (respeitando os colchetes angulares dos genéricos), inclusive em declarações genéricas e com construtor primário, e descartar a cláusula `where`. Guardar, para cada referência, o nome sem os argumentos genéricos e os argumentos genéricos já resolvidos quando possível.
- **Reaproveitar a resolução que já existe:** usar o índice e a busca por nome qualificado da hierarquia (namespace, usings, `global::`). Herdar o comportamento conservador atual: aliases, mais de um namespace por arquivo e diretivas condicionais bloqueiam a resolução. A busca por bases genéricas usa o nome sem argumentos combinado com a aridade genérica.
- **Classificação de cada base:** se o alvo resolvido é `interface`, a aresta é `implements` (ou `inherits`, quando a declaração também é uma interface); se é class ou record, é `inherits`. A regra atual de `base.M(...)` (a primeira base que é classe, com interfaces fora da cadeia) continua igual.
- **Interface → implementação:**
  - Para cada método de interface local, procurar os métodos com o mesmo nome e aridade compatível nas classes que implementam a interface, direta ou indiretamente (via `inherits` local, ou via uma interface que estende outra).
  - Se a classe não declara o método, subir pela base local até achar.
  - Uma aresta `dispatches` `INFERRED` por implementação encontrada.
  - Implementação explícita (`IFoo.M`) conta como implementação.
- **Request → handler:**
  - Um tipo local conta como handler de um request R quando algum item da sua lista de bases tem R como primeiro argumento genérico e o handler declara `Handle`. Isso não depende do nome da interface ou da base, para cobrir bases externas do framework.
  - Numa chamada cujo argumento tem tipo estático R resolvido (`new R(...)`, parâmetro, campo ou variável tipada, usando a inferência de bindings que já existe), emitir `dispatches` do método chamador para o `Handle` do handler.
  - A evidência é o arquivo e a linha da chamada. A chamada original ao método de entrega continua seguindo as regras atuais.
- **Filtro de aplicabilidade nos candidatos `AMBIGUOUS`:**
  - Aplicar aos receptores não resolvidos a mesma classificação de aplicabilidade usada em `base.M(...)`: aridade, opcionais e `params`.
  - Descartar os candidatos não genéricos quando a chamada tem argumentos genéricos explícitos.
  - Se nenhum candidato sobrar, não emitir aresta.
- **Versão do extrator:** passar de 0.1.2 para 0.2.0, para que o freshness marque como desatualizados os artefatos antigos.

### CodeGraph e host MCP

- O `relationFilter` do host passa a aceitar as três novas relações. `getNeighbors`, `shortestPath` e `queryGraph` não mudam de algoritmo.
- `status()` ganha um bloco opcional de qualidade, calculado sobre o documento carregado:
  - percentual de `calls` `AMBIGUOUS`;
  - número de referências de base não resolvidas;
  - número de métodos de interface sem `dispatches` de saída.
- O bloco é aditivo: o envelope e os campos atuais não mudam.
- O número de bases não resolvidas não pode ser derivado das arestas. O extrator o informa em `stats`, que ganha campos opcionais.

## Decisões de teste

- **Seam único:** o CodeGraph público, com o extrator real e fontes pequenas gravadas num diretório temporário, como nos testes de resolução C# que já existem. Os testes verificam só comportamento externo: destino, tipo, proveniência e evidência das arestas devolvidas por vizinhos e caminhos. Detalhes internos do extrator não são testados.
- **Fixture de cobertura de abstrações**, montada no próprio teste, com:
  - classe base local e herdeira;
  - base genérica local e base genérica externa;
  - uma classe que herda e implementa duas interfaces;
  - uma interface que estende outra;
  - duas implementações da mesma interface;
  - uma implementação herdada da base;
  - uma implementação explícita;
  - record e construtor primário;
  - um controller que entrega um request a um handler local;
  - um request sem handler;
  - homônimos com aridade incompatível;
  - uma chamada genérica externa.
- **Cenários com resultado conhecido:**
  - `shortestPath` do handler até o método do repositório concreto passa por `dispatches`;
  - `shortestPath` do método do controller até o `Handle` existe;
  - os candidatos incompatíveis não aparecem;
  - uma base não resolvida não gera aresta e entra na métrica do status.
- **Freshness:** um documento da versão 0.1.2 aparece desatualizado até o rebuild, seguindo os testes de freshness que já existem.
- **Host:** o schema do `relationFilter` aceita as novas relações, seguindo os testes de host que já existem.
- **Contrato:** o golden do documento mínimo continua válido, o que prova que a mudança é aditiva.
- **Regressão:** a suíte atual de resolução C# passa sem mudança nas expectativas, exceto as que cobrem diretamente a lista de bases, que devem ser ajustadas com justificativa.
- **Validação manual:** `npm test`, typecheck e build. Num checkout real (GrupoSonda.Cupom, commit `11e521b`), comparar as contagens por tipo e proveniência e o tempo de rebuild, antes e depois. Registrar também os casos do draft 001: o handler que chega ao repositório e o par `Add` / `QueryAsync`.

## Fora do escopo

- Nós para tipos externos ao checkout (classes base de pacotes NuGet) e qualquer mudança no formato do id.
- Ids com assinatura para distinguir sobrecargas (limite já documentado).
- Novos tipos de nó (`interface`, `enum`, `record`, construtor, propriedade).
- Reduzir ou substituir as arestas `imports` por namespace.
- Resolução semântica com Roslyn ou outro compilador.
- Ler o registro de DI do container para escolher a implementação.
- Despacho virtual em tempo de execução, extension methods e `base(...)` de construtor.
- Mudanças equivalentes nos extratores TypeScript e PHP (avaliar em tickets próprios).

## Notas

- Origem e números: [draft 001](../drafts/001.md).
- A ordem sugerida das fatias é: lista de bases + `inherits`/`implements` → interface → implementação → request → handler → filtro de aplicabilidade → métricas de status. Cada fatia é independente e reversível: reverter exige só regenerar o artefato com a versão anterior.
- **Hipótese de custo:** as novas passagens reaproveitam o índice da hierarquia que já existe; o tempo de rebuild só será medido na validação manual.
- **Compatibilidade:** quem filtra por `EXTRACTED` passa a receber também `inherits` e `implements`. Quem não filtra por tipo vai ver arestas `dispatches` nos caminhos. Esses dois efeitos devem ir para `graph-reliability.md` na entrega.
