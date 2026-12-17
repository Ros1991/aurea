import { useEffect, useState } from 'react';
import { GROUP_LABEL, GROUP_ORDER, isValidTime, LEAD_OPTIONS } from '../../../shared/agenda';
import { api, messageOf } from '../api';
import { useInstall } from '../install';
import { disablePush, enablePush, isSubscribed, pushSupport } from '../push';
import type { Memory, MeResponse, Project } from '../types';
import { Icon } from './Icon';
import { ProjectDot } from './ProjectChip';
import { ProjectEditor } from './ProjectEditor';

interface Props {
  me: MeResponse;
  projects: Project[];
  onMe: (me: MeResponse) => void;
  onProjects: (projects: Project[]) => void;
  onLogout: () => void;
  /** A conversa foi apagada: o painel aberto precisa esvaziar também. */
  onChatCleared: () => void;
}

export function Settings({ me, projects, onMe, onProjects, onLogout, onChatCleared }: Props) {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Ajustes</h1>
      </header>
      <NotificationsCard me={me} onMe={onMe} />
      <InstallCard />
      <AuraCard onCleared={onChatCleared} />
      <ProjectsCard projects={projects} onProjects={onProjects} />
      <AccountCard me={me} onLogout={onLogout} />
    </div>
  );
}

type Message = { kind: 'ok' | 'erro'; text: string };

const leadLabel = (minutes: number) =>
  minutes === 0 ? 'Na hora' : minutes === 60 ? '1 hora antes' : `${minutes} minutos antes`;

function NotificationsCard({ me, onMe }: { me: MeResponse; onMe: (me: MeResponse) => void }) {
  const [support] = useState(pushSupport);
  const [blocked, setBlocked] = useState(() => support === 'ok' && Notification.permission === 'denied');
  /** Se este aparelho está inscrito. null enquanto confere. */
  const [active, setActive] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [morningTime, setMorningTime] = useState(me.user.morningTime);

  useEffect(() => {
    isSubscribed()
      .then(setActive)
      .catch(() => setActive(false));
  }, []);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ kind: 'ok', text });
    } catch (err) {
      setMessage({ kind: 'erro', text: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  const enable = () =>
    run(async () => {
      try {
        await enablePush(me.vapidPublicKey);
      } finally {
        setBlocked(Notification.permission === 'denied');
      }
      setActive(true);
      onMe(await api.me());
      return 'Notificações ativadas neste aparelho.';
    });

  const disable = () =>
    run(async () => {
      await disablePush();
      setActive(false);
      onMe(await api.me());
      return 'Notificações desativadas neste aparelho.';
    });

  const test = (delaySeconds: number) =>
    run(async () => {
      const result = await api.pushTest(delaySeconds);
      if (result.scheduled) {
        return `Teste agendado. Feche o app ou bloqueie a tela: a notificação chega em ${delaySeconds} segundos.`;
      }
      // O servidor apaga inscrições que o serviço de push diz não existirem mais; a tela acompanha.
      if (result.removed) {
        setActive(await isSubscribed());
        onMe(await api.me());
      }
      if (!result.sent) {
        const reason = result.errors?.[0] ? ` (${result.errors[0]})` : '';
        throw new Error(`A notificação não saiu${reason}. Desative e ative as notificações de novo.`);
      }
      return result.sent === 1
        ? 'Notificação enviada para 1 aparelho.'
        : `Notificação enviada para ${result.sent} aparelhos.`;
    });

  const save = (settings: Parameters<typeof api.updateMe>[0]) => run(async () => onMe(await api.updateMe(settings)));

  const devices = me.pushDevices;

  return (
    <section className="card" aria-labelledby="titulo-notificacoes">
      <h2 id="titulo-notificacoes">Notificações</h2>

      {support === 'precisa-instalar' && (
        <div className="alert">
          <p>
            <strong>No iPhone, as notificações só funcionam com a Áurea na tela de início.</strong>
          </p>
          <ol>
            <li>No Safari, toque em Compartilhar (o quadrado com a seta para cima).</li>
            <li>Escolha “Adicionar à Tela de Início”.</li>
            <li>Abra a Áurea pelo ícone novo e volte a esta tela para ativar.</li>
          </ol>
        </div>
      )}

      {support === 'sem-suporte' && (
        <p className="alert">Este navegador não recebe notificações. No iPhone, é preciso o iOS 16.4 ou mais novo.</p>
      )}

      {support === 'ok' && (
        <>
          <div className="setting">
            <div>
              <strong>Neste aparelho</strong>
              <p>
                {active === null
                  ? 'Conferindo…'
                  : active
                    ? 'Ativas. Os lembretes chegam mesmo com o app fechado.'
                    : 'Desativadas.'}
              </p>
            </div>
            {active ? (
              <button type="button" className="btn" disabled={busy} onClick={() => void disable()}>
                Desativar
              </button>
            ) : (
              <button type="button" className="btn primary" disabled={busy || active === null || blocked} onClick={() => void enable()}>
                <Icon name="sino" size={18} /> Ativar
              </button>
            )}
          </div>
          {blocked && (
            <p className="alert erro">
              As notificações estão bloqueadas para a Áurea. Libere nas configurações do aparelho ou do navegador e
              volte a esta tela.
            </p>
          )}
        </>
      )}

      <div className="setting">
        <div>
          <strong>Testar</strong>
          <p>
            {devices === 0
              ? 'Ative as notificações em um aparelho para poder testar.'
              : devices === 1
                ? '1 aparelho recebe os lembretes desta conta.'
                : `${devices} aparelhos recebem os lembretes desta conta.`}
          </p>
        </div>
        <div className="setting-actions">
          <button type="button" className="btn" disabled={busy || devices === 0} onClick={() => void test(0)}>
            Enviar agora
          </button>
          <button type="button" className="btn" disabled={busy || devices === 0} onClick={() => void test(30)}>
            Enviar em 30 s
          </button>
        </div>
      </div>

      {message && (
        <p className={`alert ${message.kind}`} role="status">
          {message.text}
        </p>
      )}

      <div className="setting">
        <label htmlFor="antecedencia">
          <strong>Aviso de cada tarefa</strong>
          <p>Vale para tarefas com horário, em projetos com aviso ligado.</p>
        </label>
        <select
          id="antecedencia"
          className="input compact"
          disabled={busy}
          value={me.user.notifyLeadMin}
          onChange={(e) => void save({ notifyLeadMin: Number(e.target.value) })}
        >
          {LEAD_OPTIONS.map((minutes) => (
            <option key={minutes} value={minutes}>
              {leadLabel(minutes)}
            </option>
          ))}
        </select>
      </div>

      <div className="setting">
        <label htmlFor="bom-dia">
          <strong>Bom-dia com o resumo do dia</strong>
          <p>Uma notificação pela manhã com quantas tarefas você tem e qual é a primeira.</p>
        </label>
        <div className="setting-actions">
          <input
            type="time"
            className="input compact"
            aria-label="Horário do bom-dia"
            disabled={busy || !me.user.morningEnabled}
            value={morningTime}
            onChange={(e) => setMorningTime(e.target.value)}
            onBlur={() => {
              if (isValidTime(morningTime) && morningTime !== me.user.morningTime) void save({ morningTime });
              else setMorningTime(me.user.morningTime);
            }}
          />
          <input
            id="bom-dia"
            type="checkbox"
            className="switch"
            disabled={busy}
            checked={me.user.morningEnabled}
            onChange={(e) => void save({ morningEnabled: e.target.checked })}
          />
        </div>
      </div>
    </section>
  );
}

function InstallCard() {
  const { mode, install } = useInstall();
  return (
    <section className="card" aria-labelledby="titulo-aplicativo">
      <h2 id="titulo-aplicativo">Aplicativo</h2>
      <div className="setting">
        <div>
          <strong>{mode === 'instalado' ? 'Instalada neste aparelho' : 'Instalar a Áurea'}</strong>
          <p>
            {mode === 'instalado'
              ? 'Você está usando a Áurea como aplicativo.'
              : mode === 'iphone'
                ? 'No iPhone, é preciso adicionar a Áurea à Tela de Início para receber notificações.'
                : 'Com ícone próprio, em tela cheia e com as notificações no nome da Áurea.'}
          </p>
        </div>
        <div className="setting-actions">
          {mode === 'botao' && (
            <button type="button" className="btn primary" onClick={() => void install()}>
              <Icon name="instalar" size={18} /> Instalar
            </button>
          )}
          <a className="btn" href="/instalar">
            {mode === 'instalado' ? 'Instalar em outro aparelho' : 'Ver o passo a passo'}
          </a>
        </div>
      </div>
    </section>
  );
}

function AuraCard({ onCleared }: { onCleared: () => void }) {
  /** null enquanto carrega. */
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  useEffect(() => {
    api
      .memories()
      .then((result) => setMemories(result.memories))
      .catch((err) => {
        setMemories([]);
        setMessage({ kind: 'erro', text: messageOf(err) });
      });
  }, []);

  const forget = async (memory: Memory) => {
    setMessage(null);
    try {
      await api.deleteMemory(memory.id);
      setMemories((list) => (list ?? []).filter((m) => m.id !== memory.id));
    } catch (err) {
      setMessage({ kind: 'erro', text: messageOf(err) });
    }
  };

  const clear = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await api.chatClear();
      onCleared();
      setMessage({ kind: 'ok', text: 'Conversa apagada. A agenda e as lembranças continuam como estavam.' });
    } catch (err) {
      setMessage({ kind: 'erro', text: messageOf(err) });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <section className="card" aria-labelledby="titulo-aura">
      <h2 id="titulo-aura">Conversa</h2>
      <p className="card-text">
        O que a Áurea guardou das conversas para seguir sempre: suas rotinas, regras e preferências. Para ensinar
        algo novo, é só contar para ela na conversa.
      </p>

      {memories === null && <p className="card-text">Carregando…</p>}
      {memories?.length === 0 && (
        <p className="card-text">
          Nada guardado ainda. Experimente dizer: “depois da academia sempre tomo café por 15 minutos”.
        </p>
      )}
      {memories && memories.length > 0 && (
        <ul className="memory-list">
          {memories.map((m) => (
            <li key={m.id}>
              <span>{m.content}</span>
              <button type="button" className="icon-btn" aria-label={`Esquecer: ${m.content}`} title="Esquecer" onClick={() => void forget(m)}>
                <Icon name="fechar" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="setting">
        <div>
          <strong>Apagar a conversa</strong>
          <p>Remove as mensagens trocadas com a Áurea. A agenda e as lembranças ficam.</p>
        </div>
        <div className="setting-actions">
          {confirming ? (
            <>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void clear()}>
                Apagar mesmo
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>
                Cancelar
              </button>
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setConfirming(true)}>
              Apagar
            </button>
          )}
        </div>
      </div>

      {message && (
        <p className={`alert ${message.kind}`} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}

function ProjectsCard({ projects, onProjects }: { projects: Project[]; onProjects: (projects: Project[]) => void }) {
  /** Projeto aberto no editor; 'novo' para criar. */
  const [editing, setEditing] = useState<Project | 'novo' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleNotify = async (project: Project) => {
    setError(null);
    try {
      const result = await api.updateProject(project.id, { notify: !project.notify });
      onProjects(projects.map((p) => (p.id === project.id ? result.project : p)));
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const onSaved = (project: Project) => {
    const exists = projects.some((p) => p.id === project.id);
    onProjects(exists ? projects.map((p) => (p.id === project.id ? project : p)) : [...projects, project]);
    setEditing(null);
  };

  const onDeleted = (id: string) => {
    onProjects(projects.filter((p) => p.id !== id));
    setEditing(null);
  };

  return (
    <section className="card" aria-labelledby="titulo-projetos">
      <div className="card-head">
        <h2 id="titulo-projetos">Projetos</h2>
        <button type="button" className="btn small" onClick={() => setEditing('novo')}>
          <Icon name="mais" size={16} /> Novo projeto
        </button>
      </div>
      <p className="card-text">O projeto é a etiqueta de cada tarefa. O sino liga ou desliga o aviso no horário.</p>

      {error && (
        <p className="alert erro" role="alert">
          {error}
        </p>
      )}

      {GROUP_ORDER.map((group) => {
        const items = projects.filter((p) => p.group === group);
        if (!items.length) return null;
        return (
          <div key={group} className="project-group">
            <h3>{GROUP_LABEL[group]}</h3>
            <ul className="project-list">
              {items.map((p) => (
                <li key={p.id} className={p.archived ? 'archived' : ''}>
                  <ProjectDot color={p.color} />
                  <div className="project-info">
                    <strong>
                      {p.name}
                      {p.archived && <span className="tag">Arquivado</span>}
                    </strong>
                    {p.description && <p>{p.description}</p>}
                  </div>
                  <button
                    type="button"
                    className={`icon-btn${p.notify ? ' on' : ''}`}
                    aria-pressed={p.notify}
                    aria-label={`Avisar no horário das tarefas de ${p.name}`}
                    title={p.notify ? 'Avisa no horário' : 'Não avisa'}
                    onClick={() => void toggleNotify(p)}
                  >
                    <Icon name={p.notify ? 'sino' : 'sinoMudo'} />
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Editar ${p.name}`} onClick={() => setEditing(p)}>
                    <Icon name="lapis" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      {editing && (
        <ProjectEditor
          project={editing === 'novo' ? null : editing}
          onSaved={onSaved}
          onDeleted={onDeleted}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function AccountCard({ me, onLogout }: { me: MeResponse; onLogout: () => void }) {
  return (
    <section className="card" aria-labelledby="titulo-conta">
      <h2 id="titulo-conta">Conta</h2>
      <div className="setting">
        <div className="account">
          {me.user.picture ? (
            <img src={me.user.picture} alt="" width="44" height="44" referrerPolicy="no-referrer" />
          ) : (
            <span className="avatar large" aria-hidden="true">
              {me.user.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div>
            <strong>{me.user.name}</strong>
            <p>{me.user.email}</p>
          </div>
        </div>
        <button type="button" className="btn" onClick={onLogout}>
          <Icon name="sair" size={18} /> Sair
        </button>
      </div>
      <p className="card-text">
        Fuso horário dos lembretes: {me.user.timezone.replace(/_/g, ' ')}. Ele acompanha o aparelho em que você abre
        a Áurea.
      </p>
      <p className="card-text">
        <a href="/privacidade">Política de privacidade</a> · <a href="/termos">Termos de uso</a> ·{' '}
        <a href="/instalar">Como instalar</a>
      </p>
    </section>
  );
}
