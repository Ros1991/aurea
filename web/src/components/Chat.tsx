import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, ApiError, messageOf } from '../api';
import type { ChatAction, ChatActionKind, ChatMessage, ChatOffReason, MeResponse } from '../types';
import { Icon } from './Icon';

interface Props {
  me: MeResponse;
  /** A Áurea criou um projeto: a lista do app precisa ser recarregada. */
  onProjectsChanged: () => void;
}

/** A resposta que está chegando agora. */
interface Pending {
  text: string;
  reply: string;
  /** O que a Áurea está fazendo, quando usa uma ferramenta (ex.: "Olhando a agenda"). */
  status: string | null;
}

const MAX_LENGTH = 4000;

const SUGGESTIONS = ['Bom dia, Áurea!', 'Como está o meu dia hoje?', 'O que ficou pendente esta semana?'];

const ACTION_LABEL: Record<ChatActionKind, [string, string]> = {
  criada: ['tarefa criada', 'tarefas criadas'],
  feita: ['marcada como feita', 'marcadas como feitas'],
  reaberta: ['voltou a ficar pendente', 'voltaram a ficar pendentes'],
  movida: ['mudou de dia', 'mudaram de dia'],
  alterada: ['tarefa alterada', 'tarefas alteradas'],
  apagada: ['tarefa apagada', 'tarefas apagadas'],
  projeto: ['projeto criado', 'projetos criados'],
  lembranca: ['lembrança guardada', 'lembranças guardadas'],
  esquecida: ['lembrança esquecida', 'lembranças esquecidas'],
};

const ACTION_ORDER = Object.keys(ACTION_LABEL) as ChatActionKind[];

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Boa noite';
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(iso) === dayKey(today.toISOString())) return 'Hoje';
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
}

const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** A Áurea escreve texto simples; se escapar um **negrito**, ele vira negrito em vez de asteriscos. */
function renderText(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
}

function ActionSummary({ actions }: { actions: ChatAction[] }) {
  if (actions.length === 0) return null;
  const touchedAgenda = actions.some((a) => a.kind !== 'lembranca' && a.kind !== 'esquecida');
  return (
    <div className="chat-actions">
      {ACTION_ORDER.map((kind) => {
        const items = actions.filter((a) => a.kind === kind);
        if (!items.length) return null;
        const [one, many] = ACTION_LABEL[kind];
        return (
          <span key={kind} className="chat-action" title={items.map((a) => a.title).join('\n')}>
            <Icon name="feito" size={14} />
            {items.length === 1 ? `1 ${one}` : `${items.length} ${many}`}
          </span>
        );
      })}
      {touchedAgenda && (
        <a className="chat-action link" href="#/agenda">
          Ver na agenda
        </a>
      )}
    </div>
  );
}

function AuraAvatar({ mood }: { mood: 'normal' | 'pensando' | 'comemorando' }) {
  const file = mood === 'pensando' ? 'aura-pensando' : mood === 'comemorando' ? 'aura-comemorando' : 'aura-avatar';
  return <img className="chat-avatar" src={`/aura/${file}.svg`} alt="" width="36" height="36" />;
}

function OffNotice({ reason }: { reason: ChatOffReason | null }) {
  return (
    <div className="chat-empty">
      <img src="/aura/aura-atenta.svg" alt="" width="132" height="132" />
      <h2>A conversa ainda não está ligada</h2>
      <p>A agenda, os projetos e os lembretes funcionam normalmente. Só o bate-papo com a Áurea está em espera.</p>
      {reason === 'sem_chave' && <p className="chat-tech">Para quem cuida do app: defina ANTHROPIC_API_KEY no servidor.</p>}
    </div>
  );
}

export function Chat({ me, onProjectsChanged }: Props) {
  const [status, setStatus] = useState<'carregando' | 'pronto' | 'erro'>('carregando');
  const [loadError, setLoadError] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [reason, setReason] = useState<ChatOffReason | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** A resposta esperada não apareceu depois de um bom tempo: para de esperar e libera a escrita. */
  const [gaveUp, setGaveUp] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  /** Se a tela acompanha o fim da conversa. Deixa de acompanhar quando a pessoa rola para cima para reler. */
  const stick = useRef(true);
  const firstName = me.user.name.trim().split(/\s+/)[0] || '';

  const load = useCallback(async () => {
    const state = await api.chat();
    setEnabled(state.enabled);
    setReason(state.reason);
    setMessages(state.messages);
    return state;
  }, []);

  useEffect(() => {
    let alive = true;
    load()
      .then(() => alive && setStatus('pronto'))
      .catch((err) => {
        if (!alive) return;
        setLoadError(messageOf(err));
        setStatus('erro');
      });
    return () => {
      alive = false;
    };
  }, [load]);

  // Uma mensagem dela sem resposta significa que a Áurea ainda está respondendo no servidor (a pessoa
  // trocou de aba ou a conexão caiu no meio). A tela confere de tempos em tempos até a resposta aparecer.
  const last = messages[messages.length - 1];
  const waiting = status === 'pronto' && !pending && !gaveUp && last?.role === 'user';
  useEffect(() => {
    if (!waiting) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (++tries > 40) setGaveUp(true);
      else void load().catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  useEffect(() => {
    const onScroll = () => {
      const page = document.documentElement;
      stick.current = window.innerHeight + window.scrollY >= page.scrollHeight - 140;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    if (stick.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages, pending, status, error]);

  // A caixa de texto cresce com o conteúdo, até algumas linhas.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [draft, status]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || pending || waiting) return;
    setError(null);
    setDraft('');
    stick.current = true;
    setPending({ text, reply: '', status: null });
    try {
      await api.chatSend(text, (event) => {
        if (event.t === 'texto') {
          setPending((p) => p && { ...p, reply: p.reply + event.d, status: null });
        } else if (event.t === 'recomecar') {
          setPending((p) => p && { ...p, reply: event.texto });
        } else if (event.t === 'acao') {
          setPending((p) => p && { ...p, status: event.rotulo });
        } else if (event.t === 'fim') {
          setMessages((list) => [...list, event.userMessage, event.message]);
          setPending(null);
          if (event.changed.projects) onProjectsChanged();
        } else {
          setPending(null);
          setError(event.message);
          setDraft(text);
        }
      });
    } catch (err) {
      setPending(null);
      if (err instanceof ApiError && err.code === 'conexao_interrompida') {
        // O servidor termina a resposta mesmo sem a tela: recarrega para mostrar o que já chegou.
        const state = await load().catch(() => null);
        const arrived = state?.messages.some((m) => m.role === 'user' && m.content === text);
        if (!arrived) {
          setError('A conexão caiu antes de a mensagem chegar. Tente de novo.');
          setDraft(text);
        }
      } else {
        setError(messageOf(err));
        setDraft(text);
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // No computador, Enter envia e Shift+Enter quebra a linha. No celular, Enter quebra a linha
    // e o envio é pelo botão, como nos aplicativos de mensagem.
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  if (status === 'carregando') {
    return (
      <div className="chat">
        <p className="state" role="status">
          Abrindo a conversa…
        </p>
      </div>
    );
  }

  if (status === 'erro') {
    return (
      <div className="chat">
        <div className="state">
          <p>{loadError}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setStatus('carregando');
              load()
                .then(() => setStatus('pronto'))
                .catch((err) => {
                  setLoadError(messageOf(err));
                  setStatus('erro');
                });
            }}
          >
            Tentar de novo
          </button>
        </div>
      </div>
    );
  }

  const busy = pending !== null || waiting;
  const empty = messages.length === 0 && !pending;
  let lastDay = '';

  return (
    <div className="chat">
      <header className="chat-head">
        <img src="/aura/aura-avatar.svg" alt="" width="34" height="34" />
        <div>
          <h1>Áurea</h1>
          <p>Sua secretária particular</p>
        </div>
      </header>

      <div className="chat-list" role="log" aria-label="Conversa com a Áurea">
        {!enabled && empty && <OffNotice reason={reason} />}

        {enabled && empty && (
          <div className="chat-empty">
            <img
              src={new Date().getHours() >= 19 || new Date().getHours() < 5 ? '/aura/aura-boa-noite.svg' : '/aura/aura-boas-vindas.svg'}
              alt=""
              width="148"
              height="148"
            />
            <h2>
              {greeting()}
              {firstName ? `, ${firstName}` : ''}!
            </h2>
            <p>
              Eu sou a Áurea. Me conta como está o seu dia, o que você já fez ou o que precisa marcar, que eu cuido da
              agenda para você.
            </p>
            <div className="chat-suggestions">
              {SUGGESTIONS.map((s) => (
                <button type="button" key={s} className="filter-chip" onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const day = dayKey(m.createdAt);
          const separator = day !== lastDay;
          lastDay = day;
          const celebrate = m.actions.some((a) => a.kind === 'feita');
          return (
            <div key={m.id} className="chat-item">
              {separator && <div className="chat-day">{dayLabel(m.createdAt)}</div>}
              {m.role === 'user' ? (
                <div className="bubble-row mine">
                  <div className="bubble mine" title={timeLabel(m.createdAt)}>
                    {m.content}
                  </div>
                </div>
              ) : (
                <div className="bubble-row">
                  <AuraAvatar mood={celebrate ? 'comemorando' : 'normal'} />
                  <div className="bubble-col">
                    <div className="bubble" title={timeLabel(m.createdAt)}>
                      {renderText(m.content)}
                    </div>
                    <ActionSummary actions={m.actions} />
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {pending && (
          <div className="chat-item">
            <div className="bubble-row mine">
              <div className="bubble mine">{pending.text}</div>
            </div>
          </div>
        )}

        {busy && (
          <div className="chat-item">
            <div className="bubble-row">
              <AuraAvatar mood="pensando" />
              <div className="bubble-col">
                {pending?.reply ? (
                  <div className="bubble">{renderText(pending.reply)}</div>
                ) : (
                  <div className="bubble typing" role="status" aria-label="A Áurea está escrevendo">
                    <span />
                    <span />
                    <span />
                  </div>
                )}
                {pending?.status && <p className="chat-status">{pending.status}…</p>}
              </div>
            </div>
          </div>
        )}

        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}
      </div>

      {enabled && (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(draft);
          }}
        >
          <textarea
            ref={input}
            className="input"
            rows={1}
            maxLength={MAX_LENGTH}
            placeholder="Escreva para a Áurea…"
            aria-label="Mensagem para a Áurea"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="submit" className="chat-send" aria-label="Enviar" disabled={busy || !draft.trim()}>
            <Icon name="enviar" size={22} />
          </button>
        </form>
      )}
    </div>
  );
}
