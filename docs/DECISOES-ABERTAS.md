# LifeBox — decisões pendentes

Lista do que ainda precisa de uma definição da LifeBox para o sistema ficar
fiel à operação de vocês.

**Nada aqui está travando o desenvolvimento.** Cada item já tem um padrão
adotado, e todos eles são configuráveis: quando a resposta vier, muda no
cadastro, sem precisar de nova versão do sistema. O que importa é responder
antes de entrar em produção, para não começar com número errado.

Ordenado por urgência.

## Onde cada coisa está (07/10/2026)

**Valor que a LifeBox digita na tela** — não espera nada de nós, e não precisa
ser decidido agora: a lista de cidades (item 1), o preço do breakfast Large
(2), o unitário do Personalizado (5) e o estoque de bags (10). O sistema roda
com o padrão adotado até alguém abrir a tela e corrigir.

**Ainda é pergunta, e não campo:** qual valor a equipe prefere digitar no
preço do plano (item 4). Não trava nada, mas também não se resolve sozinho no
cadastro.

As 5 refeições do Super Detox (item 3) **viraram cadastro em 07/10/2026**: o
campo existia no banco e não existia na tela, então a resposta dependia de uma
migration. Agora é um número no formulário do adicional.

**Resolvidos:** ticket médio (9) e retirada pelo link (12).

---

## 1. Lista oficial de ZIP codes atendidos ⚠️ mais urgente

> **Status:** cadastro. A LifeBox preenche em Configurações › ZIP Codes, por
> cidade. Hoje há 55 CEPs, **todos em Boston e East Boston** — quem estiver
> fora é recusado no link, então é o item que mais atrasa o uso real.
>
> **Aconteceu de verdade (09/11/2026):** no teste de vocês, o endereço "16
> Irving St, 01702" (Framingham) não fechou pedido, porque 01702 não está
> cadastrado. O sistema estava certo em recusar; o que estava errado era
> recusar **em silêncio**, e isso já foi consertado — hoje a tela diz "não
> entregamos neste ZIP ainda" assim que o CEP é digitado. Mas Framingham
> continua fora até a lista entrar.


**O que precisamos:** a lista completa dos CEPs que vocês atendem, e a rota de
cada um (Boston, Marlborough ou South Shore).

**Por quê:** é o ZIP que decide se o link público deixa a pessoa fechar o
pedido ou mostra "fora da área de entrega". Com a lista errada, o sistema
recusa cliente bom.

**Ficou mais fácil:** vocês não precisam mais levantar CEP por CEP. Na tela de
Configurações, basta digitar o **nome da cidade** e o sistema traz todos os CEPs
dela de uma vez — Framingham, por exemplo, tem 5. Depois dá para trocar a rota
de qualquer CEP individualmente, já que as rotas não são estritamente
geográficas.

Então o que precisamos de vocês é só a **lista de cidades** que atendem, e a
rota de cada uma. As 27 cidades que aparecem na planilha da W37 renderiam
cerca de 84 CEPs automaticamente.

**Como estamos agora:** o ambiente está com a lista vazia, o que significa que
o link público recusaria qualquer pedido. É o estado correto — melhor vazio do
que com CEP errado —, mas precisa ser preenchido antes de ir ao ar.

Cidades que apareceram na W37, por rota:

| Rota | Cidades |
|---|---|
| Boston | Revere, Watertown, Cambridge, Somerville, Malden, Everett, Peabody, Beverly, Woburn, Billerica, Lowell, Dracut |
| Marlborough | Framingham, Marlborough, Westborough, Northborough, Worcester, Milford, Medway |
| South Shore | Ashland, Hanover, Rockland, Weymouth, Whitman, Fall River |
| Pick-up | Holliston, Whitinsville |

Confiram se a lista de cidades está completa — a planilha mostra só quem
pediu naquela semana, então pode faltar cidade que vocês atendem e não teve
pedido na W37.

---

## 2. Preço do breakfast extra no tamanho Large

> **Status:** cadastro. Editável em Catálogo › Planos e preços.


**O que precisamos:** confirmar se é **$6.26** ou **$5.15**.

**Por quê:** os dois materiais que recebemos discordam. O documento de regras
diz $6.26; a tela de catálogo aprovada mostra $5.15.

**Como estamos agora:** usando **$6.26**, o valor do documento de regras.

Para referência, os outros extras não têm conflito:

| Extra | Small (faixa 5) | Small (faixa 10) | Large (faixa 5) | Large (faixa 10) |
|---|---|---|---|---|
| Refeição | $11.20 | $10.75 | $13.01 | $12.59 |
| Breakfast | $4.30 | $4.23 | **a confirmar** | **a confirmar** |

---

## 3. As 5 refeições do Super Detox

> **Status:** cadastro. Em Catálogo › Adicionais, o campo "Refeições do menu
> incluídas no kit". Zero = o kit não leva prato do menu; acima de zero, o
> cliente escolhe essa quantidade de pratos da semana e eles entram na folha
> da cozinha.


**O que precisamos:** confirmar como funciona.

**Por quê:** o documento de regras dizia que ainda não estava definido. Na
planilha da W37 encontramos um caso real (South Shore, pedido 2) em que a
cliente do Super Detox **escolheu 5 pratos do cardápio da semana**, listados um
a um, junto das 20 juices e das 5 sopas.

**Como estamos agora:** seguindo o que a planilha mostra — o cliente escolhe as
5 refeições do menu da semana, e **elas entram na folha da cozinha**, porque
são pratos que precisam ser produzidos.

Isso é diferente do que o documento de regras sugeria (tratar tudo como item de
estoque). Se a leitura estiver certa, é só confirmar. Se o kit tiver refeições
fixas, nos digam quais.

---

## 4. O que aparece no campo de preço do catálogo

**O que precisamos:** decidir o que vocês preferem digitar ao editar o preço de
um plano.

**Por quê:** existem dois números para o mesmo plano. O 5 Meals Small, por
exemplo, é **$56.00** antes dos impostos e **$69.92** no total que o cliente
paga (com os 7% e os $10 de entrega).

**Como estamos agora:** o sistema guarda o valor sem imposto.

Nossa sugestão é vocês digitarem **$56.00** e a tela mostrar, logo abaixo e
ao vivo, "cliente paga $69.92". O motivo: o valor final muda sozinho quando o
pedido é retirada em vez de entrega, e mudaria de novo se a taxa de 7% mudasse.
Se o sistema guardasse o valor final, mexer na taxa alteraria o preço de todos
os planos sem vocês perceberem.

Se for mais natural pensar pelo preço de anúncio, colocamos um botão "digitar
preço final" que faz a conta ao contrário. Só precisamos saber qual dos dois
vocês querem ver primeiro.

---

## 5. Preço unitário do Pedido Personalizado

> **Status:** cadastro. Editável em Catálogo.


**O que precisamos:** o valor de cada refeição avulsa, por tamanho.

**Por quê:** pedidos fora da estrutura dos planos são comuns — na W37 teve
gente pedindo 4, 6, 8, 12 e 16 refeições, e até tamanhos misturados no mesmo
pedido.

**Como estamos agora:** usando **Small $9.30** e **Large $11.50**, que são os
valores que apareciam na tela aprovada. Não temos confirmação de que são reais.

**18/12/2026 — virou problema.** Ninguém trocou o valor, e o Personalizado
passou a sair mais barato que os planos: 11 Small davam $119.46 e o plano de
10, $124.97. A refeição custa $10.75 no plano de 10 e $11.20 no de 5; o
Personalizado, $9.30. Na W50 e na W51 foram 16 pedidos Personalizados, e o
link oferece a opção ao cliente. A conta do sistema está certa: o que falta
é o valor. O Catálogo agora avisa quando o Personalizado fica abaixo de algum
plano e diz o mínimo por tamanho (hoje $11.20 Small e $13.01 Large). **Quem
decide o valor é a LifeBox**, em Catálogo › Planos e preços › Pedido
Personalizado. Pedido já lançado não muda: guarda o preço da hora (§2).

---

## 6. Retirada (pick-up) cobra a taxa de entrega?

**Como estamos agora:** **não cobra.** Quem retira na cozinha não paga os $10.

Se estiver errado, é um clique para inverter.

---

## 7. Quantidade padrão de bags térmicas por pedido

**Como estamos agora:** **1 bag por pedido**, editável pedido a pedido.

Na planilha da W37 a quantidade varia entre 1 e 2, sem uma regra visível — não
acompanha o tamanho do plano. Se existir uma regra (por exemplo, 2 bags acima
de 10 refeições), nos digam que o sistema passa a sugerir sozinho.

---

## 8. Tamanho Medium

**Como estamos agora:** **cadastrado e desativado.**

Ele não consta nas regras oficiais, mas aparece em pedido real da W37
(Marlborough, "10 MEALS MEDIUM"). Deixamos cadastrado para não perder o
histórico, e desativado para não aparecer como opção em pedido novo.

Se o Medium voltar a ser vendido, basta reativar.

---

## 9. Cálculo do ticket médio ✅ resolvido

**Decidido em 07/10/2026:** **valor já recebido ÷ pedidos pagos.**

**Por quê:** os dois materiais usam fórmulas diferentes, e dão números bem
distintos. Na semana W38 do exemplo:

| Conta | Resultado |
|---|---|
| Valor total dos pedidos ÷ número de pedidos | $125.68 |
| Valor já recebido ÷ pedidos pagos | $143.51 |

**Como ficou:** é o que o Overview já fazia — a conta do documento do projeto.
Nada mudou no sistema; o que mudou é que deixou de ser provisório. O card
continua mostrando a divisão embaixo do número ("$574.02 ÷ 4 pagos"), para não
restar dúvida de qual conta é aquela.

A outra conta continua saindo de `fn_overview` como `ticket_por_pedido_cents`,
sem consumidor. Fica lá porque tirá-la custaria reescrever a função inteira
para apagar uma chave de JSON — e porque é ela que responde "e se fosse pela
outra conta?" sem ninguém precisar recalcular à mão.

---

## 10. Estoque total de bags térmicas

> **Status:** cadastro. Editável na tela de Bags.


**O que precisamos:** quantas bags vocês têm no total.

**Como estamos agora:** zero. O sistema já calcula quantas estão na rua a partir
das entregas e devoluções; só falta o total para mostrar quantas estão em casa.

---

## 11. Confirmação automática de comprovante

**Como estamos agora:** **modo sombra ligado**, como o documento de regras pede.

O sistema analisa o comprovante e decide, mas **quem confirma é a equipe**.
Depois de algumas semanas comparando as duas decisões, vocês nos dizem se pode
passar a confirmar sozinho.

---

## 12. Retirada pelo link público ✅ resolvido

**Resolvido na reunião de 22/09/2026:** o cliente escolhe no próprio link se
vai **receber** ou **retirar**.

Quem retira não paga a taxa de entrega e **não precisa estar numa região
atendida** — faz sentido: quem se dispôs a buscar não deveria ser recusado por
morar longe. A tela mostra o horário de retirada que está em Configurações.

Quem vai receber continua preso ao ZIP, como antes.

---

## 13. Quantas vezes a mesma pessoa pode tentar pelo link

**Como estamos agora:** por número de WhatsApp, **6 consultas de cadastro a
cada 10 minutos** e **3 pedidos a cada 30 minutos**. Por conexão, 30 e 12 —
mais folgado porque muita gente divide o mesmo IP na rede de celular, e um
limite curto ali derrubaria cliente de verdade.

O limite existe porque o link é aberto: sem ele, alguém poderia ficar testando
números para descobrir quem é cliente de vocês. Os números acima são folgados
para uso normal — ninguém preenche três pedidos em meia hora sem querer. Se
atrapalharem em alguma campanha, a gente afrouxa.

---

## 14. A semana pertence ao mês da entrega

**Como estamos agora:** no Overview, uma semana entra no mês em que ela
**entrega** — o domingo.

Setembro de 2026, por exemplo, é W36 a W39: a W36 entrega dia 06/09 e a W40 já
entrega em outubro. É o que faz a visão mensal fechar exatamente com a soma das
semanas; contando por dia corrido, a semana virada de mês cairia metade em cada
um e nenhum dos dois fecharia.

Se vocês pensam o mês de outro jeito — por exemplo, pelo dia em que o pedido
entrou — nos digam, porque muda os números do fechamento.

---

## 15. Número de telefone do Brasil no link público

**Como estamos agora:** o link aceita **número dos EUA** (+1 com DDD) **e do
Brasil** (+55 com DDD). Qualquer outro país é recusado.

O Brasil entrou porque quem chegou há pouco em Boston costuma manter o número
de lá no WhatsApp — e é o WhatsApp que liga a pessoa ao pedido e ao
comprovante. Recusar esse número fecharia a porta para parte do público de
vocês.

A **entrega** não muda: o endereço continua tendo que estar numa região
atendida. O telefone é só o canal de conversa.

Se aparecer cliente de outro país, é só dizer — cada país precisa da regra do
formato dele, senão o sistema grava número que não existe.

---

## 16. Total Pedidos conta pedidos; Novo e Renovação contam pessoas

**Como estamos agora:** desde que o mesmo cliente pode ter mais de um pedido na
semana, os dois números deixaram de ser a mesma coisa.

- **Total Pedidos** conta **pedidos**.
- **Novo Pedido** e **Renovação** contam **pessoas** — quem pede duas vezes
  continua sendo uma pessoa nova, não duas.

Quando alguém pede duas vezes, a tela mostra "8 pedidos, de 7 clientes". Não é
erro de conta: são duas perguntas diferentes, e as duas importam. O dinheiro
soma os dois pedidos, sempre.

Se vocês preferirem que Total Pedidos conte clientes, é uma linha — mas aí o
número deixa de bater com a quantidade de sacolas que sai no domingo.

---

## 17. O cutoff está em SEXTA, e a regra diz quinta ⚠️ decidir esta semana

> **Status:** cadastro, um clique. Configurações › Cutoff.

**O que o sistema está fazendo agora:** a faixa do link público diz
*"order by Friday 6:00 PM"*, e fecha mesmo na **sexta às 18h** (fuso de
Boston). Conferido no banco: o cutoff da W46 está gravado em
sexta, 13/11, 18h.

**O que o documento-mestre e o site de vocês dizem:** quinta às 18h. O site
mostra *"Order by Thursday 6 PM ET"*.

**Por que não mudamos sozinhos:** o cutoff é cadastro de vocês, e mexer nele
agora **fecha o link um dia mais cedo numa semana que já está aberta**, com
cliente podendo estar pedindo. Essa decisão é de vocês, não nossa.

- Se o certo é **quinta**: mudem em Configurações › Cutoff. O sistema realinha
  as semanas que ainda não terminaram e deixa as fechadas como estão.
- Se vocês mudaram para **sexta de propósito**, é só nos dizer — aí atualizamos
  o documento e o site, que é o que está desencontrado.

Enquanto houver diferença, quem lê o site e quem lê o link recebem prazos
diferentes.

**O sistema obedece ao que está cadastrado, e isso está provado.** Em
09/11/2026 a bateria de testes rodou contra o banco de vocês e passou inteira
com a **sexta** que está lá: o cutoff cai no dia e na hora cadastrados, no fuso
de Boston, e continua 18h local no horário de verão e no de inverno. Então não
há nada a consertar no sistema — a única coisa desencontrada é o cadastro
contra o que o site e o documento dizem, e essa escolha é de vocês.

---

## 18. Fotos e informação dos pratos — os quatro menus no sistema, faltam detalhes

> **Status:** cadastro. Catálogo › Pratos.

O link público já mostra foto, selos (Gluten-Free, Low Carb…), macros
(Cal/Prot/Carbs/Fat) e alérgenos ("Contém:") em cada prato — do mesmo jeito
que o site de vocês. O que falta é o **conteúdo**. Conferido em 09/11/2026:

| Informação | Preenchida |
|---|---|
| Foto | **0** de 21 pratos |
| Calorias e macros | 1 de 21 |
| Selos (tags) | 4 de 21 |
| Alérgenos | 1 de 21 |

Os adicionais também estão sem foto (0 de 6). Por isso o link mostra o quadro
cinza de "sem foto": não é falha do sistema, é campo em branco. As fotos do
site de vocês servem — o upload é na própria tela do prato.

### O que chegou em 02/12/2026, e o que ainda falta

Vocês compartilharam a planilha **"Nutritional Facts menu 2026"**. Ela resolve
boa parte do item, e deixa três coisas pendentes:

**1. As abas Menu C e Menu D estão vazias**, e vocês confirmaram que é porque
ainda estão montando — está tudo certo, era só confirmar. (O PDF que chegou por
WhatsApp era a exportação da aba Menu D; veio em branco por isso, não por falha
de envio.) O ciclo roda **quatro** menus (§4), e a planilha tem dois.

> **O que fizemos enquanto isso:** o Menu A entra também no Menu 3 e o Menu B no
> Menu 4, repetidos. Assim nenhuma semana abre o link sem prato — o que
> aconteceria, sem aviso nenhum, nas semanas de 14/12 e 21/12. Quando vocês
> preencherem C e D, é só avisar que trocamos.

**2. Os 10 pratos do Menu Brasileiro estão sem macros**, nos dois menus. Os
pratos entram assim mesmo e o cartão simplesmente não mostra a linha de
nutrição. É só preencher na planilha ou na tela do prato.

**3. As fotos: resolvido no mesmo dia.** ✅ Vocês compartilharam a pasta
"LifeBox · Fotos dos Menus" e as **40 fotos já estão no sistema**, ligadas aos
pratos. O link público mostra todas.

> Elas foram reduzidas para a web: eram PNG de até 3 MB cada, e o cartão mostra
> 20 pratos por página — seriam 60 MB para o cliente baixar no celular antes de
> ver o primeiro prato. Ficaram com a mesma imagem, só mais leves: 80,8 MB no
> total viraram 4,7 MB. Quando vocês mandarem as fotos dos Menus C e D, é o
> mesmo caminho e não dá trabalho nenhum.

### O que chegou em 07/12/2026 ✅ os quatro menus no sistema

Vocês completaram os **Menus C e D** na planilha, e eles já estão no sistema:
o C entra na semana de **14/12** (W51) e o D na de **21/12** (W52), no lugar
da repetição de A e B. Foram 40 pratos novos e 30 fotos novas, reduzidas como
as primeiras. A semana em andamento (W50, Menu B) não mudou — inclusive a
ordem que vocês deram aos pratos dela continua igual.

**O que ainda falta, para vocês completarem quando puderem:**

| O que | Onde |
|---|---|
| ~~Fotos dos brasileiros de C e D~~ | ✅ chegaram no mesmo dia, 07/12/2026, e já estão no link. |
| **Macros do Menu Brasileiro** | os 20 pratos brasileiros, nos quatro menus. O cartão esconde a linha de nutrição enquanto isso. |
| Macros incompletos | Moqueca (Large sem gordura), Panqueca de carne moída sem glúten (sem Small), Panqueca de chocolate (sem Large), Overnight oats e Waffles de pão de queijo (sem nenhum). |

**Três coisas na planilha que parecem engano — vale conferir:**

1. **Yakissoba de frango, Large: 47,6 g de gordura.** O Small tem 7,43 g, e
   nenhum outro prato passa de 41 g no Large. Entrou como está na planilha.
2. **A Tilápia grelhada do Menu D usa a mesma foto da Tilápia assada do Menu
   B** (o link da foto é o mesmo nas duas linhas).
3. **O Egg muffins do Menu C usa a mesma foto dos Copinhos de ovos do Menu
   A.** Se for o mesmo prato, está certo; se não, falta a foto dele.

Corrigir é na planilha (e nos avisar para rodar de novo) ou direto na tela do
prato, em Catálogo › Pratos — o que vocês mudarem na tela não é desfeito
quando a planilha roda de novo.

E uma observação que não é problema, é escolha de vocês: a planilha dá macros
**separados para Small e para Large** (o Frango teriyaki tem 415 kcal no Small e
630 no Large). O sistema guardava um número só por prato — foi mudado para
guardar os dois, e o cliente passa a ver o do tamanho que ele escolheu.

---

## 19. Breakfast e refeição viraram etapas separadas ✅ feito

> **Status:** feito em 09/11/2026, a pedido de vocês. Desvio consciente do
> protótipo aprovado (cartão 6b), registrado aqui.

O protótipo tinha uma página só para escolher os pratos. No teste de vocês os
breakfasts apareceram no meio das refeições, e dava para seguir com **4 de 5
refeições e 0 de 5 breakfasts** — o pedido fechava faltando cinco breakfasts
pagos, e a cozinha montaria a sacola incompleta sem ninguém notar.

Agora o link segue o seu site: **Menu da semana → Breakfasts e snacks →
Extras e adicionais**, cada um numa página, com "Passo 3 de 6", a contagem da
etapa ("0 de 5 breakfasts") e o botão travado até a conta fechar, dizendo o que
falta. Passar do limite continua valendo e é cobrado como extra.

Na revisão, refeições e breakfasts aparecem em blocos separados com a cota ao
lado — e o bloco de breakfast aparece **mesmo vazio** quando o plano tem cota,
para dar para ver o que falta.

---

## 20. Cardápio aberto, só para olhar — dois pontos para vocês decidirem

> **Status:** a página está pronta (pedido de vocês, 07/12/2026). O endereço
> fica em **Configurações › Link público**, logo abaixo do link de pedido.

Quem só quer ver os pratos não precisa mais começar pelo telefone. A página
mostra o cardápio da semana — foto, descrição, informação nutricional de cada
tamanho, alérgenos — e tem o botão **"Quero fazer meu pedido"**, que leva ao
link de pedido no mesmo idioma.

Fizemos duas escolhas provisórias, e as duas são de vocês:

**1. Sem preço.** No link de pedido o preço do plano só aparece depois que a
pessoa escolhe o tamanho, e o valor final muda se ela recebe em casa ou retira.
Um preço solto no cardápio poderia não bater com o que ela vai pagar.

> **O que precisamos saber:** querem os preços dos planos no cardápio? Se sim,
> qual: o preço base, ou já com tax e entrega?

**2. Depois do cutoff, mostra o cardápio que está sendo entregue.** Da sexta
à noite até domingo, a página continua mostrando o menu da semana que fechou,
com um aviso de que os pedidos encerraram e da data em que abre a próxima. O
menu da semana seguinte é outro (são quatro menus em rodízio), e ele ainda não
aparece nesse intervalo.

> **O que precisamos saber:** nesse intervalo, preferem já mostrar o cardápio
> da próxima semana? Dá para fazer — só não fizemos sem perguntar, porque muda
> o que o cliente vê no fim de semana.

---

## 21. Breakfast oferecido a todo plano, mesmo sem breakfast — um ponto de preço

> **Status:** feito em 07/12/2026, a pedido de vocês, para subir o ticket
> médio. Revoga a regra da reunião de 22/09/2026 ("breakfast só para plano
> que tem breakfast").

Quem escolhe um plano só de refeições agora também passa pela página
**Breakfasts e snacks**, antes dos adicionais. Lá aparece o aviso "Seu plano
não inclui breakfast, mas você pode adicionar qualquer um destes por $X cada.
É opcional", e o botão diz **"Sem breakfast — ver adicionais"** para quem não
quiser. Quem adiciona paga por unidade, e na conta aparece como **Breakfast
extra**.

O preço por unidade é o da tabela de **extras do próprio plano**, a mesma que
já cobrava o breakfast acima da cota. Hoje ela tem valores diferentes por
plano: o Small sai a **$4.30** no plano de 5 refeições e a **$4.23** no de 10.

> **O que precisamos saber:** está certo o breakfast avulso custar conforme o
> plano, como o extra? Se preferirem um preço único para qualquer plano, basta
> deixar o mesmo valor em todos os planos na tela de Catálogo — não precisa
> mudar o sistema.

Junto foi a **linha do Menu Brasileiro**: no pedido e no cardápio, os pratos
brasileiros vêm depois de uma linha verde com o título "Menu Brasileiro". É o
mesmo verde que marca o brasileiro na folha da cozinha.

---

## 22. Etiquetas das marmitas e das bags — quatro pontos

> **Status:** feito em 08/12/2026, nos modelos que vocês mandaram. Os quatro
> pontos abaixo não estavam nos modelos; seguimos o padrão indicado em cada um
> até vocês responderem.

Na **Produção** há o botão **Etiquetas das marmitas** (Avery 4×2", 10 por
folha). Sai uma etiqueta por marmita da semana, na ordem da folha da cozinha,
com as macros do tamanho daquela marmita. Na **Montagem** há o botão
**Etiquetas das bags** (Avery 2⅝×1", 30 por folha), uma por bag, na ordem
das rotas. Os dois abrem na mesma aba, e o "Voltar" devolve a tela como
estava. As duas páginas têm o campo **Começar na etiqueta**, para
aproveitar uma folha já usada em parte. Na impressão, escolha papel Carta
(Letter), escala 100% e margens "Nenhuma".

1. **Menu Brasileiro.** Os modelos cobrem só Classic e Breakfast. O brasileiro
   sai no desenho do Classic, com a instrução de aquecer, e com **"Brazilian"**
   no canto. Preferem que saia "Classic"?
2. **Pedido com mais de uma bag.** ✅ Respondido em 08/12/2026: **uma
   etiqueta por bag**. Cada uma traz o pedido inteiro e a numeração "1/2",
   "2/2", para quem entrega saber que falta uma sacola. O número de bags é o
   da folha de Montagem; pedido com 0 bags (pick-up) ainda leva uma etiqueta
   com o nome.
3. **Adicionais na etiqueta da bag.** Sai o nome do adicional em inglês, como
   está no Catálogo ("3 DETOX JUICES"; o pacote "5 Juices" sai "5 JUICES", sem
   o "1" grudado na frente). Kit com sabores (por exemplo, 20 sucos
   divididos por sabor) mostra só o kit, não cada sabor.
4. **Prato sem informação nutricional.** A etiqueta sai sem a faixa, como
   vocês pediram, e a página de impressão lista quais pratos estão assim. Hoje
   são os 20 brasileiros: as macros deles não vieram na planilha (item 18).

---

## 23. Base de clientes da planilha — o que entra e o que fica de fora

> **Status:** pronto para importar em 08/12/2026, a pedido de vocês, para o
> link já preencher os dados de quem é cliente.

A planilha "Últimos 6 meses" tem 261 linhas. Entram **255 clientes**: o link
os reconhece pelo WhatsApp e já preenche nome, endereço, cidade e notas de
entrega. Cliente que já estava no sistema não é sobrescrito; ganha só o que
estava em branco.

**Ficam de fora 6 linhas**, para vocês conferirem na planilha:

- **Linhas 17 e 180:** parecem números do Brasil sem o +55. O sistema não
  adivinha o país, porque um número errado faria o link nunca achar o cliente.
  Com o +55 na frente, entram.
- **Linhas 232, 236 e 239:** sem telefone. Na 232 há uma observação no lugar
  do número, e na 236 está escrito "South Shore".
- **Linha 87:** mesmo telefone da linha 177. Fica a 177, que tem o pedido mais
  recente.

O que a planilha tem e não vai para o cadastro:

- **ZIP:** a planilha não tem. O link pede no primeiro pedido e guarda.
- **Forma de pagamento:** no sistema ela é do pedido, não do cliente.
- **Semana do último pedido:** é histórico, e só existe junto com o pedido.
  Desde 30/12/2026 ela entra num campo à parte, só para a Reativação saber
  há quanto tempo a pessoa não pede (item 38); não vira pedido nem semana, e
  o Overview continua sem contá-la.

> **O que precisamos saber:** todos entram como **cliente ativo**. Com isso, o
> card "ativos sem pedido" do Overview passa a contar essa base inteira (hoje,
> perto de 200 na semana). Se preferirem, quem não pede há mais de N semanas
> pode entrar como **pausado**. Qual N?

---

## 24. Cancelar pedido, Skip e Cancelamento ✅ feito, com um ponto em aberto

Pedido da cliente, 08/12/2026: ela não achava onde excluir pedido nem onde dar
Skip ou Cancelamento no status do cliente.

- **Pedido não se exclui, se cancela.** Na Semana, abrindo o pedido, há
  **Cancelar pedido**. Cancelado, ele sai da produção, da montagem, das
  etiquetas e do faturamento, e continua no histórico. Se era o único pedido da
  pessoa na semana, ela vira Cancelamento e entra em Follow-up na seguinte,
  como na rotina de sexta.
- **Skip e Cancelamento ficam na ficha do cliente**, no bloco "Status da
  semana", para a semana corrente e a próxima. Quem tem pedido ativo na semana
  não tem os botões: cancele o pedido antes, senão a pessoa contaria fora do
  Total Pedidos com o dinheiro dentro do faturado.

> **O que precisamos saber:** pedido **pago** não se cancela pela tela, porque
> isso é estorno, com dinheiro de volta. Hoje o caminho é usar "Reverter" no
> pagamento e depois cancelar, e com isso o valor sai do faturado. Quando houver
> estorno de verdade, é assim que vocês querem registrar? Ou preferem um status
> "estornado" que apareça separado no Overview?

## 25. Promoções e cupom de desconto ✅ cupom feito, com três pontos

Pedido da cliente, 08/12/2026: de vez em quando fazem promoção, como na Black
Friday. Em 10/12/2026 o pedido ficou concreto: um **cupom** que a equipe
cadastra e divulga, e que o cliente digita.

**Como ficou** (decidido com a Nexla em 10/12/2026):

- O cupom é cadastrado em **Catálogo › Cupons de desconto**, só pelo
  Administrador: código, **percentual (10% off) ou valor fixo (US$ 15 off)**,
  descrição, e **ligado/desligado**.
- O desconto vale sobre as **refeições, antes do tax** — o plano, as
  refeições e breakfasts extras e os adicionais que pagam tax. O tax é
  calculado sobre o valor já com desconto. **Entrega e adicionais sem tax
  (sucos, detox) ficam com o preço cheio.**
- Valor fixo maior que as refeições zera as refeições, não o pedido inteiro.
- O cliente digita no **link**, na revisão do pedido; a equipe digita na
  **ficha de lançar pedido**. Código errado ou desligado avisa ali mesmo e o
  pedido segue sem desconto.
- O pedido guarda o código e o valor do desconto. Desligar o cupom depois
  **não muda** pedido já feito.
- Um cupom por pedido. O "valor alterado à mão" (item 28) continua
  existindo e, se usado, substitui o total — inclusive o do cupom.

Para Black Friday continua valendo também o caminho antigo: um adicional "Kit
Black Friday" com o preço promocional, desativado quando a promoção acabar.

> **Três pontos para vocês:**
> 1. **Validade e limite.** Hoje o cupom vale enquanto estiver ligado, para
>    qualquer pessoa, quantas vezes ela quiser. Querem data de início e fim,
>    limite de usos, ou "uma vez por cliente"?
> 2. **Overview.** Querem ver quanto foi dado de desconto na semana e quantos
>    pedidos usaram cada cupom?
> 3. **Escolham códigos difíceis de adivinhar.** Quem testa códigos no link
>    (VIP10, BLACK20…) acaba achando um curto. Um código como `LBNATAL26` é
>    tão fácil de divulgar quanto e muito mais difícil de chutar. Se um
>    código vazar, é só desligá-lo.

## 26. Clientes que pagam por mês — antes de construir

Pedido da cliente, 09/12/2026: alguns clientes pagam **uma vez por mês**, com
um valor diferente do semanal. Hoje o sistema cobra pedido a pedido, e cada
semana entra no faturamento da própria semana.

> **O que precisamos saber:**
> 1. O valor mensal é fixo por cliente, ou é um plano mensal no catálogo
>    (ex.: "10 refeições/semana, mês fechado por US$ X")?
> 2. A pessoa ainda escolhe os pratos toda semana pelo link?
> 3. Em que semana o dinheiro entra no faturamento: na do pagamento, ou
>    dividido pelas semanas do mês?
> 4. Se ela der Skip numa semana do mês, desconta ou não?

## 27. Status pelo quadro, observação, parceria e apagar pedido ✅ feito, com dois pontos

Pedidos da cliente, 09/12/2026, todos feitos:

- **Aguardando seleção** agora se enche sozinha: quem comprou nas **últimas 4
  semanas** (ou deu Skip na anterior) e ainda não pediu. Clicando no cartão,
  a equipe marca **Skip** ou **Cancelamento**, lança o pedido já com a pessoa
  escolhida, abre a ficha ou chama no WhatsApp. Quem está em Skip,
  Cancelamento ou Follow-up também muda por ali (clique no nome, embaixo do
  quadro).
- **Observação do pedido** na ficha do pedido (e ao lançar), que aparece em
  destaque na folha de Montagem — para coisas como quais sucos vão no kit.
- **Parceria**: o cliente pode ser marcado como parceiro no cadastro. Pelo
  link ele vê os preços normais e, no fim, "nada a pagar". O valor vai para o
  bloco de Parcerias do Overview, fora do faturamento. Um pedido já lançado
  também vira (ou deixa de ser) parceria pela ficha.
- **Apagar pedido**, só para o Administrador: some de tudo, como se nunca
  tivesse existido. Para quem só desistiu, continua valendo **Cancelar**, que
  deixa registrado que o pedido existiu.

> **Dois pontos para vocês:**
> 1. As **4 semanas** de "Aguardando seleção" estão numa configuração. Se
>    acharem que é pouco ou muito, é só pedir.
> 2. A **mensagem de WhatsApp** do pedido de parceria ainda sai com o mesmo
>    texto dos outros, com valor e instruções de pagamento. Querem um texto
>    próprio para parceiros?

## 28. Editar pedido lançado e alterar o valor à mão ✅ feito, com um ponto

Pedidos da cliente, 10/12/2026:

- **Editar itens**: na ficha do pedido, "✎ Editar itens" abre o pedido para
  acrescentar ou trocar prato, plano, tamanho ou adicional. O preço é
  recalculado e o **código continua o mesmo**. Se o pedido já estava pago e
  o total subiu, ele fica **Parcial**: o que foi pago continua no faturado e
  a diferença aparece como "falta $X" no quadro.
- **Alterar valor**: só o Administrador. Serve para o desconto que o sistema
  não sabe dar. O pedido fica marcado como **valor alterado**, na ficha e no
  cartão do quadro, com o valor que o sistema tinha calculado, quem alterou,
  quando e o motivo.

É um desvio consciente da regra "o preço é sempre calculado pelo sistema":
o calculado continua guardado ao lado, e a diferença fica visível.

> **Um ponto para vocês:** editar os itens de um pedido com valor alterado
> volta ao valor calculado, porque o desconto era para o pedido de antes. Se
> o desconto continuar valendo, é preciso alterar de novo. Preferem que o
> sistema tente manter o mesmo desconto em dólares?

## 29. Folha da cozinha numa página só e cor por proteína ✅ feito, com dois pontos

Pedidos da cliente, 11/12/2026:

- **Uma folha só.** A folha de Produção impressa cabe numa página Letter: o
  Menu Clássico em cima, Breakfast e Brasileiro lado a lado embaixo, como na
  planilha. O aviso de pedidos depois do cutoff vira uma linha no papel (os
  números impressos já os incluem); a lista completa continua na tela.
- **Cor por proteína.** A linha de cada prato sai com a cor da proteína:
  frango amarelo-claro, carne bovina azul-claro, peixes e frutos do mar
  verde-claro, peru rosa-claro, porco laranja-claro, com a legenda na folha.
  As cores e os nomes ficam em **Catálogo › Menus do ciclo › Proteínas** e se
  mudam na tela. A proteína de cada prato se escolhe no formulário do prato;
  os pratos atuais foram preenchidos pelo nome, e vale conferir.

> **Dois pontos para vocês:**
> 1. O **Menu Brasileiro** continua com o verde dele, e o **breakfast** sem
>    cor, como na planilha de vocês. Querem as cores de proteína nesses dois
>    também?
> 2. O **Kibe de quinoa** ficou sem proteína (é vegetariano, sai sem cor). Se
>    quiserem uma cor para vegetariano, é só escolher em Proteínas.

## 30. Ajustes de 11/12/2026 ✅ feito, com dois pontos

- **Etiqueta de breakfast** só sai quando o prato tem alguma informação
  nutricional cadastrada. Refeição continua saindo sempre.
- **KITCHEN NOTES** (as notas do cadastro do cliente) não saem mais na folha
  de Produção impressa e não aparecem para o perfil Cozinha. Continuam na
  tela do escritório.
- **Montagem:** a lista da cozinha tem só cliente, pedido e as notas do
  pedido (ex.: sabores do suco). Montado, bags, gelo, coletar e as notas de
  entrega ficam na lista do driver.
- **Overview** abre no período de hoje (abria na semana seguinte, vazia).
- **Data da entrega** saía um dia antes em alguns lugares (12/12 em vez de
  13/12). Corrigido.
- **Convite de usuário:** o sistema não manda e-mail. A tela agora diz isso e
  tem um botão para mandar o link pelo WhatsApp.
- **Descontos cadastrados:** em Catálogo › Descontos o Administrador cria os
  descontos (nome, % ou $). Cada um é só da equipe ou vale também como cupom
  no link. Na ficha do pedido, "🏷️ Dar desconto" abre a lista: escolhe o
  desconto e escreve o motivo (obrigatório). O pedido mostra qual desconto
  foi dado e por quê. "Alterar valor à mão" continua, só para o caso que
  nenhum desconto cobre, também com motivo.
- **Apagar em Aguardando seleção** (e "Tirar desta semana" no Follow-up): tira
  a pessoa da lista DESTA semana sem mexer no cadastro. Se ela pedir pelo
  link depois, volta ao quadro com o pedido.

> **Dois pontos para vocês:**
> 1. Os **descontos** saem das **refeições, antes do tax** — delivery e
>    sucos ficam cheios, igual ao cupom. Ficaram em Catálogo, junto dos
>    preços (só o Administrador cria). Se preferirem em Configurações, é só
>    mudar de lugar.
> 2. Os **pedidos W50-0001 e W50-0002** (os pratos do menu da semana passada
>    que apareciam na Produção) foram apagados por alguém da equipe hoje às
>    9h07 e 9h09. Se eram pedidos de verdade, dá para recuperar o conteúdo
>    pelo registro do sistema.

---

## 31. New Lead × Old Lead ✅ feito, com um ponto

Relato de 11/12/2026: todo mundo que entrou nesta semana aparecia como
**Old Lead**. O sistema marcava Old no primeiro pedido, seguindo o
documento ("Old Lead = a pessoa já existe na base").

Agora o selo segue a semana:

- quem fez o **primeiro pedido nesta semana** aparece como **🧲 New Lead**;
- na semana seguinte passa sozinho a **♻️ Old Lead**, e se pedir de novo o
  pedido entra como **Renovação** (isso já era automático);
- quem nunca pediu fica como está no cadastro: a base que veio da planilha é
  Old; o contato novo do WhatsApp é New.

> **Um ponto para vocês:** como o sistema começou a valer nesta semana (W50),
> ele não sabe quem já comprava antes pela planilha. Por isso os 48 pedidos
> da W50 estão como **Novo Pedido** e as pessoas como **New Lead** — inclusive
> clientes antigos. A partir da W51 a conta fica certa sozinha: quem pediu na
> W50 e pedir de novo entra como Renovação.

---

## 32. Etiquetas e planilha da rota (13/12/2026) ✅ feito, com dois pontos

- **Etiquetas em inglês**, inclusive o nome do prato (sai o nome em inglês
  do cadastro do prato).
- **Nada mais cortado embaixo:** o texto da etiqueta começa logo abaixo do
  nome e a sobra fica no pé. Na etiqueta sem informação nutricional, o
  "Heating instructions" vem logo depois do nome.
- **Etiqueta de um prato só:** em Catálogo › Menus do ciclo, cada prato tem
  "🏷️ Etiqueta" (e "Imprimir etiqueta" dentro de Editar). Escolhe o tamanho
  e quantas etiquetas.
- **Planilha do programa de rota:** na Montagem, aba Driver, cada rota tem o
  botão "🗺️ Planilha da rota". Sai no modelo que vocês mandaram: cozinha na
  primeira linha e depois nome, telefone, endereço e cidade, sem mais nada.
  O endereço da cozinha fica em Configurações › Cutoff e cozinha.

> **Dois pontos para vocês:**
> 1. As primeiras etiquetas cortadas podem ser também o diálogo de
>    impressão: tem de estar em **Tamanho real / 100%** e **margens Nenhuma**.
>    Se continuar cortando com isso certo, mandem uma foto da folha impressa
>    com a régua — dá para deslocar a folha inteira alguns milímetros.
> 2. A planilha da rota sai na **ordem da folha do driver**. Se o programa
>    reorganiza o trajeto sozinho, a ordem não importa.

---

## 33. Ajustes de 14/12/2026 ✅ feito, com três pontos

- **Montagem volta no tempo:** setas ◀ ▶ ao lado da semana. Semana que já
  passou abre só para consulta — Montado, bags, gelo e ordem do trajeto não
  se mexem nela.
- **As telas se atualizam sozinhas:** a Montagem recarrega a cada 15
  segundos e quando alguém volta para a aba. Quem reordena no computador vê
  o tablet da cozinha acompanhar sem apertar F5. A ordem sempre foi uma só
  para as duas folhas; o que faltava era a outra tela saber que mudou.
- **Folha da cozinha um prato por linha:** blocos por tamanho, como na
  planilha de vocês ("5 MEALS SMALL", "2 MEALS LARGE (BRASILEIRO)"), a
  quantidade na frente e o nome depois. Large em laranja, Small em preto, e
  o **Menu Brasileiro sempre verde** — mesmo num pedido só de brasileiro.
  Isso troca a regra antiga, em que ele só ficava verde quando o pedido
  misturava. O "Exportar para Excel" da cozinha sai no mesmo formato.
- **Etiquetas das bags por rota:** o botão da Montagem abre as etiquetas da
  rota aberta, na ordem do trajeto, com o número da parada ao lado do nome
  (o mesmo "#" da folha do driver). Dá para trocar de rota ou pegar todas.
- **Planilha da rota com notas e bags:** depois de nome, telefone, endereço
  e cidade vêm as notas de entrega e o número de bags.
- **Bags em casa:** no cartão de Aguardando seleção (clicando no nome) e na
  ficha do cliente há o campo "🎒 Bags em casa". O número vira o saldo da
  pessoa, e a lista de coleta em Bags passa a contar com ele.
- **Busca nos Menus do ciclo:** campo "Buscar prato" no topo, sem precisar de
  acento, em português ou inglês.
- **Voltar no tempo também na Semana e na Produção:** as três telas têm ◀ ▶.
  Na semana passada a Semana mostra tudo, deixa acertar pagamento atrasado e
  não lança pedido novo.
- **Medium no Personalizado — cancelado em 15/12/2026.** Entrou em 14/12 e
  saiu no dia seguinte: a LifeBox confirmou que não vai mais ter Medium. A
  ficha de lançar e o Catálogo voltaram a mostrar só os tamanhos ativos. Fica
  a trava do link (tamanho desativado é recusado, LB422), e a Produção e a
  Montagem seguem lendo todos os tamanhos, para pedido antigo em Medium não
  sumir da folha.
- **Folha da cozinha no modelo "Boston":** Nº, cliente, telefone, endereço,
  cidade, pedido, notas, bag e gelo, com cabeçalho preto e nota em laranja.
  O **Montado** passou para a folha da cozinha (fora do papel) — saiu do
  driver, como pedido, e é ele que registra a bag que saiu.
- **"Exportar para Excel" no modelo "Marlborough":** só a rota aberta, sem
  ZIP e sem Montado, com as colunas e cores da planilha de vocês.
- **Aguardando seleção com rolagem própria** e um botão **🎒 Bags** em cada
  cartão, que abre a janelinha para dizer quantas bags a pessoa tem em casa.

> **Três pontos para vocês:**
> 1. A planilha da rota ganhou duas colunas depois das quatro que o programa
>    lê. Se o programa recusar o arquivo por causa delas, avisem: dá para
>    deixar as duas num botão separado.
> 2. **ZIP:** conferimos o cadastro. Todo ZIP de cliente está na lista de
>    entrega e ativo. Mas há **5 clientes de entrega com pedido na W50 sem
>    ZIP** no cadastro, e **8 clientes cuja rota é diferente da rota do ZIP
>    deles** — pode ser de propósito (rota não é só geografia), mas vale
>    olhar. A lista está com a Nexla.
> 3. **Pedido depois do cutoff:** hoje o link FECHA no cutoff, e o cliente
>    não consegue pedir; só a equipe lança, na Semana, e o pedido sai com o
>    selo "pós-cutoff". Não existe fila de "pedido atrasado para aprovar".
>    Se vocês quiserem que o link continue aceitando depois do cutoff e o
>    pedido caia num bloco para aprovar, falar com o cliente ou cancelar
>    (como o "Sem pagamento"), é uma regra nova — precisamos que vocês
>    decidam até quando aceita e o que acontece com a produção.

## 34. 5 Sucos no Personalizado (17/12/2026) ✅ feito

Vídeo de vocês: Personalizado com 5 marmitas Small, e ao pôr "5 Sucos" o
resumo travava com "só pode ser vendido com um plano". O documento dizia que
o pacote de 5 sucos vai "junto com um Fresh Plan", e o sistema lia ao pé da
letra: Personalizado não é plano.

**O que ficou:** o pacote de 5 sucos não se vende **sozinho** — vai junto com
comida. Plano e Personalizado com pelo menos um prato aceitam; "Só
adicionais" e Personalizado sem prato continuam recusando. Vale na ficha da
equipe e no link. Se a ideia era outra (só com plano mesmo), é voltar a
regra.

## 35. Bot do WhatsApp, a Dani (28/12/2026, revisto em 29/12) — pontos para vocês confirmarem

A Dani responde no WhatsApp da LifeBox quando a equipe não está (segunda a
sexta fora das 9h–18h, e o fim de semana inteiro). Desde 29/12 ela segue o
documento "LifeBox: treinamento da IA de atendimento": o roteiro do cliente
novo, as frases de vocês com os mesmos emojis, o prazo por dia da semana
(quinta 6 PM fecha o site; até sexta 6 PM é encaixe, que ela anota e passa para
vocês; depois disso ela já fala do domingo seguinte) e a mensagem automática
de escritório fechado.

Preço, cardápio, fechamento, entrega, retirada, cidades atendidas e dados de
pagamento ela lê do sistema, ao vivo: mudou na tela, ela já fala o novo. O que
ela não sabe, passa para vocês com o aviso "🙋🏻‍♀️ A IA precisa de vocês" na
conversa "Você" do WhatsApp da LifeBox. Quando alguém da equipe responde a
conversa, ela sai dela por 12 horas.

**Desde 30/12/2026 ela está ligada à caixa de Conversas, e começa
DESLIGADA.** Quem liga é a equipe, no botão "Ligar a Dani" do cabeçalho de
Conversas (Administrador e Operação; fica registrado quem mexeu). Ligada, ela
responde as conversas da Recepção no horário acima; conversa Em atendimento
fica com quem assumiu. Desligar vale na hora, até para uma resposta que ela
esteja escrevendo.

**Cidade fora da lista:** ela não diz sim nem não. Responde "Deixa eu
confirmar com a equipe…" e avisa vocês. Cape Cod vai direto para a lista de
espera.

Diferenças entre o documento e o que está cadastrado. Ela fala o que está no
sistema; se o certo é o documento, é corrigir o cadastro. **Respondido por
vocês em 29/12** nos itens 1 a 6:

1. **Janela de entrega:** fica **12h30 às 20h**, como já estava no sistema. ✅
2. **Retirada:** passa a ser **domingo, 15h às 21h** (estava 10h às 13h). Desde
   29/12 os dois horários se mudam na tela, em Configurações › Cutoff e
   cozinha › Horários de domingo.
3. **Preço:** todos os planos saem **$0,12 acima** da arte (5 Small: $69,92 no
   sistema, $69,80 na arte). Vocês revisam os planos na próxima semana.
4. **Link do Venmo:** fica o `venmo.com/u/LifeboxFoods`, que já é o do
   cadastro: o Kommo não é mais usado. ✅
5. **Cidades só no sistema:** Beverly, Chestnut Hill, Everett e Reading são
   atendidas; faltavam no documento. ✅
6. **Bairros de Boston:** Jamaica Plain (02130), Charlestown (02129),
   Mattapan (02126), Hyde Park (02136), Roslindale (02131) e West Roxbury
   (02132) estão cadastrados desde 29/12, na rota Boston, a pedido de vocês. O
   link aceita pedido deles e a Dani já os conta como área de entrega. ✅
7. **Green #2** aparece no texto do Detox e não está entre os sucos do
   cadastro.
8. **Mínimo de 5 refeições no Personalizado:** é regra do documento; o sistema
   não trava. Ela fala o mínimo.

**Formas de pagamento (Configurações › Formas de pagamento):** é de lá que saem
os dados da mensagem de confirmação e o que a Dani responde.
- **Cartão** está sem instrução e sem link: quem escolhe cartão recebe a
  confirmação sem dizer o que fazer. Sugestão de instrução: "A equipe vai te
  mandar o link de pagamento do cartão por aqui."
- **Zelle** tem o número no campo de link. Ele vai melhor na instrução, com o
  nome de quem recebe: "(774) 707-6570 (Lifebox Foods LLC)".
- **Cartão e Zelle não têm o texto em inglês.** Sem ele, quem pede em inglês
  recebe a instrução em português.

O que ela não sabe e hoje passa para vocês. Com a resposta, ela passa a
responder sozinha:

9. Quanto tempo a marmita dura na geladeira, e se pode congelar.
10. Quantos gramas tem o Large. Ela diz só que é a porção maior.

Ainda não feito, e combinado para as próximas etapas: o flyer dos planos como
imagem (hoje ela manda a tabela em texto), o menu da semana seguinte abrindo
na sexta 6 PM, a consulta do
pedido pelo telefone e o registro das bags pela conversa.

## 36. CRM: quando a pessoa vira lead e quando vira cliente (29/12/2026)

Respostas de vocês para a caixa de conversas do WhatsApp (plano em
`docs/PLANO-CRM-ETAPA1.md`):

- **Lead:** a pessoa vira lead no primeiro "oi" no WhatsApp, quando ainda não é
  cliente.
- **Conversão:** conta quando o pedido é **pago**, não quando é feito. Pedido
  feito e não pago não converte, nem o cancelado por falta de pagamento. A
  conversão entra na semana desse pedido.
- **Quem atende na caixa:** a Danny e, quase sempre, a Letícia. A caixa abre
  para o Administrador e para a Operação; a Cozinha não vê.

**Isto muda uma regra do documento do projeto.** Ele dizia que a conversão
conta "na semana em que o pedido foi feito, mesmo antes do pagamento", e que
o pedido cancelado por falta de pagamento contava como convertido. Vale agora
o que vocês decidiram: só pedido pago converte. Se um pagamento for desfeito
por engano e não sobrar outro pedido pago, a conversão sai junto.

## 37. Pedido mínimo do link (30/12/2026)

Pedido de vocês, em áudio: "o pedido mínimo é $50 de produtos, mais a taxa de
entrega de $10; precisa barrar". O caso que fez a regra: um Personalizado de
três marmitas Large, $37,23 em pratos, que fechou pelo link em $49,84 com tax e
entrega.

O valor fica em **Configurações › Link público › Pedido mínimo do link**, e só
o Administrador muda. Abaixo dele o link mostra quanto falta e não deixa
fechar; o Personalizado avisa o mínimo já na escolha dos pratos.

Para fazer funcionar, adotamos o seguinte. Se algum ponto não for o que vocês
querem, é só dizer:

1. **Conta só o que é comida:** refeições, breakfasts e adicionais, pelo preço
   do cardápio. Entrega e tax ficam de fora.
2. **Antes do cupom.** Quem tem $55 em produtos e um cupom de 10% continua
   passando: o cupom é de vocês, e barrar quem o usa seria contra a promoção.
3. **Vale também para quem retira na cozinha.** O áudio falou da entrega;
   entendemos "pedido mínimo" como regra do pedido, não da viagem.
4. **Só no link.** Pela ficha de lançar, a equipe lança o que quiser.
5. **O mínimo por ZIP continua à parte:** os 13 ZIPs com mínimo de $100 seguem
   valendo sobre o total, como antes.

Na prática, hoje nenhum plano fica abaixo de $50 (o mais barato é $56). Quem
sente a regra é o Personalizado: com os preços de agora, 4 Small dão $42,76 e
não fecham; 5 Small dão $53,45 e fecham. É o "mínimo de 5 refeições" do item
35.8, agora com trava.

## 38. CRM: leads sem compra, Reativação, lembretes e origem (30/12/2026)

É a segunda parte do documento "CRM da LifeBox" (blocos 1, 2 e 4). O que
entrou no sistema:

- **Na Semana, embaixo do quadro, "Quem ainda não pediu"**, em duas abas:
  - **Leads sem compra:** quem escreveu pela primeira vez nesta semana ou na
    anterior e ainda não tem pedido pago, com a origem, o último contato, o
    próximo passo combinado e o botão de abrir a conversa.
  - **Reativação:** cliente há mais semanas sem pedir do que a Aguardando
    seleção acompanha, com a semana do último pedido e quantas semanas faz.
  - Filtros rápidos: sem próximo passo, lembrete vencido, origem a conferir e
    vindos de anúncio.
- **Lembretes** ("até quinta eu decido"): dia, hora se tiver, e o que fazer.
  Criados na conversa, na ficha do cliente ou no funil, aparecem nos três.
- **Agenda**, no menu: os lembretes de cada dia da semana, os vencidos no
  topo, e as rotinas que o sistema já tem (fechamento do link, rotina de
  sexta, entrega de domingo).
- **Origem:** a equipe confere ou corrige a origem de cada lead e escreve a
  campanha, o influenciador ou o parceiro. O cadastro do cliente ganhou o
  mesmo campo.

Para fazer funcionar, adotamos o seguinte. Se algum ponto não for o que vocês
querem, é só dizer:

1. **"Mais de três semanas sem pedir" é sair da Aguardando seleção.** As duas
   listas usam a mesma janela (hoje, 4 semanas): quem pediu na W49 ainda está
   na Aguardando da W53; quem pediu na W48 já está na Reativação. Mudar uma
   muda a outra, para ninguém ficar nas duas nem em nenhuma.
2. **Pausado entra na Reativação; cancelado não.**
3. **Quem já está na semana** (Skip, Follow-up, Aguardando, com pedido) não
   aparece na Reativação: a equipe já está falando com a pessoa.
4. **A semana do último pedido sai também da planilha.** Mais de 200 clientes
   da planilha nunca pediram pelo sistema, e sem ela ficariam fora da lista.
   Ela fica guardada à parte e **não conta no Overview** — não vira pedido
   nem semana, que é o motivo do item 23, que continua valendo.
5. **"Voltou" é o primeiro pedido PAGO depois da Reativação.** O cupom do
   pedido fica registrado junto, como a campanha mais provável.
6. **O lead que fez pedido e não pagou continua em Leads sem compra**, com o
   pedido ao lado: pela regra do item 36, ele ainda não comprou.
7. **A Agenda mostra só o que o sistema já faz.** Os envios automáticos de
   menu na segunda e os lembretes de terça a quinta entraram na etapa 3
   (item 40): aparecem na Agenda quando estão ligados.

**Precisamos de vocês para a origem dos anúncios.** Em Configurações ›
Origens há agora "Origem automática dos leads do WhatsApp":

- **Qual origem o lead do WhatsApp recebe** quando chega, e **qual recebe
  quem vem de anúncio** (Ads?). Hoje nenhuma está escolhida: o lead nasce
  sem origem e aparece como "a conferir".
- **As mensagens prontas dos anúncios** — o texto que o anúncio já deixa
  escrito no WhatsApp da pessoa. Com elas, o sistema reconhece sozinho quem
  veio do anúncio. Cada frase com pelo menos 4 letras.

## 39. Pedidos de 30/12/2026 (áudios): mensagens rápidas e cartão pelo Stripe

**Mensagens rápidas na caixa de Conversas**, como a barra "/" do WhatsApp
Business. Fica assim: digitar "/" no campo de resposta abre a lista das
respostas salvas, e a escolhida entra no campo para editar antes de mandar.
As respostas que estão no celular **não vêm sozinhas**: o WhatsApp não deixa
nenhuma integração ler essa lista. A equipe cadastra uma vez no sistema, ou
nos manda o texto de cada uma e carregamos.

**Cartão pelo checkout do Stripe:** quem escolhe cartão, ao fechar o pedido
no link, vai direto para o checkout do Stripe com o valor do pedido, sem
recorrência. Quando o pagamento entra, o pedido fica pago sozinho, e a baixa
manual continua existindo. Antes de fazer, três perguntas:

1. **Os 2,9% do cartão.** Hoje o sistema não cobra taxa nenhuma no cartão: o
   total é o mesmo em qualquer forma de pagamento. Quem paga no cartão paga o
   total mais 2,9%? Se sim, a taxa vira um campo da forma de pagamento, que
   vocês mudam na tela, e aparece no resumo antes de fechar.
2. **Acesso ao Stripe.** Quem tem acesso ao painel cria uma chave restrita,
   que vai direto para o servidor — nunca por WhatsApp. Mandamos o passo a
   passo.
3. **Quem fecha o checkout sem pagar:** sugerimos que o pedido fique
   aguardando pagamento e que a mensagem de confirmação leve o link do
   Stripe para tentar de novo.

## 40. Envios automáticos pelo WhatsApp (30/12/2026)

É a terceira parte do documento "CRM da LifeBox" (bloco 3). Há uma tela nova
no menu, **Envios**, com quatro mensagens:

- **Menu da semana**, na segunda: o link do cardápio para todo mundo que está
  em Aguardando seleção.
- **Lembrete**, de terça a quinta: para quem ainda não escolheu, com outro
  texto.
- **Último dia**, no dia do fechamento, com o prazo em destaque. Ligado, ele
  toma o lugar do lembrete nesse dia.
- **Cobrança**: não sai sozinha. Na Semana, a coluna Aguardando pagamento tem
  o botão "📲 Cobrar", que mostra a lista de quem deve, todos marcados.

**Tudo começa desligado.** Os textos que estão lá são sugestão nossa: mudem à
vontade antes de ligar. Na tela, "Ver quem recebe agora" mostra quem
receberia naquele momento, quem fica de fora e por quê, e como a mensagem
chega para a primeira pessoa.

Para o número da LifeBox não ser marcado pelo WhatsApp como envio em massa,
adotamos o seguinte. Se algum ponto não for o que vocês querem, é só dizer:

1. **Uma mensagem de cada vez, com intervalo sorteado de 1 a 5 minutos**, em
   lotes de 30 com meia hora de pausa entre eles. Setenta pessoas levam umas
   quatro horas e meia.
2. **Só das 9h às 20h** (horário de Boston). O que não sair até as 20h não
   sai mais naquele dia: o dia seguinte tem a própria mensagem.
3. **Cada pessoa recebe a mesma ideia escrita de um jeito diferente.** Uma IA
   reescreve o texto de vocês para cada pessoa, sem mudar o que ele diz: não
   põe preço, data, link ou promessa que o texto não tenha. A IA recebe só o
   texto, nunca o nome ou o telefone da pessoa. Se a IA errar duas vezes
   para alguém, essa pessoa recebe o texto como vocês escreveram.
4. **Antes de cada mensagem, o sistema confere a pessoa de novo.** Quem já
   escolheu os pratos, deu Skip, cancelou, está conversando com a equipe ou
   pediu para não receber fica de fora. Na cobrança, quem mandou o
   comprovante ou pagou sai da fila sozinho, e o mesmo pedido não é cobrado
   duas vezes em 12 horas.
5. **"Não mandar mais" fica na ficha do cliente.** O sistema não lê sozinho
   quem responde "pare": a equipe marca na ficha. A cobrança continua indo,
   porque é sobre um pedido que a pessoa fez.
6. **Mensagens só em português.** O cadastro não guarda o idioma de cada
   cliente, então não há como escolher quem recebe em inglês.
7. **O que acontece com cada pessoa fica registrado** na ficha dela (enviada,
   de fora e por quê, falhou) e na tela Envios, rodada por rodada. A Operação
   vê tudo e pode parar uma rodada no meio; só o Administrador muda texto,
   dia, hora e ritmo.

O intervalo, os lotes e a IA diminuem o risco de bloqueio, mas não o
eliminam: o WhatsApp não publica a regra, e esta conexão não é a oficial dele.
O que mais protege o número é mandar só para quem já é cliente, que é o caso
aqui, e respeitar quem pede para não receber.

Perguntas para vocês:

- Os quatro textos: querem mudar algo antes de ligar?
- A janela de 9h às 20h e o horário de cada mensagem (menu às 10h,
  lembretes às 11h) servem?
- Querem uma versão em inglês para parte dos clientes? Para isso o cadastro
  precisa dizer o idioma de cada um.

---

## Sobre o catálogo

Pratos, planos, preços, adicionais, formas de pagamento e origens **não vêm
prontos no sistema**: quem cadastra é a equipe da LifeBox, pela tela de
Catálogo. Nada disso está fixo no código, e tudo pode ser alterado a qualquer
momento.

Para desenvolver, estamos usando o cardápio real da W37 como exemplo. Ele será
apagado antes da entrega — o ambiente de vocês começa em branco, para ser
preenchido do jeito de vocês.

Alterar um preço **não muda pedido já lançado**: cada pedido guarda os valores
de quando foi feito.
