---
name: revisar-testes
description: >-
  Revisa a suíte de testes para ter menos testes e mais garantia: liga cada teste a uma regra de
  spec ou de negócio, remove ou funde os redundantes e superficiais, reforça asserções fracas,
  cobre regras sem teste e prova o resultado plantando defeitos no código. Use sempre que o pedido
  for revisar, enxugar, limpar, podar, consolidar ou acelerar testes, quando a suíte estiver lenta,
  inchada ou repetitiva, quando houver dúvida se os testes cobrem as specs, ou depois de implementar
  uma spec que acrescentou muitos testes, mesmo que ninguém diga "revisão de testes". Não é para
  escrever o teste de uma mudança pontual nem para depurar um único teste que falha.
---

# Revisar testes

O objetivo é uma suíte em que **cada teste protege uma regra que alguém escreveu, e cada regra tem um teste que falha quando ela quebra**. A quantidade menor é consequência disso, não a meta: remover um teste é barato de fazer e caro de errar, porque a perda de cobertura não deixa sinal, a suíte continua verde.

Por isso a decisão nunca se apoia na aparência do teste. Nome parecido não prova redundância, e teste curto não prova superficialidade.

## Limites

- Altere só testes e a configuração deles. Um defeito no código de produção é achado para relatar: corrigi-lo aqui misturaria uma mudança de comportamento com uma poda e esconderia as duas no mesmo diff.
- Se o pedido for só diagnóstico, pare no passo 3 e entregue o plano.
- Commit, merge e push só com pedido.

## 1. Linha de base

Leia as instruções do repo para achar o comando de testes. Rode a suíte inteira e anote: quantidade de testes, tempo, falhas. Se o projeto não está no Git, guarde uma cópia dos testes originais e diga onde ela ficou. No Vitest, o inventário por arquivo e os testes mais lentos saem de:

```bash
npx vitest run --reporter=json --outputFile=<temp>/base.json
node <skill>/scripts/inventario.mjs <temp>/base.json
```

**Teste que já falha não é candidato a remoção.** Compare o que ele espera com a spec:

- a spec concorda com o teste → ele achou um defeito: mantenha o teste falhando e relate;
- a spec diz outra coisa → o teste está desatualizado: corrija a expectativa e cite a spec;
- o resultado varia entre execuções → é instável: trate a causa (relógio, ordem, rede, limite de tempo curto).

## 2. Regras antes dos testes

Liste as regras observáveis **a partir das specs, ADRs, contratos e glossário**, e só depois leia os testes. Na ordem inversa, a lista vira um resumo do que já é testado e as lacunas somem.

Uma regra é uma frase que pode ser falsa: "pedido acima de R$ 500 tem frete grátis". Inclua limites (exatamente 500), casos negativos (o que **não** deve acontecer) e exceções. Regra que só existe no código entra como **hipótese**. Se spec e código divergem, relate a divergência; não escolha um lado por conta própria.

Monte a matriz regra → testes. Ela mostra as três coisas que interessam: regra sem teste, regra com vários testes e teste sem regra.

## 3. Decida cada teste

A pergunta é: **que defeito faria este teste falhar, e só ele?**

| Decisão | Quando | Exigência |
| --- | --- | --- |
| Manter | detecta um defeito que nenhum outro detecta | — |
| Reforçar | exercita uma regra, mas passaria com ela quebrada | a asserção nova falha com o defeito plantado |
| Fundir | mesma regra e mesmo caminho, só mudam os dados | cada caso continua identificável na falha (tabela de casos) |
| Mover | está no arquivo errado ou no nível errado | mesma asserção no destino |
| Remover | tudo que ele detecta outro teste já detecta, ou não detecta nada | **nomeie o teste que fica** ou explique por que não havia regra |

**Sinais de superficialidade** (motivo para olhar, não para remover: muitas vezes o certo é reforçar):

- `every`/`forEach` com asserção sobre uma lista que pode vir vazia: passa sem verificar nada;
- `toBeDefined`, `toBeTruthy`, `length > 0`, "não lança" onde o valor exato é conhecido;
- confere a própria fixture, o mock ou o que o compilador já garante;
- `contains` onde um item a mais também seria defeito: use igualdade do conjunto;
- repete a implementação para calcular o esperado.

**Parecem redundantes e não são:**

- dois lados de um limite (499,99 e 500,00);
- caso positivo e negativo da mesma regra;
- a mesma regra em implementações diferentes (dois adaptadores, duas linguagens);
- um teste de contrato na borda e um da regra no núcleo, quando a borda tem comportamento próprio.

Prefira o teste pela interface pública do módulo ao que olha detalhe interno: ele protege a regra e sobrevive à refatoração.

## 4. Aplique

Trabalhe por área, rodando os arquivos afetados a cada passo. Escreva o teste das regras sem cobertura, um por regra, com o nome dizendo a regra e não a função. Não acrescente teste para o que nenhuma spec pede.

Tempo também é qualidade, porque suíte lenta deixa de ser rodada. Comece pelos mais lentos do inventário: compartilhe a preparação cara e somente leitura (`beforeAll`), troque espera real por relógio falso, use a menor entrada que ainda exercita a regra. Não ganhe tempo com `skip`, menos asserções ou paralelismo que torne a suíte instável.

## 5. Prove com defeitos plantados

Suíte verde depois da poda não prova nada: uma suíte vazia também fica verde. Plante um defeito por vez e veja se algum teste falha:

- **para cada teste removido ou fundido**, o defeito que ele detectava;
- **para cada teste reforçado ou novo**, a quebra da regra dele;
- **para as regras de maior risco**, um defeito em cada.

Escolha defeitos que um humano cometeria: limite trocado (`>=` por `>`), condição removida, guarda ausente, exceção esquecida. Descreva-os num JSON temporário e rode da raiz do repo:

```json
[{ "file": "src/frete.ts", "find": "total >= 500", "replace": "total > 500", "tests": "tests/frete.test.ts" }]
```

```bash
node <skill>/scripts/mutar.mjs <temp>/defeitos.json
node <skill>/scripts/mutar.mjs <temp>/defeitos.json --cmd "node --test {tests}"
```

O script trabalha em cópias temporárias e não toca no repo. `find` precisa ocorrer uma única vez no arquivo. `tests` limita a execução aos arquivos que deveriam detectar o defeito e é o que mantém isso rápido. Opções: `--workers` (padrão 3), `--timeout` em segundos (padrão 60).

Antes de plantar, o script roda os testes com o código intacto e para se algum falhar, porque aí todo defeito pareceria detectado. Se um teste foi mantido falhando por ter achado um defeito real, deixe-o fora só desta medição, pelo nome: `--cmd "node --test --test-skip-pattern=\"<nome>\" {tests}"`, ou no Vitest `-t "^(?!.*<nome>)"`.

| Resultado | O que fazer |
| --- | --- |
| `detectado` | nada; confira se quem falhou foi o teste esperado |
| `SOBREVIVEU` | reforce ou devolva o teste. Se o defeito não muda nenhum comportamento observável, é equivalente: registre e siga |
| `tempo-esgotado` | inconclusivo: aumente o limite ou restrinja `tests` |
| `inválido` | `find` não é único ou o arquivo não existe: corrija o plano |

Quando um teste novo falhar com o código intacto, desconfie primeiro da sua expectativa e releia a spec.

## 6. Feche

Rode a suíte completa e as demais verificações do repo (typecheck, lint). Se um documento cita um teste movido ou removido, atualize a referência. Relate:

```markdown
**Resultado:** testes antes → depois, tempo antes → depois, verificações. Uma tabela de casos conta cada caso como um teste.
**Removidos e fundidos:** teste → quem cobre agora, ou por que não havia regra.
**Reforçados e novos:** regra que passou a ser protegida.
**Defeitos plantados:** detectados / total; o que sobreviveu e por quê.
**Regras ainda sem cobertura ou a decidir:** e o motivo. Comportamento que a spec não define vira pergunta, não teste.
**Achados fora dos testes:** defeitos e divergências entre spec e código, sem correção.
```

As duas últimas seções são as que mais importam para quem lê: é o que a suíte verde não conta.
