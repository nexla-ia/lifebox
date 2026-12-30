# CRM, etapa 1: caixa de conversas e lead automático

Plano de 29/12/2026. **Banco aplicado no Supabase em 29/12/2026**
(migration 20261229120000, teste `conversas_test.sql`): esquema idêntico ao
das migrations, 741 linhas nos dois sentidos, e a suíte SQL passando lá. A
Dani nasce desligada e o envio também. Em 30/12/2026: a tela `/conversas` e a
migration 20261230100000 (nome da equipe, eco tolerante a espaço, confirmação
do pedido registrada), aplicada e conferida no mesmo dia (743 linhas
idênticas, suíte SQL passando), e os fluxos do n8n de entrada e envio.
A tela foi exercitada contra o Supabase com uma conversa de teste,
apagada no fim: abrir, ler, receber ao vivo, assumir, responder, anexar,
finalizar, devolver, Operação vendo o nome de quem atende, e o celular.
**Passo 4 feito em 30/12/2026:** os dois fluxos ligados, a Evolution apontada
para a entrada e `webhook_wa_enviar` preenchido, e a caixa recebe as conversas
de verdade. No mesmo dia entrou o `SEND_MESSAGE` no webhook: sem ele, o eco da
confirmação de pedido não chegava (ver CLAUDE.md). As decisões da cliente
estão no item 36 de `DECISOES-ABERTAS.md`. Modelo: as telas de
Conversas e CRM do CliniSac (`nexla-ia/CliniSac`), simplificadas. Requisitos
da cliente no documento "CRM da LifeBox" (Drive dela).

## O que a etapa entrega

1. Toda mensagem do WhatsApp da LifeBox, recebida ou enviada, fica guardada
   no sistema, com foto, áudio e PDF.
2. A caixa de conversas tem três abas: **Recepção** (a Dani, o bot,
   responde), **Em atendimento** (alguém da equipe assumiu, e o bot fica
   quieto) e **Finalizadas**. Não há setores nem transferência entre setores
   (decisão de 29/12).
3. A equipe responde pelo sistema, sem precisar do celular da empresa.
4. **Assumir** e **Devolver para a Dani** viram botão. Isso substitui a
   pausa de 12h no Redis e cobre a parte "liga/desliga por conversa" da
   fase 2.
5. A primeira mensagem de um número que não é cliente cria o lead, e o
   primeiro pedido marca a conversão. É isso que tira do zero o bloco de
   leads do Overview, que já lê `leads` e hoje não tem quem escreva nela.
6. A ficha do cliente e o lead abrem a conversa.

Fora desta etapa: o funil de leads na Semana, os lembretes e a Reativação
(etapa 2), os envios automáticos (etapa 3) e os indicadores novos (etapa 4).

## Banco (uma migration)

### `wa_conversations`, uma linha por número

| coluna | para quê |
|---|---|
| `phone_e164` unique | a chave que cruza com `customers` e `leads` |
| `jid` | como a Evolution chama o número (no Brasil, sem o 9) |
| `customer_id`, `lead_id` | quem é, quando se sabe |
| `state` | `recepcao` · `atendimento` · `finalizada` |
| `assigned_to` | quem assumiu (`profiles`) |
| `last_message_at`, `last_preview`, `unread` | a lista da caixa sem varrer o histórico |
| `closed_at`, `closed_by` | a finalização |

A lista sai desta tabela, que um gatilho atualiza a cada mensagem. O CliniSac
deriva a conversa varrendo `mensagens_geral` inteira a cada carga, e isso
pesa conforme o histórico cresce.

Mensagem nova numa conversa `finalizada` reabre a conversa em `recepcao`.

### `wa_messages`

`conversation_id`, `direction` (`in`/`out`), `author` (`cliente`, `bot`,
`equipe` ou `sistema`), `sent_by`, `body`, `media_kind`, `media_path`,
`media_mime`, `quoted_id`, `provider_id` **unique** (o id da Evolution),
`status` (`pendente`, `enviada` ou `falhou`), `error` e `created_at`.

O `provider_id` único resolve o eco: a mensagem que o bot ou a equipe mandou
volta da Evolution como `fromMe`, e o segundo INSERT casa com a linha que já
existe em vez de duplicar. Isso aposenta o `lifebox:sent:<id>` do Redis.

### Mídia

Bucket **privado** `wa-media`, `<conversa>/<provider_id>.<ext>`. A tela abre
o arquivo por URL assinada. Nada de base64 na linha, que é o que o CliniSac
faz e o que deixa a tabela pesada.

### Funções

- `fn_wa_receber(payload)`: o n8n chama a cada evento. Grava a mensagem, cria
  ou atualiza a conversa e devolve se o bot pode responder. Só a
  `service_role` executa: o anon não alcança, e o `link_test.sql` cobra isso.
- `fn_wa_enviar(conversa, texto, mídia?)`: a equipe chama pela tela. Grava
  como `pendente` e faz `net.http_post` para o fluxo de envio do n8n, como o
  aviso de pedido já faz. **A chave da Evolution fica no n8n**: o CliniSac
  manda a credencial do navegador para um webhook aberto, e aqui ela nunca
  passa pela tela. O n8n devolve o desfecho por `fn_wa_status`.
- `fn_wa_assumir`, `fn_wa_devolver`, `fn_wa_finalizar`: as três mudanças de
  aba, com o guarda de papel no servidor (a RLS barra UPDATE com zero linhas e
  sem erro).
- **O bot pergunta antes de responder.** `fn_wa_receber` devolve `bot: false`
  quando a conversa está em atendimento. A equipe respondendo pelo celular, e
  não pela tela, também põe a conversa em atendimento, como a pausa faz hoje.
  Em atendimento sem mensagem da equipe há 12h, a conversa volta sozinha para
  a Dani, calculado na próxima mensagem (sem pg_cron).

### Lead automático (gatilho em `wa_messages`)

Na primeira mensagem **recebida** de um número:

- sem cliente com aquele telefone e sem lead, cria o lead (`first_contact_at`,
  nome do perfil do WhatsApp, origem da configuração abaixo);
- **não cria** quando a conversa começou com mensagem NOSSA. É a lição do
  CliniSac: as respostas a lembretes inundaram o funil de um cliente deles. Na
  etapa 3, a resposta ao menu de segunda não pode virar lead;
- casa o telefone pelas variantes: o Brasil com e sem o 9, porque o sistema
  guarda com o 9 e a Evolution entrega sem. Para os números dos EUA nada
  muda;
- nunca derruba a mensagem: erro no lead é engolido e registrado, como no
  aviso de pedido.

`leads.phone_e164` ganha índice único. Hoje a tabela está vazia, então o
índice entra sem conflito.

A **origem** do lead do WhatsApp é configuração (`settings`, escolhida em
Configurações › Origens), não nome fixo no código.

### Conversão: no pedido PAGO (decidido em 29/12)

A Danny respondeu: a pessoa é lead desde o primeiro "oi", e vira cliente quando
o pedido é **pago**. Isso revoga o §6.4 para leads, que contava o pedido feito
e até o cancelado por falta de pagamento (DECISOES-ABERTAS item 36).

- O gatilho fica em `orders`, na mudança de `payment_status` para
  `confirmado` ou `parcial`, e não em `fn_create_order`. Ele marca
  `converted_at` e `converted_week_id` (a semana DO PEDIDO, não a do dia em
  que se pagou) no lead do telefone e liga `customer_id`.
- Parceria nasce confirmada com $0 e não converte, porque não houve
  pagamento.
- Pagamento desfeito (o clique errado no quadro) desfaz a conversão se não
  sobrar outro pedido pago da pessoa. Por isso a conversão é recalculada a
  partir dos pedidos, e não carimbada uma vez.
- O `fn_overview_leads` já lê `converted_week_id` e não muda.

### RLS

Administrador e Operação leem as duas tabelas. A Cozinha não lê nada, e o
anon também não. Escrita só pelas funções. Decidido em 29/12: quem atende é a
Danny (Administrador) e, quase sempre, a Letícia (Operação).

**Cada uma precisa entrar com o próprio login.** "Em atendimento" mostra QUEM
assumiu. Com uma conta dividida, todas as conversas diriam o mesmo nome. Em
29/12 o convite da Letícia e o da Danny estavam pendentes, nunca aceitos.

## n8n

**Uma entrada só** (fluxo novo, "lifebox - entrada"). A Evolution manda
tudo para um endereço, e o fluxo segue estes passos:

1. Baixa a mídia da Evolution e sobe no bucket.
2. Chama `fn_wa_receber`.
3. Se for imagem ou PDF, repassa ao "Lifebox" (comprovante), como o bot faz
   hoje.
4. Se `bot: true`, repassa ao "lifebox - bot".

O bot deixa de usar o Redis para pausa e para eco. As mensagens que ele manda
são gravadas por ele mesmo, com `author = bot`.

Mais um fluxo, **"lifebox - enviar"**: recebe de `fn_wa_enviar` com um
segredo no cabeçalho, manda pela Evolution e devolve o status.

**Apontar a Evolution para a entrada mexe no fluxo "Lifebox" ativo.** Isso
só entra com o seu ok, numa janela tranquila, com volta pronta: apontar de
novo para o endereço de hoje. Antes disso, a entrada é ensaiada numa cópia com
os nós da Evolution desligados, como foi feito com o bot.

## Telas

- **Conversas** (`/conversas`, novo item no menu): a lista à esquerda com as
  três abas, busca por nome e telefone e contador de não lidas. A conversa à
  direita mostra texto, foto, áudio com player e PDF, e tem campo de resposta
  com anexo de foto e PDF. No topo ficam o nome (link para a ficha, ou
  "lead"), Assumir, Devolver para a Dani e Finalizar.
- **Tempo real:** Supabase Realtime nas duas tabelas, que respeita a RLS. O
  projeto ainda não usa; se falhar, a tela cai para atualizar a cada poucos
  segundos, como a Montagem.
- **Ficha do cliente:** botão "Abrir conversa".
- No celular a caixa vira duas telas (lista, depois conversa), e
  `celular.spec` cobre.

Ficam para depois, se ela pedir: resposta rápida, etiqueta, gravar áudio pela
tela e motivo de finalização.

## Testes

- **SQL:**
  - o lead nasce uma vez;
  - não nasce para cliente;
  - não nasce quando a primeira mensagem é nossa;
  - casa com e sem o 9;
  - a conversão no primeiro pedido;
  - eco não duplica;
  - mensagem em conversa finalizada reabre;
  - a Cozinha e o anon não leem;
  - o `link_test` continua com a lista curta.
- **e2e:**
  - Administrador e Operação abrem Conversas, e a Cozinha não;
  - Assumir e Devolver mudam a aba e sobrevivem ao F5;
  - responder grava a mensagem.

  O webhook de envio fica desligado no e2e, como o de confirmação: nenhum
  teste manda WhatsApp.

## Ordem de entrada

1. Migration: você aplica e eu confiro em produção.
2. Fluxos do n8n montados e ensaiados em cópia, sem tocar na Evolution.
3. Tela no ar. Ela abre vazia, e isso é esperado: ainda não chega mensagem.
4. Com o seu ok, apontar a Evolution para a entrada. A partir daí as
   mensagens novas entram. O histórico de antes não vem: a Evolution não
   devolve conversa antiga de forma confiável. Feito em 30/12/2026, com
   `MESSAGES_UPSERT` e `SEND_MESSAGE` ligados no webhook.
5. Ligar a Dani é outra decisão. A caixa funciona com ela desligada, e todas
   as conversas ficam na Recepção para a equipe.
   Em 30/12/2026 o bot passou a receber pela entrada e a registrar cada
   envio, e o botão de ligar e desligar entrou no cabeçalho da caixa. Ele
   continua desligado até a equipe ligar.
