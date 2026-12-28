-- As cidades atendidas, de uma vez, para o bot do WhatsApp (28/12/2026).
--
-- O cliente pergunta pela cidade ("vocês entregam em Natick?"), não pelo ZIP.
-- Conferir cidade por ferramenta dependia de o modelo lembrar de chamá-la, e
-- nos testes ele respondia de cabeça em uma de cada quatro perguntas — "sim"
-- para Natick sem ter olhado. Com a lista no prompt a resposta sai do cadastro
-- sempre, e sem as doze consultas que Newton custava pela API de CEP (14 s).
--
-- Quem responde continua sendo `zip_codes` (§6.1): a função só agrupa por
-- cidade o que `fn_link_zip` já responde ZIP a ZIP — cidade, estado, ZIPs
-- atendidos e pedido mínimo. Nada que o anon não alcance hoje digitando ZIPs
-- no link, e nada da rota, que é organização interna.
--
-- Devolve um OBJETO, não um array: o nó HTTP do n8n parte array em itens.

create or replace function fn_link_cidades() returns jsonb
language sql stable security definer set search_path = public as $fn$
  with z as (
    select z.zip, z.city, z.state, z.min_order_cents,
           lower(regexp_replace(trim(z.city), '\s+', ' ', 'g')) as chave
      from zip_codes z join routes r on r.id = z.route_id
     where z.active and r.active and coalesce(trim(z.city), '') <> ''
  ), c as (
    select min(city) as city, min(state) as state,
           jsonb_agg(zip order by zip) as zips,
           -- o maior mínimo da cidade: avisar o menor faria a pessoa montar o
           -- pedido e travar no fechamento
           max(min_order_cents) as min_order_cents
      from z group by chave
  )
  select jsonb_build_object('cidades',
    coalesce((select jsonb_agg(to_jsonb(c) order by c.city) from c), '[]'::jsonb));
$fn$;

revoke execute on function fn_link_cidades() from public;
grant  execute on function fn_link_cidades() to anon, authenticated;

comment on function fn_link_cidades() is
  'Cidades atendidas (§6.1), para o bot do WhatsApp: agrupa zip_codes ativos por cidade. '
  'Anon, como fn_link_zip; não expõe nada além do que fn_link_zip já responde.';
