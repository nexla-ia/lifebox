-- LifeBox · proteína do prato, com cor, na folha da cozinha
-- Ref: LIFEBOX_PROJECT.md §9.3 · pedido da cliente, 11/12/2026
--
-- A planilha da cozinha pinta a linha de cada prato pela proteína: frango
-- amarelo, carne azul, peixe e frutos do mar verde, peru rosa, porco laranja.
-- É assim que a bancada separa o que vai para cada panela, e a cliente pediu
-- a mesma divisão na folha de Produção.
--
-- `dishes.protein_tag` existe desde a primeira migration, mas era texto livre
-- com a lista FIXA no código da tela (FormPrato) — e quase vazio: em
-- 11/12/2026 só 2 dos 80 pratos ativos tinham proteína. A lista vira cadastro
-- (`proteins`), com a cor, e o código passa a ser chave estrangeira: nome e
-- cor se mudam na tela, sem mexer em prato nenhum.
--
-- Os códigos continuam os de antes ('frango', 'carne'…), então nenhum prato
-- que já tinha proteína perde o que tinha.

create table if not exists proteins (
  code     text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  label_pt text not null,
  -- cor de FUNDO da linha na folha. Clara de propósito: o número por cima
  -- tem de ler a um braço de distância, e a folha vai para impressora comum.
  -- Nula = proteína sem cor (ovos, vegetariano): a linha fica branca.
  color    text check (color ~ '^#[0-9a-fA-F]{6}$'),
  position int not null default 0,
  active   boolean not null default true
);

alter table proteins enable row level security;
drop policy if exists proteins_staff_read  on proteins;
drop policy if exists proteins_staff_write on proteins;
-- Operação edita prato (§3), e proteína é cadastro de prato: sem preço,
-- sem cliente. A Cozinha não precisa da tabela — a cor chega pela folha.
create policy proteins_staff_read  on proteins for select using (is_staff());
create policy proteins_staff_write on proteins for all
  using (is_staff()) with check (is_staff());

-- As cores são as da planilha da cliente (tons claros do Google Sheets).
insert into proteins (code, label_pt, color, position) values
  ('frango',      'Frango',                  '#FFF2CC', 1),
  ('carne',       'Carne bovina',            '#CFE2F3', 2),
  ('seafood',     'Peixes e frutos do mar',  '#D9EAD3', 3),
  ('peru',        'Peru (turkey)',           '#F9CBF4', 4),
  ('porco',       'Porco',                   '#FCE5CD', 5),
  ('ovos',        'Ovos',                    null,      6),
  ('vegetariano', 'Vegetariano',             null,      7)
on conflict (code) do nothing;

-- valor que algum prato tenha e a lista antiga não tinha: vira proteína sem
-- cor, em vez de a chave estrangeira recusar a migration inteira
insert into proteins (code, label_pt, position)
select distinct lower(trim(d.protein_tag)), initcap(trim(d.protein_tag)), 99
  from dishes d
 where nullif(trim(d.protein_tag), '') is not null
   and lower(trim(d.protein_tag)) ~ '^[a-z0-9_]{2,30}$'
on conflict (code) do nothing;

update dishes set protein_tag = nullif(lower(trim(protein_tag)), '')
 where protein_tag is distinct from nullif(lower(trim(protein_tag)), '');
update dishes set protein_tag = null
 where protein_tag is not null and protein_tag not in (select code from proteins);

alter table dishes drop constraint if exists dishes_protein_tag_fkey;
alter table dishes add constraint dishes_protein_tag_fkey
  foreign key (protein_tag) references proteins(code)
  on update cascade on delete set null;

-- Preenche pelo NOME só o prato de refeição que ainda não tem proteína: o que
-- a equipe já escolheu na tela não é tocado. A ordem importa — "espaguete com
-- turkey à bolonhesa" é peru, não carne; "almôndegas de peru" também.
-- Breakfast fica de fora: a planilha dela não pinta breakfast.
-- Feijoada e o que não casar ficam sem proteína, para a equipe escolher.
update dishes d set protein_tag = x.p
  from (
    select id,
           case
             when lower(name_pt) ~ '(til[aá]pia|salm[aã]o|bacalh|camar[aã]o|moqueca|peixe|atum)'
               then 'seafood'
             when lower(name_pt) ~ '\m(peru|turkey)\M' then 'peru'
             when lower(name_pt) ~ '\m(porco|lombo|pernil|costelinha)' then 'porco'
             when lower(name_pt) ~ '\m(frango|sobrecoxa)' then 'frango'
             when lower(name_pt) ~ '\m(carne|bolonhesa)' then 'carne'
           end as p
      from dishes
     where protein_tag is null
       and category in ('classico', 'brasileiro')
  ) x
 where d.id = x.id and x.p is not null;

-- ---------------------------------------------------------------------------
-- A folha da cozinha leva a proteína. Igual à de 20260930140000, com as três
-- colunas novas no FIM (create or replace view só aceita acrescentar no fim).
-- É a proteína ATUAL do prato, não snapshot: corrigir o cadastro tem de
-- corrigir a folha que vai ser impressa amanhã.
create or replace view v_production
with (security_invoker = false) as
select o.week_id,
       oi.dish_id,
       oi.name_snapshot    as dish_name_pt,
       oi.category_snapshot as category,
       s.code              as size_code,
       sum(oi.qty)::int    as qty,
       bool_or(o.post_cutoff) as has_post_cutoff,
       sum(oi.qty) filter (where o.post_cutoff)::int as qty_post_cutoff,
       -- 999999 = fora do menu desta semana; ordena depois de todo o resto
       coalesce(min(md.position), 999999) as menu_position,
       p.label_pt          as protein_label,
       p.color             as protein_color,
       p.position          as protein_position
  from order_items oi
  join orders o  on o.id = oi.order_id
  left join sizes s on s.id = oi.size_id
  left join weeks w on w.id = o.week_id
  left join menu_dishes md
         on md.menu_id = w.menu_id and md.dish_id = oi.dish_id
  left join dishes d   on d.id = oi.dish_id
  left join proteins p on p.code = d.protein_tag
 where oi.item_type = 'dish'
   -- pedido cancelado não vira comida (20260930140000)
   and o.canceled_at is null
 group by o.week_id, oi.dish_id, oi.name_snapshot, oi.category_snapshot, s.code,
          p.label_pt, p.color, p.position;

revoke all on v_production from public, anon;
grant select on v_production to authenticated;
