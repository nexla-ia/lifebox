# CRM, etapa 3: envios automáticos pelo WhatsApp

Plano e estado de 30/12/2026. Migration `20261231120000_envios_automaticos.sql`,
teste `supabase/tests/envios_test.sql`, tela `/envios`. Requisitos no
documento "CRM da LifeBox" (Drive dela), bloco 3; o ritmo do envio é pedido
da Nexla (30/12/2026). Os padrões adotados estão no item 40 de
`DECISOES-ABERTAS.md`.

## O que a etapa entrega

1. **Quatro rotinas** (`wa_rotinas`), todas nascendo desligadas, com texto,
   dias e hora editáveis pelo Administrador em Envios:
   - `menu`: segunda, o link do cardápio para quem está em Aguardando seleção.
   - `lembrete`: terça a quinta, para quem ainda não escolheu.
   - `ultimo_dia`: no dia do fechamento, com o prazo em destaque. Ligado, toma
     o lugar do lembrete nesse dia.
   - `cobranca`: não sai sozinha. A equipe manda pela Semana, em "📲 Cobrar"
     na coluna Aguardando pagamento (`fn_envio_cobrar`).
2. **O ritmo** (`settings.wa_envio_ritmo`, Envios › Ritmo do envio): uma
   mensagem por vez no sistema inteiro, intervalo sorteado de 1 a 5 minutos,
   lotes de 30 com 30 minutos de pausa, e só das 9h às 20h no fuso da
   operação. O que sobra na fila no fim da janela é cancelado.
3. **Cada mensagem reescrita pela IA** (fluxo n8n "lifebox - disparos"). Vai
   para a OpenAI só o MODELO com as `{variáveis}`; os dados da pessoa entram
   depois, no banco. A variação é conferida duas vezes (no n8n e em
   `fn_envio_variacao_valida`); recusada duas vezes, a pessoa recebe o modelo.
   Sem resposta da IA, a fila espera.
4. **Conferência antes de cada envio** (`fn_envio_motivo`), com o porquê
   gravado no item: quem fez pedido, saiu de Aguardando seleção, pediu para
   não receber, tem o cadastro inativo ou está falando com a equipe sai do
   menu e do lembrete; quem pagou ou mandou o comprovante sai da cobrança.
5. **Registro na ficha do cliente** (bloco "Envios automáticos"): o que saiu,
   o que ficou de fora e por quê, o que falhou; e a chave "Não mandar mais"
   (`customers.wa_sem_envios_at`, `fn_definir_sem_envios`).
6. **Agenda**: as rotinas ligadas aparecem nos dias em que vão sair, pela
   mesma regra do relógio (`rotinasDasSemanas`).

## Como o envio anda

O n8n bate `fn_envio_tick` a cada minuto (o projeto não tem pg_cron). O tick:

1. Fora da janela, cancela a sobra e sai.
2. Cria a rodada das rotinas que estão na hora (`fn_envio_criar`): a fila em
   ordem aleatória, e quem já não recebe vira `pulado` com o motivo.
3. Se a última mensagem do sistema saiu há menos do intervalo mínimo, sai.
4. Pega a rodada com `proximo_em` vencido e o primeiro item da fila. Sem
   variação ainda, espera. Confere a pessoa de novo; registra a mensagem
   (autor `sistema`, por causa do eco) e chama o "lifebox - enviar" pelo
   pg_net, como a resposta da equipe na caixa.
5. Sorteia o próximo intervalo e soma a pausa quando o lote fecha.

Ao mesmo tempo, o n8n pede até 10 textos por minuto
(`fn_envio_textos_pendentes`) e devolve cada variação
(`fn_envio_definir_variacao`).

## O que falta

- [x] Migration aplicada no Supabase (30/12/2026): esquema idêntico ao das
  migrations, 864 linhas nos dois sentidos, e a suíte SQL passando lá.
- [x] Fluxo "lifebox - disparos" criado e ligado no n8n (30/12/2026). O
  relógio bate a cada minuto; nada sai enquanto as rotinas estiverem
  desligadas. Prompt ensaiado com os quatro modelos (ver CLAUDE.md).
- [x] Endereço do site preenchido com o do link público
  (`https://lifebox-sage.vercel.app`); a equipe troca em Envios › Ritmo do envio.
- [ ] A cliente revisar os textos e ligar as rotinas que quiser (item 40).
- [x] `e2e/envios.spec.ts`, o celular e o menu da Operação contra o banco
  dela (30/12/2026), só leitura.

## Próximas etapas

- **Etapa 4, indicadores no Overview** (bloco 5).
- Pedidos de 30/12 (item 39): mensagens rápidas na caixa e checkout do
  Stripe para cartão.
