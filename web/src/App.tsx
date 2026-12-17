import { useCallback, useEffect, useState } from 'react';
import { GROUP_LABEL, GROUP_ORDER } from '../../shared/agenda';
import { api, ApiError, messageOf } from './api';
import { Agenda } from './components/Agenda';
import { Chat } from './components/Chat';
import { Icon } from './components/Icon';
import { InstallGuide } from './components/InstallGuide';
import { InstallPrompt } from './components/InstallPrompt';
import { Legal } from './components/Legal';
import { Login } from './components/Login';
import { ProjectDot } from './components/ProjectChip';
import { Settings } from './components/Settings';
import { isStandalone, syncPush } from './push';
import type { MeResponse, Project } from './types';

type View = 'agenda' | 'conversa' | 'ajustes';

type Session =
  | { status: 'carregando' }
  | { status: 'fora' }
  | { status: 'erro'; message: string }
  | { status: 'dentro'; me: MeResponse };

const viewFromHash = (): View => {
  const hash = window.location.hash;
  return hash === '#/ajustes' ? 'ajustes' : hash === '#/conversa' ? 'conversa' : 'agenda';
};

export default function App() {
  // Páginas públicas, com endereço próprio para informar no cadastro do Google.
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/privacidade') return <Legal kind="privacidade" />;
  if (path === '/termos') return <Legal kind="termos" />;
  if (path === '/instalar') {
    // Quem instalou a partir desta página pode cair nela ao abrir o app: aí o lugar certo é a agenda.
    if (isStandalone()) window.location.replace('/');
    else return <InstallGuide />;
  }
  return <Main />;
}

function Main() {
  const [session, setSession] = useState<Session>({ status: 'carregando' });
  const [projects, setProjects] = useState<Project[]>([]);
  const [view, setView] = useState<View>(viewFromHash);
  const [filter, setFilter] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const me = await api.me();
      const list = await api.projects();
      setProjects(list.projects);
      setSession({ status: 'dentro', me });
      void syncPush(me.vapidPublicKey);
      // Os avisos saem no fuso do aparelho: se a pessoa viajar, o servidor acompanha.
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezone && timezone !== me.user.timezone) {
        api
          .updateMe({ timezone })
          .then((next) => setSession({ status: 'dentro', me: next }))
          .catch(() => undefined);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setSession({ status: 'fora' });
      else setSession({ status: 'erro', message: messageOf(err) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onHash = () => {
      setView(viewFromHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (session.status === 'carregando') {
    return (
      <div className="splash" role="status">
        <img src="/icons/icon.svg" alt="" width="56" height="56" />
        <p>Abrindo a sua agenda…</p>
      </div>
    );
  }

  if (session.status === 'erro') {
    return (
      <div className="splash">
        <img src="/icons/icon.svg" alt="" width="56" height="56" />
        <p>{session.message}</p>
        <button type="button" className="btn primary" onClick={() => void load()}>
          Tentar de novo
        </button>
      </div>
    );
  }

  if (session.status === 'fora') {
    return (
      <>
        <Login onLoggedIn={() => void load()} />
        <InstallPrompt withTabbar={false} />
      </>
    );
  }

  const { me } = session;
  const logout = async () => {
    await api.logout().catch(() => undefined);
    setFilter(null);
    setSession({ status: 'fora' });
  };
  const activeProjects = projects.filter((p) => !p.archived);
  // Um filtro que aponta para um projeto apagado ou arquivado deixa de valer.
  const activeFilter = filter && activeProjects.some((p) => p.id === filter) ? filter : null;

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/agenda">
          <img src="/icons/icon.svg" alt="" width="40" height="40" />
          <span>
            <strong>Áurea</strong>
            <small>Secretária particular</small>
          </span>
        </a>

        <nav className="side-nav" aria-label="Seções">
          <a href="#/agenda" className={view === 'agenda' ? 'active' : ''} aria-current={view === 'agenda' ? 'page' : undefined}>
            <Icon name="agenda" /> Agenda
          </a>
          <a href="#/conversa" className={view === 'conversa' ? 'active' : ''} aria-current={view === 'conversa' ? 'page' : undefined}>
            <Icon name="conversa" /> Conversa
          </a>
          <a href="#/ajustes" className={view === 'ajustes' ? 'active' : ''} aria-current={view === 'ajustes' ? 'page' : undefined}>
            <Icon name="ajustes" /> Ajustes
          </a>
        </nav>

        {view === 'agenda' && (
          <div className="side-projects">
            <h3>Projetos</h3>
            <button
              type="button"
              className={activeFilter === null ? 'side-item active' : 'side-item'}
              aria-pressed={activeFilter === null}
              onClick={() => setFilter(null)}
            >
              Todos
            </button>
            {GROUP_ORDER.map((group) => {
              const items = activeProjects.filter((p) => p.group === group);
              if (!items.length) return null;
              return (
                <div key={group}>
                  <h4>{GROUP_LABEL[group]}</h4>
                  {items.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className={activeFilter === p.id ? 'side-item active' : 'side-item'}
                      aria-pressed={activeFilter === p.id}
                      onClick={() => setFilter(activeFilter === p.id ? null : p.id)}
                    >
                      <ProjectDot color={p.color} />
                      <span>{p.name}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        <div className="side-user">
          {me.user.picture ? (
            <img src={me.user.picture} alt="" width="36" height="36" referrerPolicy="no-referrer" />
          ) : (
            <span className="avatar" aria-hidden="true">
              {me.user.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="side-user-name">{me.user.name}</span>
          <button type="button" className="icon-btn" aria-label="Sair da conta" title="Sair" onClick={() => void logout()}>
            <Icon name="sair" />
          </button>
        </div>
      </aside>

      <main className={view === 'conversa' ? 'main main-chat' : 'main'}>
        {view === 'agenda' ? (
          <Agenda projects={projects} filter={activeFilter} onFilter={setFilter} />
        ) : view === 'conversa' ? (
          <Chat
            me={me}
            onProjectsChanged={() => {
              api
                .projects()
                .then((list) => setProjects(list.projects))
                .catch(() => undefined);
            }}
          />
        ) : (
          <Settings
            me={me}
            projects={projects}
            onMe={(next) => setSession({ status: 'dentro', me: next })}
            onProjects={setProjects}
            onLogout={() => void logout()}
          />
        )}
      </main>

      <InstallPrompt withTabbar />

      <nav className="tabbar" aria-label="Seções">
        <a href="#/agenda" className={view === 'agenda' ? 'active' : ''} aria-current={view === 'agenda' ? 'page' : undefined}>
          <Icon name="agenda" size={24} />
          Agenda
        </a>
        <a href="#/conversa" className={view === 'conversa' ? 'active' : ''} aria-current={view === 'conversa' ? 'page' : undefined}>
          <Icon name="conversa" size={24} />
          Conversa
        </a>
        <a href="#/ajustes" className={view === 'ajustes' ? 'active' : ''} aria-current={view === 'ajustes' ? 'page' : undefined}>
          <Icon name="ajustes" size={24} />
          Ajustes
        </a>
      </nav>
    </div>
  );
}
