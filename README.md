# Plano financeiro

Substitui a planilha `Plano_Financeiro_Agosto.xlsx` por uma aplicação que roda no celular e no
computador: metas customizáveis, lançamento de gasto em dez segundos, projeção mês a mês até a
quitação do apartamento, e uma rotina semanal que atualiza Selic/CDI/IPCA e refaz a conta.

O motor reproduz a planilha inteira — os 84 meses da aba "4. Detalhe" batem dentro de R$ 2, e os
números da capa batem exatos: quitação em **set/2030** e menor caixa de **−R$ 2.435,52** em
dez/2026. O reforço para fechar esse buraco diverge de propósito: a planilha divide o rombo pelos 4
meses de distância (R$ 608,88/mês), mas de ago a dez são 5 depósitos, e o reforço passava do buraco
em uma parcela. O motor pede **R$ 487,11/mês**.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · Drizzle + Neon · next-auth v5 ·
Recharts · Vitest. Deploy na Vercel, banco no Neon, tudo dentro do free tier.

## Arquitetura

Onion, com dependências apontando sempre para dentro:

```
app/                     páginas, server actions, route handlers
app/operations/          gravações compartilhadas pelas actions e pelo MCP
src/composition/         raiz de composição (buildContainer)
src/core/application/    ports/ (interfaces) + use-cases/
src/core/domain/         entidades, regras puras — zero import de framework
src/infrastructure/      Drizzle, Auth.js, provider do Banco Central, config
```

Aliases: `@/core/*`, `@/infra/*`, `@/composition/*`, `@/*`.

### Convenções (siga ao adicionar código)

- **Dinheiro é inteiro em centavos** (`Cents`, tipo marcado). Nunca `number` em reais fora da
  borda de entrada e de exibição. Colunas com sufixo `_cents`.
- **Mês é `"YYYY-MM"`**, data civil é `"YYYY-MM-DD"` — texto, não `Date`. Mês não tem fuso.
- **`Result<T>` em vez de exceção** para fluxo de negócio. `throw` só para dado corrompido em
  infraestrutura.
- **Zod só na borda** (server actions e route handlers), nunca em `src/core/`.
- **Nomes, tipos e arquivos em inglês**; rotas, UI e comentários de regra de negócio em português.
- **`getEnv()` é a única leitura de `process.env`.** Nenhum módulo lê variável de ambiente direto.
- **CRUD simples fala direto com `container.repos`**; só o que tem regra vira caso de uso. Hoje são
  nove: `getProjection`, `createPlan`, `closeMonth`, `settleMonth` (a virada do mês),
  `refreshMarketRates`, `planReview` (a revisão mensal), e os três do relógio —
  `devicePairing`, `watchSnapshot` e `recordWatchTransaction`.
- **Gravação mora em `app/operations/`**: schema em reais, conferência de dono e regra. As server
  actions (sessão) e o MCP (token) são duas bordas finas da mesma operação.
- **Toda operação confere o dono** antes de gravar ou apagar: id vindo do cliente não é confiável.

## Como o motor funciona

`src/core/domain/projection/project-plan.ts` é uma função pura, sem I/O. Duas passadas:

1. **Base** — renda (salário com reajuste anual, PLR com a tabela exclusiva de IR, abono de férias,
   13º rateado), despesas vigentes no mês, parcela do financiamento e saldo devedor.
2. **Alocação** — o caixa de abertura e o que sobra em cada mês enchem a reserva até o alvo; o
   excedente vai para o caixa de quitação. Os dois capitalizam ao mês. Quitação é o primeiro mês em
   que o caixa cobre o saldo devedor.

A separação existe porque o alvo da reserva depende do custo de vida do primeiro mês _com parcela_,
que só se conhece depois de percorrer os meses.

**A generalização que substitui as regras hardcoded da planilha:** contas recorrentes têm
`startsOn`/`endsOn`. O aluguel é um item que termina no mês da primeira parcela; o condomínio é um
que começa nele; o auxílio home office é um item de _entrada_ no grupo moradia, que abate o custo do
apê exatamente como a planilha fazia na mão. O motor não tem nenhum caso especial para a mudança.

## Financiamento: SAC, PRICE e amortização extra

Os dois sistemas funcionam, e a escolha vive em `financings.system`. A parcela é **derivada de
(saldo devedor, prazo restante) todo mês**, não guardada do contrato. Num mês normal isso devolve
exatamente a mesma parcela — é propriedade dos dois sistemas — e é o que faz correção monetária e
amortização extra funcionarem sem caso especial. Guardar a parcela original fazia a amortização
encolher mês a mês com a TR ligada, até virar negativa.

São **duas fontes** de amortização extra, e a diferença entre elas é de onde sai o dinheiro:

|                        | `extra_amortizations`                | FGTS                          |
| ---------------------- | ------------------------------------ | ----------------------------- |
| De onde sai            | do seu caixa de quitação             | do saldo do FGTS              |
| Valor                  | digitado, um mês por vez             | projetado a partir do salário |
| Mexe no caixa do plano | **sim**                              | não                           |
| Onde se configura      | `/premissas` → Amortizações do bolso | `/premissas` → FGTS           |

Uma linha por mês, com índice único em `(financing_id, month)`: cadastrar o mesmo mês de novo
sobrescreve o valor, e não existe edição — mover uma linha de mês colidiria na chave primária.

**Amortizar do bolso nem sempre compensa, e a projeção mostra isso.** O abatimento sai do caixa e
entra na dívida, então no instante da amortização a distância entre os dois não muda; o que muda é o
futuro. Com CDI a 13,9% (uns 11,8% líquidos) contra 7,66% do contrato, o caixa rende mais do que a
dívida custa, e amortizar **atrasa** a quitação. É a mesma conta de `amortization-advice`, que é
quem avisa no resumo — e há teste garantindo que a projeção e o aviso não se contradigam.

`extra_amortization_effect` decide o que a amortização extra encurta, valendo para as duas fontes:

- `SHORTEN_TERM` (padrão) — mantém o pagamento e encurta o contrato. Economiza mais juros, e é o que
  serve a um plano cujo objetivo é quitar. Na SAC o que se mantém é a amortização, não a parcela: a
  parcela SAC cai sozinha porque os juros caem.
- `REDUCE_INSTALLMENT` — mantém o prazo. Não precisa de conta nenhuma: a derivação do mês seguinte
  já devolve uma parcela menor.

### PRICE + TR faz o saldo devedor crescer

Vale saber antes de trocar de sistema. Num contrato de 420 meses a 7,66% a.a., a amortização da
PRICE começa em uns **R$ 123** por mês, e a TR a 0,17% corrige o saldo em uns **R$ 444**. A
diferença é dívida subindo:

|                  | parcela inicial | dívida em 84 meses | meses com saldo subindo |
| ---------------- | --------------- | ------------------ | ----------------------- |
| SAC, TR off      | R$ 2.348,72     | R$ 210.476,00      | 0                       |
| SAC, TR on       | R$ 2.352,61     | R$ 241.284,28      | 0                       |
| PRICE, TR off    | R$ 1.852,83     | R$ 247.194,63      | 0                       |
| **PRICE, TR on** | R$ 1.855,87     | **R$ 283.377,44**  | **79 de 84**            |

Não é defeito do motor: a amortização segue positiva (a parcela cobre os juros), e o saldo cresce
porque a correção é maior que ela. A SAC não sofre disso porque amortiza R$ 620 desde a primeira
parcela, mais que a correção. `/premissas` avisa em vermelho quando as duas opções estão ligadas.

A PRICE tem a vantagem oposta: parcela inicial R$ 500 menor, o que alivia justamente o aperto de
2026-2027 — o menor caixa do plano sai de −R$ 2.435 para −R$ 411.

## FGTS

`fgts_settings`, uma linha por plano, desligada por padrão. Fica fora de `cash_accounts` de
propósito: **FGTS não é caixa** — não dá para gastar, não conta para a reserva, e a única coisa que
faz no modelo é abater o financiamento.

O valor de cada amortização não é digitado, é **projetado**: o saldo cresce com o depósito mensal
(8% do salário bruto, que acompanha o reajuste anual) e com o rendimento (3% a.a. da lei), e no mês
em que a lei libera — 24 em 24 meses no SFH — o acumulado vira abatimento, limitado ao saldo
devedor. Digitar um valor para 2028 seria chutar o que só a conta sabe.

**O saque não passa pelo caixa.** `payoffCash` desconta só a amortização paga com dinheiro seu
(`extraAmortization − fgtsAmortization`). Descontar o saque do FGTS cobrava o mesmo abatimento duas
vezes e chegava a **atrasar** a quitação — o oposto de amortizar. O sinal de que está certo é que
ligar o FGTS antecipa a quitação e deixa o menor caixa do plano intacto.

Com R$ 18 mil de saldo e saques a partir de dez/2027, a quitação sai de set/2030 para **mar/2030**
na SAC, e de ago/2030 para **fev/2030** na PRICE.

## Caixa, caixinhas e aplicações

São duas tabelas porque são duas coisas diferentes, e confundi-las custou uma gambiarra:

|                     | `cash_accounts`                                        | `investments`                      |
| ------------------- | ------------------------------------------------------ | ---------------------------------- |
| O que é             | conta corrente, caixinha do Nubank, cofrinho do PicPay | CDB, LCI, Tesouro com vencimento   |
| Vencimento          | não tem — liquidez diária                              | `maturity_date`, obrigatório       |
| Como entra na conta | **é** o caixa do primeiro mês, e rende ali             | _cai_ no caixa do mês em que vence |

Ambas usam o mesmo par `indexer`/`indexer_value` (`103% CDI` → `CDI_PCT` com 1.03) resolvido contra
o snapshot de taxas vigente. Em `cash_accounts` o indexador pode ser **nulo**: é dinheiro que não
rende, o caso da conta corrente.

Três decisões que valem registrar:

- **O caixa de abertura passa pela regra de alocação**, igual a qualquer entrada: enche a reserva até
  o alvo, e o que passa vira caixa de quitação. Antes era um escalar
  (`yield_policies.cash_on_hand_cents`) jogado direto em `reserve`, e todo dinheiro acima do alvo
  ficava **preso** lá — não contava para a quitação nem para o menor caixa do plano. Lançar caixa
  extra como "aplicação já vencida" era a única coisa que funcionava, por acidente: vencimento passa
  pela regra, escalar não passava.
- **A reserva capitaliza pela média das contas, ponderada pelo saldo** — a taxa de onde o dinheiro
  realmente está. Sem conta cadastrada a taxa é zero e a reserva não rende: o motor só afirma
  rendimento onde você disse que o dinheiro está, e é isso que mantém o teste-ouro batendo com a
  planilha, que nunca rendeu a reserva.
- **O caixa de quitação segue a política do plano** (`yield_policies`, hoje ligada ao CDI), não a
  média das contas: é dinheiro que ainda vai entrar e ainda não tem endereço.

### Onde a projeção começa

O caixa de hoje já contém o passado. Replayar os meses vividos a partir das premissas soma o mesmo
dinheiro duas vezes — com o plano começando em ago/2026 e um saldo conferido em 09/09, eram uns
R$ 6.100 inventados. Duas perguntas diferentes resolvem isso, e confundi-las é o bug fácil aqui:

**1. Onde a projeção recomeça?** No mais novo entre o mês seguinte ao último fechado
(`month_closings`) e o mês do saldo conferido. Setembro fechado e saldo conferido em 15/11: outubro
já está no saldo, e recomeçar em outubro o contaria duas vezes. Sem nenhum dos dois, em
`start_month`.

**2. Até que data o passado já está no saldo?** A data do saldo conferido — é literalmente o que ela
significa. O fim do último mês fechado entra num `max` para o caso do fechamento ser mais novo que a
conferência; aí o saldo está velho, e o plano subestima o caixa em vez de contar duas vezes.

A segunda decide quais aplicações já venceram _para dentro_ do saldo, e a comparação é **por data,
não por mês**: um mês fechado e um saldo conferido no dia 9 cortam em pontos diferentes do mesmo mês.

O primeiro mês projetado **não deposita** quando o saldo foi conferido dentro dele: parte do mês já
está no saldo e não dá para saber quanto. Duas exceções, e são elas que fazem a virada funcionar:

- **Dia 1º.** Nada daquele mês está no saldo ainda, então ele deposita inteiro.
- **Mês anterior fechado.** Fechar é dizer "a sobra dele foi para as caixinhas, a do mês seguinte
  ainda não". Quem faz a virada de setembro no dia 5 de outubro não tem nada de outubro no saldo: a
  sobra de outubro só vai para as caixinhas na virada de outubro.

```
sem fechar nada, saldo de R$ 3.143 conferido em 09/09
  2026-09   venceu     R$ 0,00   toReserve      R$ 0,00   reserva  R$ 3.143,00  ← só o conferido
  2026-10   venceu     R$ 0,00   toReserve  R$ 3.063,05   reserva  R$ 6.235,44

setembro fechado, saldo de R$ 6.300 conferido em 30/09
  2026-10   venceu     R$ 0,00   toReserve  R$ 3.063,05   reserva  R$ 9.363,05  ← deposita inteiro
  2026-11   venceu R$ 1.477,32   toReserve  R$ 5.349,41   reserva R$ 14.800,00
```

Nos dois casos a LCI que venceu em 08/09 some da projeção — ela já está dentro da caixinha. O CDB
que vence em 09/11 continua caindo em novembro.

**A disciplina que isso pede é uma só: a virada do mês** (`/mes/virada`), que confere os saldos e
fecha o mês de uma vez. Abre no último dia do mês e fica pendente até ser feita; `/resumo` e `/mes`
mostram o aviso enquanto isso. Conferir um saldo avulso em `/premissas` fora do dia 1º ou do último
dia mostra o que a projeção vai supor — o caminho certo continua sendo a virada.

Sem fechamento e sem conta cadastrada o plano roda desde `start_month` como sempre — é o que mantém
o teste-ouro batendo com a planilha.

### `month_closings` — o que cada mês foi

Fechar um mês congela três números: a sobra realizada, a meta que o plano esperava **na época**, e o
caixa total naquele momento. O motor de projeção lê só o `month` — é ele que corta história de
projeção. Os valores existem para a série "o plano previu × eu fiz", em `/mes`.

Congelado é o ponto: mexer no orçamento de mercado hoje não pode reescrever o que setembro de 2026
foi. É por isso que o fechamento grava em vez de recalcular sob demanda.

A meta congelada vem de `expectedLeftover`, não da linha da projeção corrente. Depois que os saldos
são conferidos em 01/10 a projeção começa em outubro e setembro sai dela; ler a linha fazia a meta
de setembro virar a sobra de outubro.

Refechar o mesmo mês sobrescreve, e reabrir apaga a linha — é o fluxo normal quando um lançamento
atrasado aparece. `SettleMonthUseCase` recusa fechar o mês corrente antes do último dia: congelaria
um número que ainda vai mudar e tiraria da projeção uma sobra que ainda está por vir. No dia 1º o
`/mes` abre no mês novo, e era esse o mês que o botão antigo fechava.

### A virada do mês

O fechamento só acontece pela virada, que grava num `batch` só (tudo ou nada):

1. o fechamento do mês;
2. o saldo de **todas** as contas, com a data de hoje — a data vale para o caixa inteiro, e uma
   conta esquecida ficaria um mês atrás;
3. a remoção das aplicações vencidas cujo dinheiro já está nas caixinhas;
4. o saldo do FGTS, quando ele está ligado — sem isso cada mês fechado perde um depósito, porque a
   projeção parte do saldo guardado.

Separados, cada pedaço deixava o plano errado: fechar sem atualizar os saldos fazia a sobra do mês
sumir da projeção, e atualizar sem fechar do dia 2 em diante fazia o mês corrente não depositar.

A tela tem três passos — revisar o mês, conferir as caixinhas, confirmar — e só grava no último.
No primeiro, cada meta do mês que não saiu inteira pede resposta: concluída pelo que foi lançado,
ou o restante fica para o mês seguinte (com parte paga, a meta é dividida e o restante vira uma
meta nova). Essa resposta grava na hora, porque muda a sobra e a meta que a virada vai congelar.
No segundo ela mostra o saldo esperado de cada conta (anterior + rendimento estimado desde a última
conferência) e confere se a sobra chegou: o que entrou nas caixinhas, menos o rendimento e as
aplicações resgatadas, deveria ser a sobra do mês. Quando não é, ou faltou lançamento, ou o
dinheiro ficou na conta corrente, que o plano não enxerga. No terceiro, mostra quitação e menor
caixa antes e depois.

## Reforço de meta

A meta do mês é derivada: renda − moradia − contas − orçamento das categorias − metas com data.
Sem outra alavanca, pedir mais esforço exigia cortar uma categoria específica. O reforço
(`savings_boosts`) é o compromisso de gastar **X a menos do que o orçamento**, sem dizer onde.

No motor ele é uma linha só: `leftover = … − variable − goals + savingsBoost`. O `variable`
continua sendo o orçamento, então o custo de vida que dimensiona a reserva não muda. Todo o resto
acompanha sem código próprio:

- a **meta do fechamento** (`planTarget = expected.leftover + topUp`) sobe;
- o **"quanto dá para gastar hoje"** (`cashBudget = … − planTarget`) desce na mesma medida, no app e
  no relógio;
- a **quitação** adianta, porque a sobra extra vai para o caixa de quitação.

O reforço nunca passa do orçamento variável (`boostFor`). Ele é gravado pela regra "a partir de"
(`setBoostFrom`): o valor novo substitui tudo dali para a frente, o que valia antes termina no mês
anterior, e zero tira. Simulação, revisão e `/premissas` usam a mesma função.

**Com caixa furado, o reforço é absorvido.** A meta já cobra o reforço automático que fecha o
buraco (`monthlyTopUpToFixHole`). Guardar a mais fecha o buraco antes e diminui esse automático,
então a meta quase não muda. É de propósito: o esforço extra só aparece como meta maior depois que
o plano está de pé.

A rotina mensal propõe subir quando os últimos fechamentos tiveram folga, e recuar quando o mês
com reforço não bateu a meta. Também dá para definir à mão em `/premissas` → Reforço de meta, e o
`/mes` mostra quanto da meta é reforço.

## Quanto dá para gastar hoje

É o número que o `/mes` e o relógio mostram, por fonte — **Dinheiro** e **VA** (vale-alimentação,
`payment_method = MEAL_CARD`). Uma função pura só, `dailyAllowance`, para os dois:

```
valor do dia = (orçamento do mês − gasto até ontem) ÷ dias que faltam, contando hoje
pode gastar hoje = valor do dia − gasto de hoje
```

O gasto de hoje sai inteiro do dia, não é rateado — gastar mais hoje não pode parecer de graça até
amanhã. Mês estourado divide o buraco pelos dias que faltam, e o valor do dia fica negativo de
propósito. Arredonda para baixo, também no negativo.

**VA:** o orçamento é o crédito mensal (Premissas → VA mensal). O que passa do crédito sai do bolso:
entra no Dinheiro no dia em que estourou, e o VA para em zero. O VA continua fora da projeção.

**Dinheiro:** entradas do mês − moradia, parcela e contas fixas − metas previstas − **a sobra que o
plano manda guardar e o reforço**. Tudo isso vem da mesma linha da projeção que dá a meta do mês,
então se reduz a _soma das categorias − reforço + renda extra_: 13º, PLR, parcela e ITBI estão nos
dois lados e se anulam. Lançamento de meta só conta no que passa da meta prevista no mês — o
previsto já saiu como "gasto que vai entrar".

**Sobra realizada:** as metas saem pela mesma regra (`goalSpending`). Meta do mês ainda planejada
tira o maior entre o previsto e o lançado; concluída tira o que foi lançado (sem lançamento, o
previsto); lançamento de meta de outro mês sai inteiro. Contar só o lançado dava uma folga fantasma
do tamanho do ITBI até ele ser pago. Meta concluída continua na meta do mês e na projeção: o mês
dela ainda não está no saldo conferido, e tirá-la deixava o mês vermelho no valor da meta.

**Meta paga fora do mês dela vai para o mês do pagamento** ao ser lançada (`goalMovedByPayment`).
Parada no mês antigo, o pagamento virava gasto comum no mês em que saiu e a projeção descontava a
meta de novo no mês previsto. Não move quando a meta já tem pagamento no mês dela — aí é parcela, e
o restante é separado na virada.

Isso corrigiu o realizado do `/mes`: ele contava só o salário líquido e as contas fixas, enquanto a
meta vinha da projeção com 13º, PLR, férias, auxílio e parcela. No plano da planilha, sem nenhum
lançamento, o "livre por dia" dava R$ 0 em nov/2026 e mar/2027 e R$ 532 em dez/2026. Agora o lado do
mês que não depende de lançamento vem de `expectedMonthRow`, a mesma linha de `expectedLeftover`.

## Relógio (Galaxy Watch 8)

App Wear OS nativo em `watch/` — Kotlin, Compose for Wear OS Material 3, tile em ProtoLayout e uma
complicação com o Dinheiro de hoje. Standalone: fala direto com o servidor, sem o celular.

```
watch/app/src/main/java/br/dev/mateus/planofinanceiro/
  domain/     Cents (Long em centavos), porte de dailyAllowance e do estouro do VA, buildView
  data/       WatchApi (OkHttp), LocalStore (DataStore), TokenCipher (Keystore), PlanoRepository
  sync/       WorkManager: de hora em hora, quando a rede volta, e logo depois da meia-noite
  ui/         telas Compose; tile/ e complication/ leem o mesmo cache
```

**Abre do cache, nunca espera a rede.** O relógio guarda o último snapshot e uma fila de operações.
Todo lançamento entra primeiro na fila e sobe depois, com uma chave de idempotência gerada no
relógio: reenviar ao reconectar devolve o mesmo lançamento. `buildView` refaz a conta do dia em cima
do snapshot e da fila — é o que deixa a meia-noite e a virada do mês certas sem rede. Os testes JVM
repetem os casos do Vitest: o relógio e o servidor têm de bater no centavo.

**API** (`app/api/watch/*`, fora da sessão no `proxy.ts` — cada rota confere o token):

| Rota                                  | O que faz                                                |
| ------------------------------------- | -------------------------------------------------------- |
| `POST /api/watch/pairing`             | pública — começa o pareamento, devolve o código          |
| `POST /api/watch/pairing/token`       | pública — troca o código pelo token depois da aprovação  |
| `GET /api/watch/snapshot`             | tudo o que o relógio mostra, numa chamada                |
| `POST /api/watch/transactions`        | lança (idempotente) e devolve o snapshot atualizado      |
| `DELETE /api/watch/transactions/[id]` | o "Desfazer" — só para lançamento que veio de um relógio |

**Pareamento** no modelo do login de TV (RFC 8628): o relógio mostra um código de 8 caracteres,
"Abrir no celular" abre `/dispositivos?codigo=…` no Android pareado, você confirma logado, e o
relógio troca o segredo dele pelo token. O plano vem de quem aprovou, nunca do relógio. O token tem
256 bits e o banco guarda só o SHA-256; expira depois de 90 dias sem uso e se revoga em
`/dispositivos`.

**Gerar e instalar.** A URL do servidor fica em `watch/local.properties` (fora do git):

```properties
sdk.dir=/home/<você>/Android/Sdk
plano.baseUrl=https://<dominio>.vercel.app
# Só o debug: o `npm run dev` do PC pela rede local (HTTP liberado só nessa variante).
plano.debugBaseUrl=http://<ip-do-pc>:3000
```

```bash
cd watch
JAVA_HOME=/opt/android-studio/jbr ./gradlew :app:testDebugUnitTest :app:lintDebug
JAVA_HOME=/opt/android-studio/jbr ./gradlew :app:assembleRelease   # app/build/outputs/apk/release/
```

No relógio: Configurações → Sobre o relógio → Software → toque 5× em "Versão do software"; em
Opções do desenvolvedor, ligue "Depuração ADB" e "Depuração por Wi-Fi". Na primeira vez neste PC,
`adb pair IP:PORTA_DE_PAREAMENTO`. Daí em diante, cada atualização é um comando só, com a porta que
a tela "Depuração por Wi-Fi" mostra:

```bash
npm run watch:install -- IP:PORTA
```

Ele roda os testes do relógio, gera o APK de release e instala com `adb install -r` — os dados e o
pareamento ficam. A release é assinada com a chave de debug: serve para instalar por ADB, não para
a Play Store.

Em dev, confirme o código no navegador do PC (`localhost:3000/dispositivos`): o login Google não
aceita voltar para o IP da rede local, então o "Abrir no celular" só funciona em produção.

## Rotina semanal de taxas

`GET /api/cron/market-rates` com `Authorization: Bearer $CRON_SECRET`.

A Vercel chama toda quinta às 12h UTC (`vercel.json`). A rota busca as séries do SGS do Banco
Central — Selic `432`, CDI `4389`, IPCA `433` (12 meses acumulados), TR `226` — grava um snapshot
novo (a tabela é append-only) e devolve o **impacto na projeção**, não um "ok":

```json
{
  "impactos": [
    {
      "plano": "Plano de Mateus",
      "quitacaoAntes": "set/2030",
      "quitacaoDepois": "out/2030",
      "mudouAQuitacao": true,
      "menorCaixaAntes": "R$ -2.435,52",
      "menorCaixaDepois": "R$ -2.512,10"
    }
  ]
}
```

O snapshot de taxas é **um só para todo mundo** — `market_rates` não tem `planId` de
propósito, a Selic é a mesma para todos. O que é por pessoa é o impacto: o mesmo CDI mexe na
quitação de cada plano de um jeito, então a rotina devolve uma entrada por plano.

Isso só mexe na projeção porque a política de rendimento vem `CDI_LINKED` por padrão. No modo
`MANUAL` o snapshot é gravado, mas a conta não muda.

**Quando o BCB estiver fora do ar**, o agente manda as taxas ele mesmo (decimal ao ano, não
percentual):

```bash
curl -X POST "$APP_URL/api/cron/market-rates" \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"selicAnnual":0.14,"cdiAnnual":0.139,"ipcaAnnual":0.045,"notes":"Copom de 05/08"}'
```

Com as três taxas presentes a rota nem chama o BCB e grava a fonte como `AGENT`. Informando só
algumas, o resto vem do BCB.

## Revisão mensal (rotina do Claude)

Todo dia 2, às 9h, uma rotina agendada do Claude Code roda na nuvem: lê o plano, confere o
"previu × fiz", testa ajustes no motor de projeção e deixa **sugestões** num card do `/resumo`. A
revisão **não muda nada sozinha**. Cada sugestão tem os botões Aplicar e Recusar, e a sua decisão
volta para a rotina no mês seguinte. É a memória dela: o que foi recusado não volta sem motivo novo.

As instruções da rotina ficam em [`routines/monthly-review.md`](routines/monthly-review.md) e são
lidas do repositório a cada execução, então dá para ajustar a estratégia com um commit, sem mexer
na rotina.

**As alavancas são uma lista fechada** (`SuggestionKind`): orçamento de categoria, mês ou valor
de meta, [reforço de meta](#reforço-de-meta), amortização do bolso num mês, e `NOTE` (conselho sem mudança, como conferir uma caixinha
ou resgatar uma aplicação). Renda, financiamento e contas continuam só em `/premissas`.

**O impacto é do servidor, não do agente.** Ao receber a revisão, `PlanReviewUseCase.submit`
aplica cada mudança sozinha sobre o snapshot (`applyChanges`, função pura), reprojeta e guarda
quitação, menor caixa e reforço, antes e depois. Uma sugestão com id que não é do plano derruba a
revisão inteira. Uma revisão nova aposenta (`SUPERSEDED`) as sugestões pendentes da anterior,
porque elas foram medidas contra um plano que já mudou.

**Ela usa o MCP em modo revisão.** O mesmo `/api/mcp` das
[conversas](#claude-nas-conversas-mcp), aberto com o token da rotina, traz todas as leituras e
simulações, mais `submit_review`, que entrega o resumo e até 8 sugestões. As ferramentas que gravam
não existem nesse modo: a rotina roda sem ninguém para aprovar, então a trava fica no servidor, não
no prompt. Com os lançamentos à vista, ela explica cada desvio, separa a folga que se repete da
renda extra e aponta repetido, conta fixa contada duas vezes e assinatura não cadastrada.

Ela chama por [`routines/plano.sh`](routines/plano.sh), um `curl`: é assim que o proxy da nuvem
anexa o token sem o agente ver. **Não adicione o conector das conversas à rotina.** Ele grava no
plano, e lá não há quem aprove.

As rotas antigas (`GET /api/agent/review`, `POST /api/agent/simulate` e `POST /api/agent/review`,
em centavos) continuam de pé como reserva.

**O token** é gerado em `/dispositivos` → Rotina do Claude e aparece uma vez só. Ele é um
`devices` com `kind = AGENT`: mesmo hash, mesma expiração por 90 dias sem uso, mesma revogação dos
relógios. O tipo é conferido na autenticação, então o token da rotina não abre `/api/watch`, o
do relógio não abre `/api/agent` nem o MCP, e no MCP o da rotina só abre o modo revisão. Ele também só enxerga o plano de quem o gerou, nunca os outros.
Gerar outro revoga o anterior.

**Configurar a rotina** (uma vez):

1. Conecte o GitHub à conta do Claude (`/web-setup` no Claude Code), para a rotina clonar o repo.
2. No ambiente da rotina em claude.ai/code (ícone de nuvem acima da caixa de mensagem → passe o
   mouse no ambiente → engrenagem), em **API credentials** → **Add credential**: tipo Bearer,
   **Allowed websites** com o domínio do app e o token como **Value**. O proxy da nuvem anexa o
   token às requisições para esse domínio, e o agente nunca o vê. Esse caminho também libera o
   domínio na rede, sem mexer em **Network access**. Sem API credentials (planos Team ou
   Enterprise), use as variáveis `PLANO_AGENT_TOKEN` e, se a URL mudar, `PLANO_API_URL`, e
   adicione o domínio em **Network access** → **Custom**.
3. Crie a rotina com `/schedule`: cron `0 12 2,28 * *` (dias 2 e 28, 9h em São Paulo), prompt
   "Leia `routines/monthly-review.md` e siga as instruções".

**Uma rotina, dois momentos.** No dia 28 ela compara o PicPay com os lançamentos, enquanto o mês está
aberto, deixa uma sugestão com o que conferir e diz quanto de fatura descontar na virada. No dia 2,
com o mês fechado, faz a revisão. O PicPay entra pelo conector do claude.ai, só com as ferramentas de
consulta, e é o **único** conector ligado a ela.

Se a virada do mês ainda não foi feita, a rotina do dia 2 só deixa um lembrete: com os saldos velhos,
qualquer sugestão sairia de números errados.

## Claude nas conversas (MCP)

`/api/mcp` é um servidor MCP: liga o plano a qualquer conversa com o Claude, na web, no celular, no
desktop e no Claude Code. Dá para perguntar qualquer coisa do plano, mandar print de gastos para
lançar, corrigir, apagar, mexer nas premissas e fazer a virada.

**Conectar** (uma vez):

1. `/dispositivos` → Claude (conversas) → **Gerar token**. Ele aparece uma vez só.
2. Em claude.ai → Configurações → Conectores → **Adicionar conector personalizado**: a URL que o
   card mostra (`https://<dominio>/api/mcp`) e o token como **API key**, enviado em
   `Authorization: Bearer`. Se a tela pedir o cabeçalho inteiro, digite `Bearer ` antes do token.
3. Deixe as ferramentas que gravam em "pedir aprovação".

Só no Claude Code, sem passar pelo claude.ai:

```bash
claude mcp add --transport http plano https://<dominio>/api/mcp --header "Authorization: Bearer <token>"
```

| Grupo              | Ferramentas                                                                                                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ler                | `get_overview`, `get_month`, `list_transactions`, `get_projection`, `list_goals`, `get_assumptions`, `get_history`                                                                                                                                  |
| Testar, sem gravar | `simulate_changes`, `preview_transactions`, `preview_month_turnover`                                                                                                                                                                                |
| Lançamentos        | `create_transactions`, `update_transaction`, `delete_transactions`                                                                                                                                                                                  |
| Metas              | `save_goal`, `delete_goal`, `resolve_pending_goal`                                                                                                                                                                                                  |
| Premissas          | `save_category`, `save_recurring_item`, `save_cash_account`, `save_investment`, `update_income`, `update_financing`, `update_fgts`, `update_yield_policy`, `set_reserve_target`, `set_savings_boost`, `set_extra_amortization`, `delete_assumption` |
| Virada e revisão   | `settle_month`, `reopen_month`, `decide_suggestion`                                                                                                                                                                                                 |

O que vale saber antes de mexer:

- **O print não chega ao servidor.** O Claude lê a imagem na conversa e manda os gastos prontos.
- **O dinheiro atravessa em reais**, e só ali: `presenters.ts` converte na saída, a operação na
  entrada.
- **Edição é parcial.** A ferramenta lê o que existe, aplica o que veio e regrava. Por isso os
  campos de `app/operations/schemas.ts` não têm valor padrão: no Zod 4 um campo omitido com padrão
  volta preenchido e apagaria o que estava gravado.
- **Lote é tudo ou nada**, e lançamento com mesma data, valor e tipo de um existente é recusado até
  vir com `allowDuplicate`. É o que segura print sobreposto e reenvio depois de timeout.
- **Toda gravação devolve o antes e o depois**, e a exclusão devolve o que apagou.
- **A confirmação é do Claude, não do servidor.** `instructions.ts` manda mostrar e esperar o ok, e
  toda ferramenta que grava vai marcada como destrutiva para o cliente pedir permissão. O servidor
  não tem como provar que você viu a lista.

**O token** é um `devices` com `kind = CONNECTOR`: mesmo hash, mesma expiração por 90 dias sem uso,
mesma revogação. É o mais forte dos três, porque **lê e altera o plano inteiro**; o do
relógio não abre o MCP, e o da rotina só abre o modo revisão, sem gravar. Gerar outro revoga o anterior, e como o claude.ai não deixa trocar o
token de um conector, é preciso remover e adicionar de novo.

## Configuração

1. **Banco** — crie um projeto no [Neon](https://neon.tech) (free tier) e copie a connection string.
2. **Google OAuth** — Google Cloud Console → Credentials → OAuth client ID → Web. Redirect URIs:
   - `http://localhost:3000/api/auth/callback/google`
   - `https://<dominio-real>.vercel.app/api/auth/callback/google`

   O domínio tem que ser copiado do painel da Vercel depois do primeiro deploy, não deduzido do
   nome do projeto: se o subdomínio já estiver tomado por outra pessoa, a Vercel entrega um nome
   diferente do que você pediu.

3. **Env** — copie `.env.example` para `.env` e preencha. `AUTH_SECRET` e `CRON_SECRET` já vêm
   gerados no `.env` local.
4. **Migração e seed**:

```bash
npm run db:migrate && npm run db:seed
```

O seed cria o usuário do **primeiro** e-mail de `ALLOWED_EMAILS` e o plano com os dados reais da
planilha. É idempotente: rodar de novo com plano existente não faz nada. É o único plano que vem
de script — os outros nascem vazios no primeiro login (veja [Multiusuário](#multiusuário)).

5. **Primeiro snapshot de taxas**:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/market-rates
```

## Scripts

| Comando                                          | O que faz                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `npm run dev`                                    | servidor de desenvolvimento                                                         |
| `npm run test`                                   | testes (motor de projeção, IR da PLR, fechamento do mês, provider do BCB)           |
| `npm run typecheck` / `npm run lint`             | verificação estática                                                                |
| `npm run db:generate` / `db:migrate` / `db:seed` | migrações e carga inicial                                                           |
| `npm run watch:install -- IP:PORTA`              | testa, gera o APK do relógio e instala por ADB ([Relógio](#relógio-galaxy-watch-8)) |

## Telas

`/resumo` (capa e alertas) · `/mes/virada` (a virada do mês) · `/mes` (lançamentos, orçamento,
navegação entre meses, fechamento do mês e a série "previu ×
fiz") · `/metas` · `/projecao` (gráfico e tabela) · `/premissas` (tudo editável) · `/aparencia` ·
`/dispositivos` (parear e revogar relógios, gerar o token da rotina mensal).

No celular: barra inferior com quatro destinos e o botão central de novo lançamento, que abre uma
folha de baixo. No desktop: rail vertical de ícones à esquerda. Design em Fluent 2, a linguagem
visual do Microsoft Teams.

## Multiusuário

Cada pessoa tem **um plano**, e todo o resto pendura nele: as tabelas descem de `plans` por
`ON DELETE CASCADE`, e o índice `uq_plan_per_user` faz valer o "um por pessoa" que antes só
existia no código.

O isolamento não depende de lembrar de filtrar: toda página e toda action começa por
`resolvePlanContext()`, que resolve o plano **pela sessão** — nunca por um id vindo do cliente —
e ainda reconfere `existing.planId` antes de gravar ou apagar.

**Para convidar alguém:** acrescente o e-mail em `ALLOWED_EMAILS` e publique. No primeiro login,
o evento `createUser` do Auth.js cria um plano vazio (as três linhas obrigatórias — `plans`,
`income_settings`, `yield_policies` — mais seis categorias de gasto) e a pessoa preenche o resto
em `/premissas`. Ninguém precisa de terminal nem de você.

As categorias iniciais nascem com **orçamento zero** de propósito: chutar o orçamento de outra
pessoa produz um número inventado que parece oficial. Os medidores tratam zero como 0%, então
nada aparece estourado no primeiro dia.

Se o evento falhar — ou se a conta veio do seed, que cria a linha em `users` antes do login —
`/sem-plano` oferece um botão que refaz a mesma chamada. O caso de uso é idempotente, e o índice
único decide a corrida entre duas abas abrindo o app ao mesmo tempo.

## Premissas e limites conhecidos

- **TR desligada por padrão.** A planilha assume TR = 0, e é assim que o teste-ouro reproduz os
  números dela. Mas em ago/2026 a TR está em ~0,17% ao mês, o que em 420 meses **não** é
  desprezível. O interruptor está em `/premissas` → Financiamento, e ligá-lo deixa o plano mais
  pessimista e mais realista.
- **Correção das aplicações até o vencimento** usa o indexador constante contra o snapshot atual e
  uma alíquota única de IR, em vez da tabela regressiva. Melhor que o valor de face da planilha,
  mas ainda é projeção. Vale igual para as contas de caixa: uma caixinha com menos de 180 dias paga
  22,5% de IR, não os 15% configurados.
- **O saldo das contas de caixa é digitado, não lido.** Não há integração com banco, e a sobra não
  vai sozinha para as caixinhas: você transfere e confere na virada. Se `checked_on` está velho, a
  projeção começa de um caixa velho — `/resumo`, `/mes` e `/premissas` avisam.
- **Saldo avulso no meio do mês erra de um jeito ou de outro.** Sem o mês anterior fechado, o plano
  descarta a sobra prevista do mês inteira. Com ele fechado, supõe que o saldo não tem nada do mês —
  e uma retirada para meta feita antes da conferência conta duas vezes. A tela de edição avisa; a
  virada evita os dois.
- **O primeiro mês projetado não rende.** O caixa de abertura só capitaliza a partir do segundo mês,
  então a projeção fica sempre um mês de rendimento abaixo (uns R$ 460 com R$ 64 mil em caixa). É o
  erro conservador, e mexer nele muda os números do teste das contas de caixa.
- **A conferência da virada é aproximada.** O rendimento é estimado (dias corridos sobre 365, à
  taxa de hoje) e o saldo anterior pode ter sido conferido no meio do mês. A tela mostra a
  diferença entre o guardado e a sobra, mas não impede fechar — se os dois discordam, o plano
  acredita no saldo, que é o que existe de verdade no banco.
- **O FGTS é projetado, não lido.** O saldo cresce por 8% do bruto + 3% a.a.; distribuição de
  resultados, mudança de emprego e saque-aniversário não existem no modelo. Confira o saldo real no
  app da CAIXA e atualize junto com as caixinhas.
- **O saldo devedor é calculado, não conferido.** A projeção alcança as parcelas pagas antes do
  primeiro mês projetado aplicando a mesma matemática do contrato, mês a mês, a partir de
  `principal`. Bate com o extrato enquanto tudo for pago em dia e pelo valor previsto; um atraso ou
  uma amortização feita fora do app não aparecem.
- **Juros ao mês = taxa anual ÷ 12**, sem capitalizar — é a convenção do contrato da CAIXA, e é o
  que reproduz os R$ 1.659,67 de juros da primeira parcela.
- **Divergência de centavos.** A planilha calcula em ponto flutuante sem arredondar; aqui tudo é
  inteiro em centavos. A amortização SAC, por exemplo, é R$ 619,047619 lá e R$ 619,05 aqui. O
  teste-ouro tolera R$ 2 ao longo dos 84 meses.
- **Pergunta em aberto do plano:** se ITBI e registro entram no financiamento ou saem do bolso.
  Muda cerca de R$ 10 mil e é a maior incerteza do modelo hoje.

## Fora do escopo desta versão

Import de CSV/extrato, rota de API para lançar gastos pelo agente, mais de um plano por pessoa,
convite por link (hoje se convida editando `ALLOWED_EMAILS`), testes end-to-end.

**Reconciliação por lançamento.** A virada compara o total guardado com a sobra, mas não diz qual
lançamento faltou — isso continua sendo olho no olho.
