# -*- coding: utf-8 -*-
"""Baixa as fotos dos pratos do Drive da LifeBox e prepara versoes de web.

    python supabase/tools/fotos_do_drive.py supabase/tools/catalogo_lifebox_2026.json

Precisa de Pillow (`pip install Pillow`) e de `curl` no PATH.

NAO SOBE NADA: so baixa, confere e reduz. O envio para o Storage e um passo
separado (fotos_para_o_storage.py), de proposito — assim uma queda de rede no
meio do download nao deixa metade do catalogo com foto e metade sem.

POR QUE REDUZIR. As fotos da LifeBox sao PNG de 1024x1536 com ate 3 MB. O
cartao do link mostra 20 pratos por pagina: seriam 60 MB para o cliente baixar,
no celular, antes de ver o primeiro prato. Medido em 02/12/2026: 80,8 MB
viraram 4,7 MB, e a 900px de largura a foto ainda cobre tela retina com folga
num cartao de ~380px.

A foto e guardada INTEIRA, so menor. O cartao corta em 4:3 por CSS
(`object-cover`), e cortar aqui tiraria do Catalogo a chance de mostrar outro
enquadramento depois.

Os arquivos vao para `.private/fotos/`, que o .gitignore ja cobre: sao 80 MB e
nao tem por que versionar o que o Drive da cliente ja guarda.
"""
import io, json, os, subprocess, sys
from PIL import Image

LARGURA = 900
QUALIDADE = 82

raiz = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
orig = os.path.join(raiz, '.private', 'fotos', 'originais')
web = os.path.join(raiz, '.private', 'fotos', 'web')
for d in (orig, web):
    if not os.path.isdir(d):
        os.makedirs(d)

cat = json.load(io.open(sys.argv[1], encoding='utf-8'))
# Prato sem foto na planilha (os brasileiros de C e D, em 07/12/2026) fica de
# fora; foto repetida entre pratos e baixada uma vez so.
vistos, pratos = set(), []
for p in (p for m in cat['menus'] for p in m['pratos']):
    if p.get('foto_drive_id') and p['foto_drive_id'] not in vistos:
        vistos.add(p['foto_drive_id'])
        pratos.append(p)
print('fotos a preparar:', len(pratos))
print('saida:', web)

falhas, total_antes, total_depois = [], 0, 0
for i, p in enumerate(pratos, 1):
    fid = p['foto_drive_id']
    bruto = os.path.join(orig, fid)

    # ja baixado fica: rodar de novo depois de uma queda nao refaz os 80 MB
    if not os.path.exists(bruto) or os.path.getsize(bruto) < 1000:
        r = subprocess.run(
            ['curl', '-sL', '--max-time', '120', '-o', bruto,
             'https://drive.google.com/uc?export=download&id=' + fid],
            capture_output=True)
        if r.returncode != 0:
            falhas.append((fid, p['name_pt'], 'curl %d' % r.returncode))
            continue

    # CONFERE que veio imagem. Quando o Drive recusa o download ele responde
    # 200 com uma PAGINA HTML, e sem esta checagem o catalogo ficaria com 40
    # arquivos que o navegador nao abre — falha que so aparece na tela do
    # cliente, semanas depois.
    try:
        im = Image.open(bruto)
        im.load()
    except Exception as e:
        falhas.append((fid, p['name_pt'], 'nao e imagem: %s' % e))
        continue

    total_antes += os.path.getsize(bruto)

    # PNG com transparencia vira JPEG sobre branco; sem isso o fundo sai preto
    if im.mode in ('RGBA', 'P', 'LA'):
        fundo = Image.new('RGB', im.size, (255, 255, 255))
        fundo.paste(im.convert('RGBA'), mask=im.convert('RGBA').split()[-1])
        im = fundo
    else:
        im = im.convert('RGB')

    if im.width > LARGURA:
        im = im.resize((LARGURA, round(im.height * LARGURA / im.width)), Image.LANCZOS)

    destino = os.path.join(web, fid + '.jpg')
    im.save(destino, 'JPEG', quality=QUALIDADE, optimize=True, progressive=True)
    total_depois += os.path.getsize(destino)
    print('%3d/%d  %s' % (i, len(pratos), p['name_pt'][:60]))

print()
print('preparadas: %d de %d' % (len(pratos) - len(falhas), len(pratos)))
print('peso total: %.1f MB -> %.1f MB' % (total_antes / 1048576.0, total_depois / 1048576.0))
if falhas:
    print()
    print('FALHARAM — provavelmente a pasta do Drive nao esta compartilhada:')
    for f in falhas:
        print(' -', f)
    sys.exit(1)
