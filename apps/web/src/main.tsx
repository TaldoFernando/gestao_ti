import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes } from 'react-router';
import { logout, session, restoreSession } from './api';
import PasswordRecovery from './pages/PasswordRecovery';
import Login from './pages/Login';
import Overview from './pages/Overview';
import EquipmentPage from './pages/Equipment';
import SectorsPage from './pages/Sectors';
import { OpenTicket, TenantDirectory, TrackTicket } from './pages/Public';
import { TicketDetail, TicketList } from './pages/Tickets';
import Report from './pages/Report';
import Users from './pages/Users';
import Notifications from './pages/Notifications';
import Profile from './pages/Profile';
import PlatformTenants from './pages/PlatformTenants';
import './index.css';

function Layout() {
  const s = session();
  if (!s) return <Navigate to="/login" replace />;
  if (s.user.role === 'PLATFORM_ADMIN') return <Navigate to="/plataforma/prefeituras" replace />;
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex h-11 items-center text-[15px] transition ${isActive ? 'text-white before:mr-2.5 before:h-0.5 before:w-3.5 before:bg-gold' : 'hover:text-white'}`;
  return (
    <div className="min-h-screen bg-white font-sans text-ink md:grid md:grid-cols-[220px_1fr] print:block">
      <aside className="flex flex-wrap print:hidden items-center gap-x-6 bg-ink px-5 py-3 text-[#9a9a9a] md:sticky md:top-0 md:h-screen md:flex-col md:flex-nowrap md:items-stretch md:py-6">
        <div className="md:mb-6">
          <b className="text-lg font-semibold text-white">{s.user.tenantName ?? 'TI Prefeitura'}</b>
          <p className="text-xs text-[#9a9a9a]">Gestão de TI</p>
        </div>
        <nav className="-mx-1 flex max-w-full gap-5 overflow-x-auto whitespace-nowrap px-1 md:mx-0 md:flex-col md:gap-0 md:overflow-visible md:px-0" aria-label="Navegação principal">
          <NavLink to="/" end className={link}>Visão geral</NavLink>
          {s.user.role === 'TECNICO' && <NavLink to="/chamados" className={link}>Chamados</NavLink>}
          <NavLink to="/equipamentos" className={link}>Equipamentos</NavLink>
          <NavLink to="/setores" className={link}>Setores</NavLink>
          {s.user.role === 'TECNICO' && <NavLink to="/usuarios" className={link}>Usuários</NavLink>}
          {s.user.role === 'TECNICO' && <NavLink to="/notificacoes" className={link}>Notificações</NavLink>}
          <NavLink to="/perfil" className={link}>Meu perfil</NavLink>
        </nav>
        <div className="ml-auto text-sm md:ml-0 md:mt-auto">
          <p className="hidden text-white md:block">{s.user.name}</p>
          <button onClick={logout} className="h-11 underline-offset-4 hover:text-white hover:underline">Sair</button>
        </div>
      </aside>
      <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-9 print:p-0">
        <Outlet />
      </main>
    </div>
  );
}

function PlatformLayout() {
  const s = session();
  if (!s) return <Navigate to="/login" replace />;
  if (s.user.role !== 'PLATFORM_ADMIN') return <Navigate to="/" replace />;
  return (
    <div className="min-h-screen bg-white font-sans text-ink">
      <header className="flex items-center justify-between bg-ink px-5 py-4 text-white md:px-9">
        <div>
          <b className="text-lg font-semibold">Gestão da plataforma</b>
          <p className="text-sm text-[#9a9a9a]">{s.user.name}</p>
        </div>
        <button onClick={logout} className="h-11 underline-offset-4 hover:underline">Sair</button>
      </header>
      <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-9">
        <Outlet />
      </main>
    </div>
  );
}

restoreSession().catch(() => undefined).then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/esqueci-senha" element={<PasswordRecovery />} />
        <Route path="/redefinir-senha" element={<PasswordRecovery reset />} />
        <Route path="/login" element={<Login />} />
        <Route path="/prefeituras" element={<TenantDirectory />} />
        <Route path="/abrir-chamado" element={<Navigate to="/prefeituras" replace />} />
        <Route path="/acompanhar/:protocol?" element={<Navigate to="/prefeituras" replace />} />
        <Route path="/p/:slug/abrir-chamado" element={<OpenTicket />} />
        <Route path="/p/:slug/acompanhar/:protocol?" element={<TrackTicket />} />
        <Route path="/plataforma" element={<PlatformLayout />}>
          <Route index element={<Navigate to="prefeituras" replace />} />
          <Route path="prefeituras" element={<PlatformTenants />} />
        </Route>
        <Route element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="equipamentos" element={<EquipmentPage />} />
          <Route path="setores" element={<SectorsPage />} />
          <Route path="notificacoes" element={<Notifications />} />
          <Route path="perfil" element={<Profile />} />
          <Route path="chamados" element={<TicketList />} />
          <Route path="chamados/:id" element={<TicketDetail />} />
          <Route path="setores/:id/relatorio" element={<Report />} />
          <Route path="usuarios" element={<Users />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
));
