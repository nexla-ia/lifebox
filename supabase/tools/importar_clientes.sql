-- LifeBox · importa a base de clientes da planilha da LifeBox
--
-- Uso (NÃO é migration — é operação; dado real de cliente, §12):
--
--   python -I supabase/tools/clientes_da_planilha.py .private/clientes/base_clientes.xlsx
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tools/importar_clientes.sql
--
-- Lê `.private/clientes/clientes.json`, que nunca vai para o repositório.
--
-- Para quê: o link público procura o cliente pelo telefone e preenche nome,
-- endereço, cidade e notas de entrega (`fn_link_identificar`). Com a base
-- carregada, quem já é cliente não digita tudo de novo no primeiro pedido.
--
-- REGRAS, e o porquê de cada uma:
--
-- 1. Casa pelo telefone E.164, que é a chave do sistema inteiro (§2).
--
-- 2. Cliente que JÁ EXISTE só ganha o que está VAZIO. Nunca sobrescreve: o que
--    está no banco foi digitado pela equipe ou pelo próprio cliente no link, e
--    é mais novo que a planilha. Rodar duas vezes não muda nada.
--
-- 3. Cliente novo entra como `lead_type = old` e `status = ativo`: a planilha
--    é de quem pediu nos últimos 6 meses, e Old Lead é quem já comprou (§6.2).
--
-- 4. Rota pelo NOME, entre as cadastradas. Nome que não existe fica sem rota e
--    é listado — criar rota a partir de planilha seria inventar cadastro.
--    "Pick Up" não é rota: vira `fulfillment_preference = pickup`.
--
-- 5. O que a planilha tem e o sistema não guarda no cliente fica de fora: a
--    forma de pagamento é do PEDIDO, e a semana do último pedido é histórico
--    que só existe com o pedido junto — inventar `customer_weeks` sem pedido
--    faria o Overview contar gente que não comprou.
--
-- A planilha não tem ZIP. O link pede na primeira vez e grava no cadastro.

\set ON_ERROR_STOP on
begin;

create temp table _arq(j jsonb) on commit drop;
\set clientes `cat .private/clientes/clientes.json`
insert into _arq values (:'clientes'::jsonb);

create temp table _cli on commit drop as
select x.*,
       (select r.id from routes r where lower(r.name) = lower(x.rota) limit 1) as route_id
  from _arq,
       jsonb_to_recordset(_arq.j) as x(
         linha int, phone_e164 text, first_name text, last_name text,
         street_address text, city text, rota text,
         fulfillment_preference fulfillment_type,
         delivery_notes text, office_notes text, kitchen_notes text);

do $$
declare
  v_total int; v_inval int; v_rota_desc int; v_novos int; v_exist int; v_compl int;
begin
  select count(*) into v_total from _cli;

  -- o servidor confere de novo: telefone que o link recusaria não entra
  select count(*) into v_inval from _cli where not fn_telefone_valido(phone_e164);
  if v_inval > 0 then
    raise exception 'importar_clientes: % telefone(s) que fn_telefone_valido recusa — confira a conversão', v_inval;
  end if;

  select count(*) into v_exist from _cli c join customers k using (phone_e164);

  insert into customers (first_name, last_name, phone_e164, street_address, city,
                         route_id, fulfillment_preference, delivery_notes,
                         office_notes, kitchen_notes, lead_type, status)
  select first_name, last_name, phone_e164, street_address, city,
         route_id, fulfillment_preference, delivery_notes,
         office_notes, kitchen_notes, 'old', 'ativo'
    from _cli
  on conflict (phone_e164) do nothing;
  get diagnostics v_novos = row_count;

  -- já existia: só completa o que está vazio
  update customers k set
    last_name      = coalesce(nullif(k.last_name, ''), c.last_name),
    street_address = coalesce(nullif(k.street_address, ''), c.street_address),
    city           = coalesce(nullif(k.city, ''), c.city),
    route_id       = coalesce(k.route_id, c.route_id),
    delivery_notes = coalesce(nullif(k.delivery_notes, ''), c.delivery_notes),
    office_notes   = coalesce(nullif(k.office_notes, ''), c.office_notes),
    kitchen_notes  = coalesce(nullif(k.kitchen_notes, ''), c.kitchen_notes)
    from _cli c
   where k.phone_e164 = c.phone_e164
     and k.created_at < now()          -- só os que existiam antes desta transação
     and (k.last_name is distinct from coalesce(nullif(k.last_name, ''), c.last_name)
       or k.street_address is distinct from coalesce(nullif(k.street_address, ''), c.street_address)
       or k.city is distinct from coalesce(nullif(k.city, ''), c.city)
       or k.route_id is distinct from coalesce(k.route_id, c.route_id)
       or k.delivery_notes is distinct from coalesce(nullif(k.delivery_notes, ''), c.delivery_notes)
       or k.office_notes is distinct from coalesce(nullif(k.office_notes, ''), c.office_notes)
       or k.kitchen_notes is distinct from coalesce(nullif(k.kitchen_notes, ''), c.kitchen_notes));
  get diagnostics v_compl = row_count;

  select count(*) into v_rota_desc from _cli where rota is not null and route_id is null;

  raise notice 'planilha: % clientes', v_total;
  raise notice '  novos cadastrados: %', v_novos;
  raise notice '  já existiam: % (completados com o que estava vazio: %)', v_exist, v_compl;
  raise notice '  rota que não existe no cadastro (ficaram sem rota): %', v_rota_desc;
  if v_rota_desc > 0 then
    raise notice '    nomes: %', (select string_agg(distinct rota, ', ') from _cli
                                   where rota is not null and route_id is null);
  end if;
end $$;

commit;
