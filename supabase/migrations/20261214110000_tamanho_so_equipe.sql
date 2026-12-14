-- Tamanho desativado continua no Personalizado da EQUIPE, nunca no link
-- (reunião de 14/12/2026).
--
-- A LifeBox descontinuou o Medium, mas ainda há clientes antigos que pedem
-- nele. A regra: `sizes.active = false` tira o tamanho do link e dos planos;
-- se ele tiver preço em `custom_unit_prices`, a equipe ainda lança
-- Personalizado nele, e a produção e a montagem o contam.
--
-- A tela do link já mostra só tamanho ativo (`fn_link_catalogo` devolve
-- `sizes where active`), mas a tela é do cliente: o servidor confere de novo.
-- Sem isto, quem montasse a chamada à mão pediria Medium pelo link, pelo
-- preço do Personalizado. Mesmo SQLSTATE e mesma função de antes — o resto
-- dela não mudou.

create or replace function fn_link_validar_itens(
  p_week uuid, p_plan uuid, p_items jsonb
) returns void
language plpgsql stable security definer set search_path = public as $fn$
declare it jsonb; v_id uuid; v_size uuid;
begin
  if p_plan is not null
     and not exists (select 1 from plans where id = p_plan and active) then
    raise exception 'Esse plano não está mais disponível.' using errcode = 'LB422';
  end if;

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (it->>'type') = 'dish' then
      v_id := nullif(it->>'dish_id','')::uuid;
      -- do MENU DA SEMANA, não do catálogo: prato que não está no menu é prato
      -- que a cozinha não comprou ingrediente para fazer
      if not exists (
        select 1 from menu_dishes md
          join weeks w  on w.menu_id = md.menu_id
          join dishes d on d.id = md.dish_id
         where w.id = p_week and md.dish_id = v_id and d.active
      ) then
        raise exception 'Esse prato não está no menu desta semana.'
          using errcode = 'LB422';
      end if;
      -- tamanho desativado é só da equipe (14/12/2026)
      v_size := nullif(it->>'size_id','')::uuid;
      if v_size is not null
         and not exists (select 1 from sizes where id = v_size and active) then
        raise exception 'Esse tamanho não está mais disponível.'
          using errcode = 'LB422';
      end if;
    elsif (it->>'type') = 'addon' then
      v_id := nullif(it->>'addon_id','')::uuid;
      if not exists (select 1 from addons where id = v_id and active) then
        raise exception 'Esse adicional não está mais disponível.'
          using errcode = 'LB422';
      end if;
    end if;
  end loop;
end $fn$;
revoke execute on function fn_link_validar_itens(uuid, uuid, jsonb) from public, anon;
grant  execute on function fn_link_validar_itens(uuid, uuid, jsonb) to authenticated, service_role;
