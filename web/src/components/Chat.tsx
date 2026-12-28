import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, ApiError, messageOf } from '../api';
import type { ChatAction, ChatActionKind, ChatChanged, ChatMessage, ChatOffReason, MeResponse } from '../types';
import { canListen, canSpeak, listen, startReading, stopSpeaking, unlockSpeech, type ListenEnd, type Listening } from '../voice';
import { Icon } from './Icon';

interface Props {
  me: MeResponse;
  /** O painel está na tela. Fechado, ele continua montado para não perder uma resposta em andamento. */
  visible: boolean;
  /** No celular: ocupa a tela toda em vez de dividir com a agenda. */
  full: boolean;
  onToggleFull: () => void;
  onClose: () => void;
  /** A Áurea mexeu em alguma coisa: a agenda e a lista de projetos precisam acompanhar. */
  onChanged: (changed: ChatChanged, actions: ChatAction[]) => void;
  /** A pessoa pediu para ver na agenda o que uma resposta mudou. */
  onShow: (actions: ChatAction[]) => void;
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

const ALL_CHANGED: ChatChanged = { tasks: true, projects: true, memories: true };

/** Onde fica guardado se a pessoa quer ouvir as respostas em voz. */
const VOICE_KEY = 'aurea:voz';

/** O que dizer quando o ditado termina sem texto. */
const LISTEN_NOTE: Record<ListenEnd, string | null> = {
  ok: null,
  silencio: 'Não ouvi nada. Toque no microfone e fale de novo.',
  bloqueado: 'O microfone está bloqueado para a Áurea. Libere nas configurações do navegador ou do aparelho.',
  sem_microfone: 'Não encontrei um microfone neste aparelho.',
  sem_rede: 'Para ouvir você, o aparelho precisa de internet. Confira a conexão e tente de novo.',
  falhou: 'Não consegui ouvir por aqui. Se o teclado do seu aparelho tiver um microfone, dá para ditar por ele.',
};

function voiceSaved(): boolean {
  try {
    return localStorage.getItem(VOICE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Junta o que a pessoa ditou ao que já estava escrito na caixa. */
function withDictation(base: string, spoken: string): string {
  if (base) return `${base} ${spoken}`;
  return spoken.charAt(0).toUpperCase() + spoken.slice(1);
}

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
  financas: ['ajuste nas finanças', 'ajustes nas finanças'],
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

interface ListenButton {
  /** Esta resposta está sendo lida agora. */
  on: boolean;
  toggle: () => void;
}

function ActionSummary({
  actions,
  onShow,
  listen,
}: {
  actions: ChatAction[];
  onShow: (actions: ChatAction[]) => void;
  /** Botão de ouvir a resposta; ausente quando o aparelho não lê em voz alta. */
  listen: ListenButton | null;
}) {
  if (actions.length === 0 && !listen) return null;
  // Tarefa apagada não tem mais o que mostrar na agenda.
  const showable = actions.some((a) => a.date && a.kind !== 'apagada');
  return (
    <div className="chat-actions">
      {listen && (
        <button
          type="button"
          className={`chat-listen${listen.on ? ' on' : ''}`}
          aria-label={listen.on ? 'Parar a leitura' : 'Ouvir esta resposta'}
          aria-pressed={listen.on}
          title={listen.on ? 'Parar' : 'Ouvir'}
          onClick={listen.toggle}
        >
          <Icon name={listen.on ? 'parar' : 'som'} size={16} />
        </button>
      )}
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
      {showable && (
        <button type="button" className="chat-action link" onClick={() => onShow(actions)}>
          Ver na agenda
        </button>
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
      <h3>A conversa ainda não está ligada</h3>
      <p>A agenda, os projetos e os lembretes funcionam normalmente. Só o bate-papo com a Áurea está em espera.</p>
      {reason === 'sem_chave' && <p className="chat-tech">Para quem cuida do app: defina ANTHROPIC_API_KEY no servidor.</p>}
    </div>
  );
}

/** A conversa com a Áurea, num painel que fica ao lado da agenda (ou por cima dela, no celular). */
export function Chat({ me, visible, full, onToggleFull, onClose, onChanged, onShow }: Props) {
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
  /** A Áurea lê em voz alta as respostas das mensagens enviadas daqui para a frente. */
  const [voiceOn, setVoiceOn] = useState(() => canSpeak() && voiceSaved());
  /** A mensagem que está sendo lida agora. */
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  /** Recado curto sobre o microfone (não ouviu nada, está bloqueado...). */
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const ear = useRef<Listening | null>(null);
  /** A pessoa voltou a digitar durante o ditado: o que ainda chegar dele não entra mais na caixa. */
  const typedOver = useRef(false);
  const hearable = canListen();
  const speakable = canSpeak();
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Se a lista acompanha o fim da conversa. Deixa de acompanhar quando a pessoa rola para cima para reler. */
  const stick = useRef(true);
  const firstName = me.user.name.trim().split(/\s+/)[0] || '';

  const load = useCallback(async () => {
    const state = await api.chat();
    setEnabled(state.enabled);
    setReason(state.reason);
    setMessages(state.messages);
    return state;
  }, []);

  const start = useCallback(() => {
    setStatus('carregando');
    load()
      .then(() => setStatus('pronto'))
      .catch((err) => {
        setLoadError(messageOf(err));
        setStatus('erro');
      });
  }, [load]);

  useEffect(start, [start]);

  // Uma mensagem dela sem resposta significa que a Áurea ainda está respondendo no servidor (a pessoa
  // fechou o app ou a conexão caiu no meio). A tela confere de tempos em tempos até a resposta aparecer.
  const last = messages[messages.length - 1];
  const waiting = status === 'pronto' && !pending && !gaveUp && last?.role === 'user';
  useEffect(() => {
    if (!waiting) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (++tries > 40) {
        setGaveUp(true);
        return;
      }
      load()
        .then((state) => {
          // A resposta chegou sem a tela ver as mudanças acontecendo: a agenda se atualiza agora.
          const reply = state.messages[state.messages.length - 1];
          if (reply?.role === 'assistant' && reply.actions.length > 0) onChanged(ALL_CHANGED, reply.actions);
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [waiting, load, onChanged]);

  // No computador, abrir a conversa já deixa o cursor na caixa de texto. No celular isso abriria o teclado.
  useEffect(() => {
    if (visible && status === 'pronto' && window.matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [visible, status]);

  const quiet = useCallback(() => {
    stopSpeaking();
    setSpeaking(null);
  }, []);

  // Conversa fechada não ouve nem fala.
  useEffect(() => {
    if (visible) return;
    ear.current?.stop();
    quiet();
  }, [visible, quiet]);

  useEffect(() => {
    const onHide = () => {
      if (document.hidden) ear.current?.stop();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      ear.current?.stop();
      stopSpeaking();
    };
  }, []);

  useEffect(() => {
    if (!voiceNote) return;
    const timer = setTimeout(() => setVoiceNote(null), 9000);
    return () => clearTimeout(timer);
  }, [voiceNote]);

  const toggleListening = () => {
    if (ear.current) {
      ear.current.stop();
      return;
    }
    // O microfone não deve ouvir a própria Áurea falando.
    quiet();
    setVoiceNote(null);
    typedOver.current = false;
    const base = draft.trim();
    const started = listen(
      (spoken) => {
        if (!typedOver.current) setDraft(withDictation(base, spoken).slice(0, MAX_LENGTH));
      },
      (why) => {
        ear.current = null;
        setListening(false);
        setVoiceNote(LISTEN_NOTE[why]);
        // No computador o cursor volta para a caixa: é só conferir e apertar Enter.
        if (why === 'ok' && window.matchMedia('(pointer: fine)').matches) input.current?.focus();
      },
    );
    if (!started) {
      setVoiceNote(LISTEN_NOTE.falhou);
      return;
    }
    ear.current = started;
    setListening(true);
  };

  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    try {
      localStorage.setItem(VOICE_KEY, next ? '1' : '0');
    } catch {
      // Sem armazenamento (navegação privada): vale só enquanto a tela estiver aberta.
    }
    setSpeaking(null);
    if (next) {
      // Confirma em voz. No iPhone, falar dentro do toque também é o que libera a leitura das respostas.
      ear.current?.stop();
      startReading(() => undefined)?.feed('Pronto! Agora eu leio as respostas para você.', true);
    } else {
      stopSpeaking();
    }
  };

  const toggleReading = (message: ChatMessage) => {
    if (speaking === message.id) {
      quiet();
      return;
    }
    ear.current?.stop();
    const reader = startReading(() => setSpeaking((id) => (id === message.id ? null : id)));
    if (!reader) return;
    setSpeaking(message.id);
    reader.feed(message.content, true);
  };

  // A caixa de texto cresce com o conteúdo, até algumas linhas.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [draft, status, visible]);

  // A lista acompanha o fim da conversa. Vem depois do ajuste da caixa de texto, que muda a altura
  // da lista; e reabrir a conversa mostra sempre as últimas mensagens.
  const wasVisible = useRef(visible);
  useLayoutEffect(() => {
    if (visible && !wasVisible.current) stick.current = true;
    wasVisible.current = visible;
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, pending, status, error, visible, full, draft, voiceNote]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || pending || waiting) return;
    setError(null);
    setDraft('');
    setGaveUp(false);
    stick.current = true;
    setVoiceNote(null);
    ear.current?.stop();
    typedOver.current = true;
    // Com a voz ligada, a resposta é lida frase por frase enquanto chega. Este é o toque da pessoa:
    // é aqui que o iPhone precisa ouvir a primeira fala (muda) para deixar ler o que vier depois.
    let reading = false;
    const reader = voiceOn
      ? startReading(() => {
          reading = false;
          setSpeaking(null);
        })
      : null;
    if (reader) {
      reading = true;
      unlockSpeech();
    } else {
      quiet();
    }
    const hush = () => {
      if (reading) quiet();
      reading = false;
    };
    let said = '';
    setPending({ text, reply: '', status: null });
    try {
      await api.chatSend(text, (event) => {
        if (event.t === 'texto') {
          said += event.d;
          reader?.feed(said, false);
          setPending((p) => p && { ...p, reply: p.reply + event.d, status: null });
        } else if (event.t === 'recomecar') {
          said = event.texto;
          reader?.restart(said);
          setPending((p) => p && { ...p, reply: event.texto });
        } else if (event.t === 'acao') {
          setPending((p) => p && { ...p, status: event.rotulo });
        } else if (event.t === 'mudou') {
          onChanged(event.changed, event.actions);
        } else if (event.t === 'fim') {
          reader?.feed(said || event.message.content, true);
          if (reading) setSpeaking(event.message.id);
          setMessages((items) => [...items, event.userMessage, event.message]);
          setPending(null);
        } else {
          hush();
          setPending(null);
          setError(event.message);
          setDraft(text);
        }
      });
    } catch (err) {
      hush();
      setPending(null);
      if (err instanceof ApiError && err.code === 'conexao_interrompida') {
        // O servidor termina a resposta mesmo sem a tela: recarrega para mostrar o que já chegou.
        const state = await load().catch(() => null);
        const arrived = state?.messages.some((m) => m.role === 'user' && m.content === text);
        if (arrived) {
          onChanged(ALL_CHANGED, []);
        } else {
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

  const busy = pending !== null || waiting;
  const empty = messages.length === 0 && !pending;
  const night = new Date().getHours() >= 19 || new Date().getHours() < 5;
  let lastDay = '';

  return (
    <section className="chat">
      <header className="chat-head">
        <img src="/aura/aura-avatar.svg" alt="" width="34" height="34" />
        <div>
          <h2>Áurea</h2>
          <p>Sua secretária particular</p>
        </div>
        <div className="chat-head-actions">
          {speakable && enabled && status === 'pronto' && (
            <button
              type="button"
              className={`icon-btn${voiceOn ? ' on' : ''}`}
              aria-label="A Áurea responde em voz"
              aria-pressed={voiceOn}
              title={voiceOn ? 'Respostas em voz: ligadas' : 'Respostas em voz: desligadas'}
              onClick={toggleVoice}
            >
              <Icon name={voiceOn ? 'som' : 'somMudo'} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn only-mobile"
            aria-label={full ? 'Dividir a tela com a agenda' : 'Abrir a conversa em tela cheia'}
            title={full ? 'Dividir com a agenda' : 'Tela cheia'}
            onClick={onToggleFull}
          >
            <Icon name={full ? 'descer' : 'subir'} />
          </button>
          <button type="button" className="icon-btn" aria-label="Fechar a conversa" title="Fechar" onClick={onClose}>
            <Icon name="fechar" />
          </button>
        </div>
      </header>

      {status === 'carregando' && (
        <p className="state" role="status">
          Abrindo a conversa…
        </p>
      )}

      {status === 'erro' && (
        <div className="state">
          <p>{loadError}</p>
          <button type="button" className="btn" onClick={start}>
            Tentar de novo
          </button>
        </div>
      )}

      {status === 'pronto' && (
        <div
          className="chat-list"
          ref={list}
          role="log"
          aria-label="Conversa com a Áurea"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
          }}
        >
          {!enabled && empty && <OffNotice reason={reason} />}

          {enabled && empty && (
            <div className="chat-empty">
              <img src={night ? '/aura/aura-boa-noite.svg' : '/aura/aura-boas-vindas.svg'} alt="" width="132" height="132" />
              <h3>
                {greeting()}
                {firstName ? `, ${firstName}` : ''}!
              </h3>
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
                      <ActionSummary
                        actions={m.actions}
                        onShow={onShow}
                        listen={speakable ? { on: speaking === m.id, toggle: () => toggleReading(m) } : null}
                      />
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
      )}

      {status === 'pronto' && enabled && voiceNote && (
        <p className="chat-voice-note" role="status">
          {voiceNote}
        </p>
      )}

      {status === 'pronto' && enabled && (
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
            placeholder={listening ? 'Pode falar, estou ouvindo…' : 'Escreva para a Áurea…'}
            aria-label="Mensagem para a Áurea"
            value={draft}
            onChange={(e) => {
              // Digitar durante o ditado encerra o ditado e fica valendo o que foi digitado.
              if (ear.current) {
                typedOver.current = true;
                ear.current.stop();
              }
              setDraft(e.target.value);
            }}
            onKeyDown={onKeyDown}
          />
          {hearable && (
            <button
              type="button"
              className={`chat-mic${listening ? ' on' : ''}`}
              aria-label={listening ? 'Parar de ouvir' : 'Falar em vez de escrever'}
              aria-pressed={listening}
              title={listening ? 'Parar de ouvir' : 'Falar'}
              onClick={toggleListening}
            >
              <Icon name={listening ? 'parar' : 'mic'} size={22} />
            </button>
          )}
          <button type="submit" className="chat-send" aria-label="Enviar" disabled={busy || !draft.trim()}>
            <Icon name="enviar" size={22} />
          </button>
        </form>
      )}
    </section>
  );
}
