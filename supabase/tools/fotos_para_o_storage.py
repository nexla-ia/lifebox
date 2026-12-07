# -*- coding: utf-8 -*-
"""Sobe as fotos preparadas para o bucket dish-photos e liga a cada prato.

    python supabase/tools/fotos_para_o_storage.py supabase/tools/catalogo_lifebox_2026.json

Precisa das variaveis de `.env.local` no ambiente (VITE_SUPABASE_URL,
VITE_SUPABASE_ANON_KEY, E2E_EMAIL, E2E_SENHA) e de `curl` no PATH. Entra com a
sessao de um Administrador: o bucket e de leitura publica e escrita da equipe
(migration 0800), e a chave `service_role` nao entra aqui nem em lugar nenhum.

Roda depois de fotos_do_drive.py.

CAMINHO NO STORAGE: <dish_id>/planilha-2026.jpg — nome FIXO, nao timestamp como
a tela usa. A tela precisa de nome novo a cada envio porque a pessoa troca a
foto a mao; aqui o arquivo e sempre o mesmo da planilha, e nome fixo com upsert
deixa rodar de novo sem empilhar arquivo orfao no bucket.

NAO PASSA POR CIMA DA EQUIPE. Prato que ja tem foto diferente da da planilha
ganhou essa foto na tela do Catalogo, a mao — e a planilha nao sabe disso. Esse
prato fica como esta. Prato que ja tem a foto da planilha tambem e pulado: o
arquivo ja esta no bucket, e reenviar 40 fotos a cada menu novo e so espera.

CONFERE CADA PASSO, e os dois podem falhar calados: o upload devolve erro em
JSON com codigo 200 de curl, e a RLS barra UPDATE devolvendo ZERO LINHAS sem
erro nenhum. Sem as duas conferencias o script diria "40 fotos" com o bucket
cheio e o catalogo sem nenhuma.
"""
import io, json, os, subprocess, sys, urllib.parse

raiz = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
web = os.path.join(raiz, '.private', 'fotos', 'web')

try:
    URL = os.environ['VITE_SUPABASE_URL'].rstrip('/')
    ANON = os.environ['VITE_SUPABASE_ANON_KEY']
    EMAIL = os.environ['E2E_EMAIL']
    SENHA = os.environ['E2E_SENHA']
except KeyError as e:
    sys.exit('falta a variavel %s — carregue o .env.local antes' % e)


def curl(args):
    r = subprocess.run(['curl', '-s', '--max-time', '120'] + args, capture_output=True)
    return r.returncode, r.stdout.decode('utf-8', 'replace')


cod, saida = curl(['-X', 'POST', URL + '/auth/v1/token?grant_type=password',
                   '-H', 'apikey: ' + ANON, '-H', 'Content-Type: application/json',
                   '-d', json.dumps({'email': EMAIL, 'password': SENHA})])
tok = json.loads(saida).get('access_token') if saida.startswith('{') else None
if not tok:
    sys.exit('login falhou: ' + saida[:200])
AUTH = ['-H', 'apikey: ' + ANON, '-H', 'Authorization: Bearer ' + tok]
print('sessao de Administrador: ok')

cod, saida = curl(['-G', URL + '/rest/v1/dishes',
                   '--data-urlencode', 'select=id,name_pt,category,photos',
                   '--data-urlencode', 'active=eq.true'] + AUTH)
no_banco = {(d['name_pt'], d['category']): d for d in json.loads(saida)}
print('pratos ativos no banco:', len(no_banco))

cat = json.load(io.open(sys.argv[1], encoding='utf-8'))
pratos = [p for m in cat['menus'] for p in m['pratos']]

enviadas, erros, sem_par, sem_foto, da_equipe, ja_tinham = 0, [], [], [], [], 0
for i, p in enumerate(pratos, 1):
    d = no_banco.get((p['name_pt'], p['categoria']))
    if not d:
        sem_par.append(p['name_pt'])
        continue
    if not p.get('foto_drive_id'):
        sem_foto.append(p['name_pt'])
        continue

    caminho = urllib.parse.quote('dish-photos/%s/planilha-2026.jpg' % d['id'])
    publica = '%s/storage/v1/object/public/%s' % (URL, caminho)
    atuais = d.get('photos') or []
    if atuais == [publica]:
        ja_tinham += 1
        continue
    if atuais:
        da_equipe.append(p['name_pt'])
        continue

    arquivo = os.path.join(web, p['foto_drive_id'] + '.jpg')
    if not os.path.exists(arquivo):
        erros.append((p['name_pt'], 'foto nao preparada — rode fotos_do_drive.py'))
        continue

    cod, saida = curl(['-X', 'POST', '%s/storage/v1/object/%s' % (URL, caminho),
                       '-H', 'Content-Type: image/jpeg', '-H', 'x-upsert: true',
                       '--data-binary', '@' + arquivo] + AUTH)
    if cod != 0 or '"Key"' not in saida:
        erros.append((p['name_pt'], 'upload: ' + saida[:160]))
        continue

    cod, saida = curl(['-X', 'PATCH', '%s/rest/v1/dishes?id=eq.%s' % (URL, d['id']),
                       '-H', 'Content-Type: application/json',
                       '-H', 'Prefer: return=representation',
                       '-d', json.dumps({'photos': [publica]})] + AUTH)
    try:
        volta = json.loads(saida)
    except Exception:
        volta = []
    if not volta or volta[0].get('photos') != [publica]:
        erros.append((p['name_pt'], 'o prato nao ficou com a foto: ' + saida[:160]))
        continue

    enviadas += 1
    print('%3d/%d  ok  %s' % (i, len(pratos), p['name_pt'][:60]))

print()
print('fotos enviadas agora: %d  |  ja estavam: %d' % (enviadas, ja_tinham))
if sem_foto:
    print('sem foto na planilha (%d):' % len(sem_foto))
    for n in sem_foto:
        print(' -', n)
if da_equipe:
    print('com foto trocada pela equipe, mantida (%d):' % len(da_equipe))
    for n in da_equipe:
        print(' -', n)
if sem_par:
    print('sem prato correspondente no banco (rode importar_catalogo.sh antes):')
    for n in sem_par:
        print(' -', n)
if erros:
    print('ERROS:')
    for e in erros:
        print(' -', e)
    sys.exit(1)
