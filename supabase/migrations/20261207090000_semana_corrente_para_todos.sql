-- LifeBox · Produção e Montagem abrem na semana do CALENDÁRIO
-- Ref: LIFEBOX_PROJECT.md §4 (semana), §3 (Cozinha só lê)
--
-- Relato da cliente, segunda 07/12/2026: "já era pra ser a semana 50". Produção
-- e Montagem liam "a última semana que existe" (`order by starts_on desc limit
-- 1`), porque a Cozinha não escreve em `weeks` e quem cria a semana é a tela
-- Semana ou o link, no primeiro acesso. Numa segunda de manhã, antes de alguém
-- abrir uma das duas, a W50 não existia — e a Cozinha via as quantidades da
-- W49 como se fossem da semana atual. Rótulo errado é o de menos: é a folha
-- de produção da semana PASSADA na frente de quem vai cozinhar.
--
-- Criar a semana é escrita, mas é a escrita mais inofensiva do sistema: sai
-- inteira de `settings` e do ciclo de menus, é idempotente, e o link público
-- já a faz para qualquer pessoa sem login. Negá-la à Cozinha não protegia
-- nada; só a deixava olhando para a semana errada.
--
-- SECURITY DEFINER com guard de perfil ATIVO — qualquer um dos três. O anon
-- continua fora: para ele a porta é fn_link_*.

create or replace function fn_semana_corrente()
returns table (id uuid, iso_code text, starts_on date, ends_on date,
               menu_id uuid, cutoff_at timestamptz)
language plpgsql security definer set search_path = public as $fn$
declare
  v_id uuid;
begin
  if current_role_of() is null then
    raise exception 'Entre com um usuário ativo.' using errcode = 'LB403';
  end if;

  -- chamado numa variável ANTES do select: dentro do WHERE, função volátil
  -- não roda quando a tabela não tem linha (CLAUDE.md, link público)
  v_id := fn_ensure_week(null);

  return query
    select w.id, w.iso_code, w.starts_on, w.ends_on, w.menu_id, w.cutoff_at
      from weeks w where w.id = v_id;
end $fn$;

revoke execute on function fn_semana_corrente() from public, anon;
grant  execute on function fn_semana_corrente() to authenticated;
