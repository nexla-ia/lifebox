import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { AppLayout } from '../ui/AppLayout'
import { DeniedState, Loading } from '../ui/states'
import { HOME_BY_ROLE, useAuth } from '../lib/auth'
import { canAccess, SCREENS } from './screens'
import { Login } from './pages/Login'
import { EmDesenvolvimento } from './pages/EmDesenvolvimento'
import { CatalogoPage } from '../features/catalogo/CatalogoPage'
import { ConfigPage } from '../features/config/ConfigPage'
import { ClientesPage } from '../features/clientes/ClientesPage'
import { ConversasPage } from '../features/conversas/ConversasPage'
import { AgendaPage } from '../features/crm/AgendaPage'
import { EnviosPage } from '../features/envios/EnviosPage'
import { SemanaPage } from '../features/pedidos/SemanaPage'
import { ProducaoPage } from '../features/producao/ProducaoPage'
import { MontagemPage } from '../features/montagem/MontagemPage'
import { BagsPage } from '../features/montagem/BagsPage'
import { LinkPage } from '../features/link/LinkPage'
import { CardapioPage } from '../features/link/CardapioPage'
import { ConvitePage } from '../features/convite/ConvitePage'
import { OverviewPage } from '../features/overview/OverviewPage'
import { EtiquetasMarmitasPage } from '../features/etiquetas/EtiquetasMarmitasPage'
import { EtiquetasBagsPage } from '../features/etiquetas/EtiquetasBagsPage'
import { EtiquetaPratoPage } from '../features/etiquetas/EtiquetaPratoPage'

/** O guarda é a segunda camada; quem manda de verdade é a RLS no Supabase
 *  (§3). Aqui só evitamos mostrar tela vazia para quem não deveria chegar. */
function Guard({ path, children }: { path: string; children: React.ReactNode }) {
  const { profile, loading } = useAuth()
  // "Carregando" só enquanto NÃO há perfil. Com a tela já aberta, trocá-la
  // por um esqueleto desmonta o formulário e apaga o que estava digitado.
  if (loading && !profile) return <Loading label="Carregando seu acesso…" />
  if (!profile) return <Navigate to="/login" replace />
  if (!canAccess(profile.role, path)) return <DeniedState />
  return <>{children}</>
}

function RequireSession({ children }: { children: React.ReactNode }) {
  const { session, profile, loading } = useAuth()
  const loc = useLocation()
  if (loading && !profile) return <Loading label="Carregando…" />
  if (!session || !profile) return <Navigate to="/login" replace state={{ from: loc }} />
  return <>{children}</>
}

function HomeRedirect() {
  const { profile, loading } = useAuth()
  if (loading) return <Loading label="Carregando…" />
  if (!profile) return <Navigate to="/login" replace />
  return <Navigate to={HOME_BY_ROLE[profile.role]} replace />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      {/* §9.7 · fora do AppLayout e sem guarda: quem abre o link não fez login
          e não tem perfil. Quem protege é a RLS — o role anon só alcança as
          funções fn_link_* (migration 1400). */}
      <Route path="/pedido" element={<ErrorBoundary><LinkPage /></ErrorBoundary>} />
      {/* Cardápio aberto: o mesmo público e as mesmas funções do link, sem
          pedir telefone. "Quero pedir" leva ao /pedido (07/12/2026). */}
      <Route path="/cardapio" element={<ErrorBoundary><CardapioPage /></ErrorBoundary>} />

      {/* §3 · primeiro acesso: quem abre ainda não tem conta, então também
          fica fora do guarda. O token é a única credencial (migration 1600). */}
      <Route path="/convite/:token" element={<ConvitePage />} />

      {/* Etiquetas: folha Avery em tamanho real, FORA do AppLayout — a barra
          lateral e o respiro da tela deslocariam o recorte no papel. O guarda
          é o da tela de onde o botão sai: quem abre a Produção imprime as
          marmitas (a Cozinha também), quem abre a Montagem imprime as bags. */}
      <Route path="/etiquetas/marmitas" element={
        <RequireSession><ErrorBoundary>
          <Guard path="/producao"><EtiquetasMarmitasPage /></Guard>
        </ErrorBoundary></RequireSession>
      } />
      {/* etiqueta avulsa de um prato: sai da ficha do prato, no Catálogo */}
      <Route path="/etiquetas/prato/:id" element={
        <RequireSession><ErrorBoundary>
          <Guard path="/catalogo"><EtiquetaPratoPage /></Guard>
        </ErrorBoundary></RequireSession>
      } />
      <Route path="/etiquetas/bags" element={
        <RequireSession><ErrorBoundary>
          <Guard path="/montagem"><EtiquetasBagsPage /></Guard>
        </ErrorBoundary></RequireSession>
      } />

      <Route
        element={
          <RequireSession>
            <AppLayout />
          </RequireSession>
        }
      >
        <Route index element={<HomeRedirect />} />
        {SCREENS.map((s) => (
          <Route
            key={s.path}
            path={s.path}
            element={
              /* `key` reseta o boundary ao trocar de tela: sem isso a tela que
                 quebrou continua mostrando o erro depois de a pessoa clicar em
                 outro item do menu, e o sistema parece travado de vez. */
              <ErrorBoundary key={s.path}>
              <Guard path={s.path}>
                {s.path === '/overview' ? <OverviewPage />
                  : s.path === '/catalogo' ? <CatalogoPage />
                  : s.path === '/config' ? <ConfigPage />
                  : s.path === '/clientes' ? <ClientesPage />
                  : s.path === '/conversas' ? <ConversasPage />
                  : s.path === '/agenda' ? <AgendaPage />
                  : s.path === '/envios' ? <EnviosPage />
                  : s.path === '/semana' ? <SemanaPage />
                  : s.path === '/producao' ? <ProducaoPage />
                  : s.path === '/montagem' ? <MontagemPage />
                  : s.path === '/bags' ? <BagsPage />
                  : <EmDesenvolvimento screen={s} />}
              </Guard>
              </ErrorBoundary>
            }
          />
        ))}
        <Route path="*" element={<HomeRedirect />} />
      </Route>
    </Routes>
  )
}
