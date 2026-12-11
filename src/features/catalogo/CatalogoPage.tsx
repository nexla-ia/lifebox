import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { fetchCatalogo } from './api'
import { PlanosPrecos } from './PlanosPrecos'
import { Adicionais } from './Adicionais'
import { MenusCiclo } from './MenusCiclo'
import { Cupons } from './Cupons'
import { Proteinas } from './Proteinas'

/* Tela 9.5 · Catálogo e menus. Ref: protótipo 5a–5f.
 *
 * Administrador edita preço; Operação lê (§3). A trava real é a RLS — aqui só
 * escondemos o campo para não oferecer o que o banco vai recusar. */

type Aba = 'catalogo' | 'menus'

export function CatalogoPage() {
  const { profile } = useAuth()
  // Aba na URL, como no resto do sistema: recarregar no meio de um cadastro
  // voltava para a primeira aba, e não havia como mandar "abre os menus do
  // ciclo" para alguém.
  const [params, setParams] = useSearchParams()
  const aba: Aba = params.get('aba') === 'menus' ? 'menus' : 'catalogo'
  const setAba = (v: Aba) => setParams((q) => { q.set('aba', v); return q })
  const { data, loading, error, reload } = useQuery(fetchCatalogo, [])

  const podeEditarPrecos = profile?.role === 'admin'

  return (
    <div className="p-5 flex flex-col gap-4 min-h-screen">
      <header className="flex items-center gap-3 flex-wrap">
        <h1 className="text-base font-bold text-brand">Catálogo e menus</h1>

        <div className="flex bg-surface border border-line rounded-lg p-0.5 gap-0.5">
          {([['catalogo', 'Catálogo'], ['menus', 'Menus do ciclo']] as const).map(([v, rotulo]) => (
            <button
              key={v}
              onClick={() => setAba(v)}
              className={`rounded-md px-3.5 py-1 text-[12px] ${
                aba === v ? 'bg-brand text-cream font-semibold' : 'text-ink-2 hover:bg-cream'
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>

        <div className="flex-1" />

        {podeEditarPrecos ? (
          <span className="text-[11.5px] text-ink-muted">
            Mudar preço afeta só pedidos novos — os lançados guardam o valor da semana
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3 bg-muted-bg border border-line rounded-full px-3 py-1">
            🔒 Preços definidos pelo Administrador
          </span>
        )}
      </header>

      {aba === 'catalogo' ? (
        loading ? (
          <Loading shape="rows" label="Carregando catálogo…" />
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : data ? (
          <div className="flex flex-col gap-4">
            <PlanosPrecos catalogo={data} podeEditar={podeEditarPrecos} onSaved={reload} />
            <Adicionais podeEditar={podeEditarPrecos} />
            <Cupons podeEditar={podeEditarPrecos} />
          </div>
        ) : null
      ) : (
        <div className="flex flex-col gap-4">
          <MenusCiclo podeEditar={profile?.role === 'admin' || profile?.role === 'operacao'} />
          {/* junto dos pratos: é onde a equipe escolhe a proteína de cada um */}
          <Proteinas podeEditar={profile?.role === 'admin' || profile?.role === 'operacao'} />
        </div>
      )}
    </div>
  )
}
