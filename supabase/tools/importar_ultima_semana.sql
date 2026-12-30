-- LifeBox · traz da planilha a semana do último pedido de cada cliente
--
-- Uso (NÃO é migration — é operação; dado real de cliente, §12):
--
--   python -I supabase/tools/clientes_da_planilha.py .private/clientes/base_clientes.xlsx
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tools/importar_ultima_semana.sql
--
-- Lê `.private/clientes/clientes.json` (campo `ultima_semana`), que nunca vai
-- para o repositório. Precisa da migration 20261231100000 (CRM etapa 2).
--
-- Para quê: a Reativação da Semana (CRM etapa 2) é quem passou mais semanas
-- sem pedir do que a Aguardando seleção acompanha. Mais de 200 clientes da
-- planilha nunca pediram pelo sistema, e sem a semana da planilha eles não
-- teriam "último pedido" nenhum: ficariam fora da Reativação justamente os
-- que mais precisam dela.
--
-- REGRAS, e o porquê de cada uma:
--
-- 1. Grava em `customers.last_order_week_import`, uma coluna à parte. NÃO
--    cria `customer_weeks` nem pedido: o Overview contaria gente que não
--    comprou (é o motivo do item 23 das DECISOES, que continua de pé).
--
-- 2. Casa pelo telefone E.164, como a importação de clientes.
--
-- 3. Só preenche o que está VAZIO. Rodar duas vezes não muda nada, e uma
--    planilha velha não apaga o que uma nova trouxe.
--
-- 4. Semana no futuro é recusada: seria erro de conversão, e a pessoa nunca
--    entraria na Reativação.
--
-- 5. Quem tem pedido no sistema é recalculado em `crm_reativacoes`: a semana
--    da planilha pode ser o que faz o pedido de agora contar como volta.
--
-- Não imprime nome nem telefone: só contagem.

\set ON_ERROR_STOP on
begin;

create temp table _arq(j jsonb) on commit drop;
\set clientes `cat .private/clientes/clientes.json`
insert into _arq values (:'clientes'::jsonb);

create temp table _sem on commit drop as
select x.phone_e164, x.ultima_semana
  from _arq, jsonb_to_recordset(_arq.j) as x(phone_e164 text, ultima_semana text)
 where x.ultima_semana is not null;

do $$
declare
  v_linhas int; v_formato int; v_futuro int; v_achados int; v_ja int; v_gravados int; v_recalc int;
  v_hoje date := fn_hoje_operacional();
  v_id uuid;
begin
  select count(*) into v_linhas from _sem;

  select count(*) into v_formato from _sem where ultima_semana !~ '^\d{4}-W\d{2}$';
  if v_formato > 0 then
    raise exception 'importar_ultima_semana: % semana(s) fora do formato 2026-W49 — confira a conversão', v_formato;
  end if;
  select count(*) into v_futuro from _sem where to_date(ultima_semana, 'IYYY-"W"IW') > v_hoje;
  if v_futuro > 0 then
    raise exception 'importar_ultima_semana: % semana(s) no futuro — confira a conversão', v_futuro;
  end if;

  select count(*) into v_achados from _sem s join customers c using (phone_e164);
  select count(*) into v_ja from _sem s join customers c using (phone_e164)
   where c.last_order_week_import is not null;

  create temp table _gravados (id uuid) on commit drop;
  with u as (
    update customers c set last_order_week_import = s.ultima_semana
      from _sem s
     where c.phone_e164 = s.phone_e164 and c.last_order_week_import is null
    returning c.id)
  insert into _gravados select id from u;
  select count(*) into v_gravados from _gravados;

  -- laço, e não `select count(*) from (select fn(...))`: o planejador pode
  -- descartar a coluna que ninguém lê, e a função não rodaria
  v_recalc := 0;
  for v_id in select g.id from _gravados g
               where exists (select 1 from orders o where o.customer_id = g.id) loop
    perform fn_crm_reativacoes_do_cliente(v_id);
    v_recalc := v_recalc + 1;
  end loop;

  raise notice 'planilha: % clientes com semana do último pedido', v_linhas;
  raise notice '  achados no cadastro: % (sem cadastro: %)', v_achados, v_linhas - v_achados;
  raise notice '  já tinham a semana: %', v_ja;
  raise notice '  gravados agora: %', v_gravados;
  raise notice '  com pedido no sistema, Reativação recalculada: %', v_recalc;
end $$;

commit;
