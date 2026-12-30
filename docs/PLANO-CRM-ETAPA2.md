# CRM, etapa 2: leads sem compra, Reativação, lembretes e origem

Plano e estado de 30/12/2026. **Banco aplicado no Supabase em 30/12/2026**
(migration 20261231100000, teste `crm_test.sql`): esquema idêntico ao das
migrations, 796 linhas nos dois sentidos, e a suíte SQL passando lá. Os
testes de navegador de leitura (`e2e/crm.spec.ts`, menu e celular) passaram
contra o banco da cliente. Requisitos no documento "CRM da LifeBox" (Drive
dela), blocos 1, 2 e 4; os padrões adotados estão no item 38 de
`DECISOES-ABERTAS.md`.

## O que a etapa entrega

1. **Funil na Semana** (`crm/FunilSemana.tsx`), embaixo do quadro, no modo
   painel. Duas abas, com aba, filtro e busca na URL (`funil`, `filtro`,
   `busca_funil`):
   - Leads sem compra: `fn_crm_leads_pendentes(semana)`. Primeiro contato
     nesta semana ou na anterior, no fuso da operação, e `converted_at` nulo.
   - Reativação: `fn_crm_reativacao(semana)`. Último pedido (do sistema e não
     cancelado, ou da planilha, o mais novo) antes das `aguardando_semanas`
     semanas anteriores; ativo ou pausado; sem linha em `customer_weeks`
     nesta semana. E "Voltaram nesta semana", de `crm_reativacoes`.
2. **Lembretes** (`crm_lembretes`, `fn_crm_lembrete_salvar/concluir/apagar`):
   na faixa da conversa (`crm/FaixaDaConversa.tsx`), na ficha do cliente
   ("Próximos passos") e no funil.
3. **Agenda** (`/agenda`, `crm/AgendaPage.tsx`): uma semana por vez, lista
   por dia, os vencidos de antes no topo, e as rotinas que saem da própria
   semana (cutoff cadastrado, rotina de sexta, entrega). A semana na URL
   (`?semana=` com a segunda-feira).
4. **Origem**: `fn_crm_definir_origem` confere ou corrige (lead e cliente
   juntos); `source_detail` no lead e no cliente; o anúncio em `ad_ref`;
   Configurações › Origens escolhe as origens automáticas e as frases dos
   anúncios (`fn_crm_salvar_origens_automaticas`).
5. **Reativações** (`crm_reativacoes`), recalculadas a partir dos pedidos
   pelo gatilho `orders_crm_reativacao`, como a conversão do lead.

## O que falta

- [ ] **Importar a semana do último pedido da planilha**
  (`supabase/tools/importar_ultima_semana.sql`). Sem isso a Reativação tem 3
  pessoas; a planilha tem 255, das quais 202 nunca pediram pelo sistema.
- [ ] **Passar o anúncio no fluxo "lifebox - entrada"**: em Normalizar e
  Montar payload, `ad` a partir de `contextInfo.externalAdReply` (title,
  body, source_id, source_url, source_type, ctwa_clid). `fn_wa_receber` já
  grava; sem o fluxo, o anúncio só se reconhece pela frase.
- [ ] **A cliente escolher as origens automáticas e mandar as frases dos
  anúncios** (item 38).

## Próximas etapas

- **Etapa 3, envios automáticos** (bloco 3 do documento): link do menu na
  segunda para a primeira coluna, lembretes de seleção de terça a quinta e
  cobrança manual. Entram na Agenda como rotina quando existirem.
- **Etapa 4, indicadores no Overview** (bloco 5).
- Pedidos de 30/12 (item 39): mensagens rápidas na caixa e checkout do
  Stripe para cartão.
