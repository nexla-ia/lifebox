#!/usr/bin/env bash
# LifeBox · importa o catálogo da planilha da cliente
#
#   bash supabase/tools/importar_catalogo.sh              # cluster local
#   DATABASE_URL=... bash supabase/tools/importar_catalogo.sh   # Supabase
#
# Não é migration: é operação, e roda de novo a cada planilha nova. Ver o
# cabeçalho de importar_catalogo.sql para o que ele faz e por quê.

set -euo pipefail
cd "$(dirname "$0")/../.."

PORT="${LIFEBOX_PGPORT:-5440}"
DB_URL="${DATABASE_URL:-postgresql://postgres@localhost:$PORT/lifebox}"
ARQUIVO="supabase/tools/catalogo_lifebox_2026.json"

[ -f "$ARQUIVO" ] || { echo "ERRO: não achei $ARQUIVO" >&2; exit 1; }

# Conferir ANTES é o que separa "não rodou" de "rodou e deu zero". Runner que
# reporta sucesso sem ter conectado é o pior resultado possível.
if ! psql "$DB_URL" -tAc 'select 1' >/dev/null 2>&1; then
  echo "ERRO: não consegui conectar ao banco." >&2
  echo "      cluster local parado? rode: npm run db:up" >&2
  exit 1
fi

# O JSON é a fonte: se ele estiver quebrado, melhor parar aqui do que no meio
# da transação.
python -c "import io,json,sys; json.load(io.open(sys.argv[1],encoding='utf-8'))" "$ARQUIVO" \
  || { echo "ERRO: $ARQUIVO não é JSON válido" >&2; exit 1; }

echo "banco: $(psql "$DB_URL" -tAc 'select current_database()')"
export PGCLIENTENCODING=UTF8
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tools/importar_catalogo.sql
