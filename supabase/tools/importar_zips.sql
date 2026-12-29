-- LifeBox · importa a lista oficial de ZIPs de entrega
-- Fonte: "LifeBox_ZIP_Codes.pdf", enviada pela LifeBox em 07/12/2026
-- (76 cidades e localidades da aba CIDADES da planilha dela).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tools/importar_zips.sql
--
-- NÃO é migration: é cadastro dela, e a tela de Configurações continua sendo
-- o lugar de mexer depois. Roda de novo sem duplicar nada.
--
-- O que entra: só a coluna "ZIP codes de entrega" do PDF.
--
-- O que NÃO entra, de propósito (o PDF mesmo pede conferência):
--   · PO Box (P): caixa postal não recebe entrega em casa.
--   · Os outros "códigos especiais" (ZIP de universidade, empresa, órgão):
--     o PDF diz que exigem conferir o endereço.
--   · Natick (01760): consta como "Depende".
--   · East Boston, que estava fora da aba: "confirme a cobertura".
--
-- Charlestown, Hyde Park, Jamaica Plain, Mattapan, Roslindale e West Roxbury
-- também estavam fora da aba e entraram em 29/12/2026, quando a LifeBox
-- confirmou que entrega neles (DECISOES-ABERTAS item 35).
--
-- Só INSERE. ZIP que já existe fica como está — cidade, rota, ativo e pedido
-- mínimo podem ter sido acertados à mão na tela, e uma planilha não passa
-- por cima disso. Também não apaga nada: o que está cadastrado e não aparece
-- no PDF sai listado no fim, para a equipe decidir.
--
-- Fall River consta como "Boston / South Shore"; entra em South Shore, que é
-- onde fica no mapa (divisa com Rhode Island). A rota é editável na tela.
-- 02467 (Chestnut Hill) aparece em Brookline E em Newton; entra com o nome que
-- o correio usa, "Chestnut Hill" — o PDF pede para conferir o endereço.

begin;

-- a rota Milford é nova; as outras três já existem
insert into routes (name, position, active)
select 'Milford', coalesce(max(position), 0) + 1, true from routes
 where not exists (select 1 from routes where name = 'Milford');

create temp table zips_pdf (city text, rota text, zip text) on commit drop;

insert into zips_pdf (city, rota, zip)
select city, rota, unnest(zips) from (values
  -- South Shore
  ('Abington',      'South Shore', array['02351']),
  ('Avon',          'South Shore', array['02322']),
  ('Braintree',     'South Shore', array['02184']),
  ('Bridgewater',   'South Shore', array['02324']),
  ('Brockton',      'South Shore', array['02301','02302']),
  ('Fall River',    'South Shore', array['02720','02721','02723','02724']),
  ('Halifax',       'South Shore', array['02338']),
  ('Hanover',       'South Shore', array['02339']),
  ('Hanson',        'South Shore', array['02341']),
  ('Hingham',       'South Shore', array['02043']),
  ('Holbrook',      'South Shore', array['02343']),
  ('Medfield',      'South Shore', array['02052']),
  ('Middleborough', 'South Shore', array['02346']),
  ('Norwell',       'South Shore', array['02061']),
  ('Quincy',        'South Shore', array['02169','02170','02171']),
  ('Randolph',      'South Shore', array['02368']),
  ('Rockland',      'South Shore', array['02370']),
  ('South Easton',  'South Shore', array['02375']),
  ('Stoughton',     'South Shore', array['02072']),
  ('Taunton',       'South Shore', array['02718','02780']),
  ('Walpole',       'South Shore', array['02032','02071','02081']),
  ('Weymouth',      'South Shore', array['02188','02189','02190','02191']),
  ('Whitman',       'South Shore', array['02382']),
  -- Boston
  ('Allston',         'Boston', array['02134']),
  ('Arlington',       'Boston', array['02474','02476']),
  ('Billerica',       'Boston', array['01821']),
  ('Boston',          'Boston', array['02108','02109','02110','02111','02113','02114',
                                      '02115','02116','02118','02199','02210','02215']),
  ('Brighton',        'Boston', array['02135']),
  ('Brookline',       'Boston', array['02445','02446']),
  ('Chestnut Hill',   'Boston', array['02467']),
  ('Burlington',      'Boston', array['01803']),
  ('Cambridge',       'Boston', array['02138','02139','02140','02141','02142']),
  ('Chelmsford',      'Boston', array['01824','01863']),
  ('Charlestown',     'Boston', array['02129']),
  ('Chelsea',         'Boston', array['02150']),
  ('Dorchester',      'Boston', array['02121','02122','02124','02125']),
  ('Dracut',          'Boston', array['01826']),
  ('Hyde Park',       'Boston', array['02136']),
  ('Jamaica Plain',   'Boston', array['02130']),
  ('Lexington',       'Boston', array['02420','02421']),
  ('Lowell',          'Boston', array['01850','01851','01852','01854']),
  ('Lynn',            'Boston', array['01901','01902','01904','01905']),
  ('Malden',          'Boston', array['02148']),
  ('Mattapan',        'Boston', array['02126']),
  ('Medford',         'Boston', array['02155']),
  ('Melrose',         'Boston', array['02176']),
  ('Newton',          'Boston', array['02458','02459','02460','02461','02462','02464',
                                      '02465','02466','02468']),
  ('North Billerica', 'Boston', array['01862']),
  ('Peabody',         'Boston', array['01960']),
  ('Revere',          'Boston', array['02151']),
  ('Roslindale',      'Boston', array['02131']),
  ('Roxbury',         'Boston', array['02119','02120']),
  ('Salem',           'Boston', array['01970']),
  ('Saugus',          'Boston', array['01906']),
  ('Somerville',      'Boston', array['02143','02144','02145']),
  ('South Boston',    'Boston', array['02127']),
  ('Tewksbury',       'Boston', array['01876']),
  ('Wakefield',       'Boston', array['01880']),
  ('Waltham',         'Boston', array['02451','02452','02453']),
  ('Watertown',       'Boston', array['02472']),
  ('Wellesley',       'Boston', array['02481','02482']),
  ('West Roxbury',    'Boston', array['02132']),
  ('Wilmington',      'Boston', array['01887']),
  ('Woburn',          'Boston', array['01801']),
  -- Marlborough
  ('Berlin',       'Marlborough', array['01503']),
  ('Boylston',     'Marlborough', array['01505']),
  ('Clinton',      'Marlborough', array['01510']),
  ('Grafton',      'Marlborough', array['01519','01536','01560']),
  ('Holliston',    'Marlborough', array['01746']),
  ('Hopedale',     'Marlborough', array['01747']),
  ('Hudson',       'Marlborough', array['01749']),
  ('Marlborough',  'Marlborough', array['01752']),
  ('Medway',       'Marlborough', array['02053']),
  ('Millbury',     'Marlborough', array['01527']),
  ('Northborough', 'Marlborough', array['01532']),
  ('Shrewsbury',   'Marlborough', array['01545']),
  ('Southborough', 'Marlborough', array['01745','01772']),
  ('Westborough',  'Marlborough', array['01581']),
  ('Worcester',    'Marlborough', array['01602','01603','01604','01605','01606','01607',
                                           '01608','01609','01610']),
  -- Milford
  ('Ashland',   'Milford', array['01721']),
  ('Hopkinton', 'Milford', array['01748']),
  ('Milford',   'Milford', array['01757'])
) as t(city, rota, zips);

-- guard: ZIP repetido na lista (02210 e 02121 aparecem duas vezes no PDF)
do $$
declare v text;
begin
  select string_agg(zip, ', ') into v
    from (select zip from zips_pdf group by zip having count(*) > 1) d;
  if v is not null then raise exception 'ZIP repetido na lista: %', v; end if;
  if exists (select 1 from zips_pdf p where not exists
               (select 1 from routes r where r.name = p.rota)) then
    raise exception 'rota inexistente na lista';
  end if;
end $$;

\echo
\echo '== ja cadastrados, ficam como estao (rota diferente da do PDF marcada) =='
select z.zip, z.city as cidade_cadastrada, r.name as rota_cadastrada, p.rota as rota_pdf,
       case when r.name <> p.rota then '<< rota diferente' else '' end as obs
  from zips_pdf p
  join zip_codes z on z.zip = p.zip
  join routes r on r.id = z.route_id
 order by r.name <> p.rota desc, z.zip;

insert into zip_codes (zip, city, state, route_id, active)
select p.zip, p.city, 'MA', r.id, true
  from zips_pdf p
  join routes r on r.name = p.rota
on conflict (zip) do nothing;

\echo
\echo '== total por rota depois da importacao =='
select r.name as rota, count(z.zip) as zips, count(*) filter (where z.active) as ativos
  from routes r left join zip_codes z on z.route_id = r.id
 group by r.name, r.position order by r.position;

\echo
\echo '== cadastrados que NAO estao no PDF (nao mexi; decisao da LifeBox) =='
select z.zip, z.city, z.active
  from zip_codes z
 where not exists (select 1 from zips_pdf p where p.zip = z.zip)
 order by z.city, z.zip;

commit;
