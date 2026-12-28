import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { GROUP_LABEL, GROUP_ORDER } from '../../shared/agenda';
import { api, ApiError, messageOf } from './api';
import { Agenda, type AgendaSignal } from './components/Agenda';
import { Chat } from './components/Chat';
import { Icon } from './components/Icon';
import { InstallGuide } from './components/InstallGuide';
import { InstallPrompt } from './components/InstallPrompt';
import { Legal } from './components/Legal';
import { Login } from './components/Login';
import { ProjectDot } from './components/ProjectChip';
import { Settings } from './components/Settings';
import { Finance, useFinanceEnabled } from './finance/Finance';
import { isStandalone, syncPush } from './push';
import type { ChatAction, ChatChanged, MeResponse, Project } from './types';

type View = 'agenda' | 'ajustes' | 'financas';

const CHAT_HASH = '#/conversa';
const CHAT_KEY = 'aurea:conversa';

/** Tela de computador: a barra lateral aparece e a conversa fica ao lado da agenda. */
const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;

type Session =
  | { status: 'carregando' }
  | { status: 'fora' }
  | { status: 'erro'; message: string }
  | { status: 'dentro'; me: MeResponse };

const viewFromHash = (): View => {
  const { hash } = window.location;
  if (hash === '#/ajustes') return 'ajustes';
  // Finanças tem as suas próprias abas depois da barra: #/financas/contas, por exemplo.
  return hash === '#/financas' || hash.startsWith('#/financas/') ? 'financas' : 'agenda';
};

function chatStartsOpen(): boolean {
  if (window.location.hash === CHAT_HASH) return true;
  // No celular a conversa cobre parte da agenda, então começa fechada.
  // No computador com espaço, ela fica do jeito que a pessoa deixou (aberta, na primeira vez).
  if (!window.matchMedia('(min-width: 1100px)').matches) return false;
  try {
    return localStorage.getItem(CHAT_KEY) !== '0';
  } catch {
    return true;
  }
}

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
  const [hashView, setView] = useState<View>(viewFromHash);
  const financeOn = useFinanceEnabled(session.status === 'dentro');
  // Para quem não tem o módulo de finanças, o endereço dele cai na agenda.
  const view: View = hashView === 'financas' && financeOn === false ? 'agenda' : hashView;
  const [filter, setFilter] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(chatStartsOpen);
  /** A conversa só é montada quando aberta pela primeira vez; depois fica montada, mesmo fechada. */
  const [chatMounted, setChatMounted] = useState(chatOpen);
  const [chatFull, setChatFull] = useState(false);
  /** Muda quando a conversa é apagada em Ajustes, para o painel começar do zero. */
  const [chatEpoch, setChatEpoch] = useState(0);
  const [signal, setSignal] = useState<AgendaSignal>({ n: 0, at: 0, ids: [], dates: [] });

  const toggleChat = useCallback((open: boolean) => {
    setChatOpen(open);
    if (open) setChatMounted(true);
    else setChatFull(false);
    try {
      localStorage.setItem(CHAT_KEY, open ? '1' : '0');
    } catch {
      // Sem armazenamento: a escolha vale só para esta visita.
    }
  }, []);

  const reloadProjects = useCallback(() => {
    api
      .projects()
      .then((list) => setProjects(list.projects))
      .catch(() => undefined);
  }, []);

  /** Avisa a agenda do que a conversa mudou: ela recarrega, vai até lá e destaca as tarefas. */
  const tellAgenda = useCallback((actions: ChatAction[]) => {
    const onTasks = actions.filter((a) => a.date);
    setSignal((s) => ({
      n: s.n + 1,
      at: Date.now(),
      // Tarefa apagada não tem linha para destacar.
      ids: onTasks.filter((a) => a.kind !== 'apagada' && a.id).map((a) => a.id as string),
      dates: [...new Set(onTasks.map((a) => a.date as string))].sort(),
    }));
  }, []);

  const onChatChanged = useCallback(
    (changed: ChatChanged, actions: ChatAction[]) => {
      if (changed.projects) reloadProjects();
      if (changed.tasks) tellAgenda(actions);
      // A tela de Finanças, se estiver aberta, busca os números de novo.
      if (changed.finance) window.dispatchEvent(new Event('aurea:financas'));
    },
    [reloadProjects, tellAgenda],
  );

  const showOnAgenda = useCallback(
    (actions: ChatAction[]) => {
      if (viewFromHash() !== 'agenda') window.location.hash = '#/agenda';
      // No celular em tela cheia a agenda está escondida atrás da conversa.
      setChatFull(false);
      tellAgenda(actions);
    },
    [tellAgenda],
  );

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
      // Um link para a conversa abre o painel por cima da agenda, sem tirar a pessoa de onde está.
      if (window.location.hash === CHAT_HASH) toggleChat(true);
      else window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [toggleChat]);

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
  /** No celular, trocar de seção fecha a conversa, que estaria por cima. */
  const leaveChatOnPhone = () => {
    if (!isDesktop()) toggleChat(false);
  };
  const chatLink = {
    href: CHAT_HASH,
    role: 'button',
    'aria-pressed': chatOpen,
    className: chatOpen ? 'active' : '',
    onClick: (e: MouseEvent) => {
      e.preventDefault();
      toggleChat(!chatOpen);
    },
  };

  return (
    <div className={`shell${chatOpen ? ' chat-open' : ''}${chatOpen && chatFull ? ' chat-full' : ''}`}>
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
          <a {...chatLink}>
            <Icon name="conversa" /> Conversa
          </a>
          {financeOn && (
            <a href="#/financas" className={view === 'financas' ? 'active' : ''} aria-current={view === 'financas' ? 'page' : undefined}>
              <Icon name="financas" /> Finanças
            </a>
          )}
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

      <main className="main">
        {view === 'agenda' ? (
          <Agenda
            projects={projects}
            filter={activeFilter}
            onFilter={setFilter}
            signal={signal}
            chatOpen={chatOpen}
            onOpenChat={() => toggleChat(true)}
          />
        ) : view === 'financas' ? (
          financeOn && <Finance />
        ) : (
          <Settings
            me={me}
            projects={projects}
            onMe={(next) => setSession({ status: 'dentro', me: next })}
            onProjects={setProjects}
            onLogout={() => void logout()}
            onChatCleared={() => setChatEpoch((n) => n + 1)}
          />
        )}
      </main>

      {chatMounted && (
        <aside className={`chat-dock${chatOpen ? ' open' : ''}${chatFull ? ' full' : ''}`} hidden={!chatOpen} aria-label="Conversa com a Áurea">
          <Chat
            key={chatEpoch}
            me={me}
            visible={chatOpen}
            full={chatFull}
            onToggleFull={() => setChatFull((f) => !f)}
            onClose={() => toggleChat(false)}
            onChanged={onChatChanged}
            onShow={showOnAgenda}
          />
        </aside>
      )}

      <InstallPrompt withTabbar />

      <nav className="tabbar" aria-label="Seções">
        <a
          href="#/agenda"
          className={view === 'agenda' ? 'active' : ''}
          aria-current={view === 'agenda' ? 'page' : undefined}
          onClick={leaveChatOnPhone}
        >
          <Icon name="agenda" size={24} />
          Agenda
        </a>
        <a {...chatLink}>
          <Icon name="conversa" size={24} />
          Conversa
        </a>
        {financeOn && (
          <a
            href="#/financas"
            className={view === 'financas' ? 'active' : ''}
            aria-current={view === 'financas' ? 'page' : undefined}
            onClick={leaveChatOnPhone}
          >
            <Icon name="financas" size={24} />
            Finanças
          </a>
        )}
        <a
          href="#/ajustes"
          className={view === 'ajustes' ? 'active' : ''}
          aria-current={view === 'ajustes' ? 'page' : undefined}
          onClick={leaveChatOnPhone}
        >
          <Icon name="ajustes" size={24} />
          Ajustes
        </a>
      </nav>
    </div>
  );
}
