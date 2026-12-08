"""LifeBox · converte a planilha de clientes da LifeBox em JSON para importar.

    python -I supabase/tools/clientes_da_planilha.py .private/clientes/base_clientes.xlsx

Lê a aba de clientes ("Últimos 6 meses", 08/12/2026) e grava
`.private/clientes/clientes.json`. É dado real de cliente (§12): entrada e
saída ficam em `.private/`, que o .gitignore cobre. Este script não imprime
nome, telefone nem endereço — só contagem e número de linha, para dar para
conferir na planilha sem o dado sair dela.

Colunas esperadas: Cliente, WhatsApp, Rota, Forma de pagamento, Endereço,
Cidade, Semana do último pedido, Notas de entrega e retirada, Office Notes,
Kitchen Notes.

O telefone é normalizado com AS MESMAS regras de `src/lib/telefone.ts`: EUA
(10 dígitos, ou 11 começando em 1) e Brasil só pelo tamanho (12 ou 13
começando em 55). O que for ambíguo fica DE FORA, listado pela linha — chutar
o país cria cliente com número errado, e o link nunca o acharia.
"""
import json
import re
import sys
from pathlib import Path

from openpyxl import load_workbook

COLUNAS = ['Cliente', 'WhatsApp', 'Rota', 'Forma de pagamento', 'Endereço', 'Cidade',
           'Semana do último pedido', 'Notas de entrega e retirada', 'Office Notes',
           'Kitchen Notes']


def telefone(bruto):
    d = re.sub(r'\D', '', str(bruto or ''))
    if len(d) == 10:
        return '+1' + d
    if len(d) == 11 and d[0] == '1':
        return '+' + d
    if len(d) in (12, 13) and d.startswith('55'):
        return '+' + d
    return None


def texto(v):
    s = re.sub(r'\s+', ' ', str(v or '')).strip()
    return s or None


def semana(v):
    """'30/11 a 04/12/2026 (W49)' -> '2026-W49', para escolher a linha mais
    recente quando o mesmo telefone aparece duas vezes."""
    m = re.search(r'/(\d{4}) \(W(\d{1,2})\)', str(v or ''))
    return f'{m.group(1)}-W{int(m.group(2)):02d}' if m else None


def main(origem):
    sys.stdout.reconfigure(encoding='utf-8')
    ws = load_workbook(origem, read_only=True, data_only=True).worksheets[0]
    linhas = list(ws.iter_rows(values_only=True))
    cab = [texto(c) for c in linhas[0]]
    if cab[:len(COLUNAS)] != COLUNAS:
        sys.exit(f'ERRO: cabeçalho diferente do esperado.\n  veio:     {cab}\n  esperado: {COLUNAS}')

    por_tel, fora = {}, []
    for n, r in enumerate(linhas[1:], start=2):
        if not any(c not in (None, '') for c in r):
            continue
        r = list(r) + [None] * (len(COLUNAS) - len(r))
        tel = telefone(r[1])
        if not tel:
            fora.append((n, 'sem telefone válido'))
            continue
        nome = (texto(r[0]) or '').split(' ')
        rota = texto(r[2]) or ''
        retirada = 'pick up' in rota.lower()
        cidade = texto(r[5])
        if cidade and cidade.islower():
            cidade = cidade.title()
        c = {
            'linha': n,
            'phone_e164': tel,
            'first_name': nome[0] or None,
            'last_name': ' '.join(nome[1:]) or None,
            'street_address': texto(r[4]),
            'city': cidade,
            'rota': None if retirada else (rota or None),
            'fulfillment_preference': 'pickup' if retirada else 'delivery',
            'delivery_notes': texto(r[7]),
            'office_notes': texto(r[8]),
            'kitchen_notes': texto(r[9]),
            'ultima_semana': semana(r[6]),
        }
        if not c['first_name']:
            fora.append((n, 'sem nome'))
            continue
        antes = por_tel.get(tel)
        if antes:
            # a linha do pedido mais recente vence; a outra é listada
            velha, nova = sorted([antes, c], key=lambda x: x['ultima_semana'] or '')
            por_tel[tel] = nova
            fora.append((velha['linha'], f'telefone repetido (fica a linha {nova["linha"]})'))
        else:
            por_tel[tel] = c

    destino = Path('.private/clientes/clientes.json')
    destino.parent.mkdir(parents=True, exist_ok=True)
    clientes = sorted(por_tel.values(), key=lambda x: x['linha'])
    destino.write_text(json.dumps(clientes, ensure_ascii=False, indent=0), encoding='utf-8')

    print(f'{len(clientes)} clientes em {destino}')
    print(f"  retirada (Pick Up): {sum(1 for c in clientes if c['fulfillment_preference'] == 'pickup')}")
    for n, motivo in sorted(fora):
        print(f'  fora: linha {n} — {motivo}')


if __name__ == '__main__':
    main(sys.argv[1])
