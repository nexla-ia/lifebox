-- LifeBox · o rodízio de menus não tropeça na virada do ano
-- Ref: LIFEBOX_PROJECT.md §4 (4 menus em rotação automática)
--
-- fn_menu_do_ciclo contava pelo NÚMERO DA SEMANA NO ANO: (semana + offset - 1)
-- mod 4. Isso só gira certo em ano de 52 semanas. 2026 tem 53, e medido contra
-- o banco da cliente em 07/12/2026:
--
--   2026-W52 → 4   2026-W53 → 1   2027-W01 → 1   2027-W02 → 2
--
-- Duas semanas seguidas com o mesmo menu, e todo o rodízio de 2027 deslocado
-- uma casa — o mesmo erro de "o link está no menu da semana passada" que a
-- cliente relatou no mesmo dia, só que voltando sozinho a cada ano de 53
-- semanas, sem ninguém mexer em nada.
--
-- Agora conta SEMANAS CORRIDAS desde uma segunda-feira fixa. A âncora é a
-- segunda da 2026-W01 (29/12/2025): assim todo 2026 dá exatamente o mesmo menu
-- de antes, com o mesmo offset, e só o que vem depois da W53 muda. Semana que
-- já existe não muda nunca — `weeks.menu_id` é gravado na criação.
--
-- O mod é o positivo ((x % n) + n) % n: data anterior à âncora daria número
-- negativo, e o % do Postgres devolve negativo para negativo.

create or replace function fn_menu_do_ciclo(p_data date) returns int
language sql stable as $fn$
  with p as (
    -- floor, não divisão inteira: esta trunca para ZERO, e um domingo antes
    -- da âncora (-1 dia) cairia na semana da âncora em vez da anterior
    select floor((p_data - date '2025-12-29') / 7.0)::int as semanas,
           coalesce((select (value #>> '{}')::int from settings
                      where key = 'menu_cycle_offset'), 0) as deslocamento,
           greatest(coalesce((select (value #>> '{}')::int from settings
                               where key = 'menu_cycle_length'), 4), 1) as tamanho
  )
  select ((((semanas + deslocamento) % tamanho) + tamanho) % tamanho) + 1 from p
$fn$;

comment on function fn_menu_do_ciclo(date) is
  'Posição no ciclo de menus (§4) por semanas corridas desde 29/12/2025, mais '
  'menu_cycle_offset. Não usa o número da semana no ano: ano de 53 semanas '
  'repetiria um menu na virada.';
